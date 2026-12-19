//! Authoritative music channel state machine for Ennroll.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

pub const DEFAULT_CHANNEL_ID: &str = "general";
pub const DEFAULT_CHANNEL_NAME: &str = "Genel Müzik";

const MAX_CHANNELS: usize = 20;
const MAX_CHANNEL_NAME_CHARS: usize = 40;
const MAX_LIBRARY: usize = 500;
const MAX_PLAYLISTS: usize = 50;
const MAX_PLAYLIST_NAME_CHARS: usize = 48;
const MAX_PLAYLIST_TRACKS: usize = 200;
const MAX_QUEUE: usize = 200;
const MAX_HISTORY: usize = 100;
const MAX_TITLE_CHARS: usize = 120;
const MAX_ARTIST_CHARS: usize = 80;
const MAX_TRACK_DURATION_MS: u64 = 12 * 60 * 60 * 1000;
const MAX_POSITION_MS: u64 = MAX_TRACK_DURATION_MS;
const PREV_RESTART_THRESHOLD_MS: u64 = 3_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub duration_ms: u64,
    #[serde(default)]
    pub added_by: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Playlist {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub tracks: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Channel {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub members: Vec<String>,
    #[serde(default)]
    pub queue: Vec<String>,
    #[serde(default)]
    pub index: usize,
    #[serde(default)]
    pub playing: bool,
    #[serde(default)]
    pub position_ms: u64,
    #[serde(default)]
    pub updated_ms: u64,
    #[serde(default = "default_repeat")]
    pub repeat: String,
    #[serde(default)]
    pub shuffle: bool,
    #[serde(default)]
    pub votes: Vec<String>,
    #[serde(default)]
    pub picker: String,
}

fn default_repeat() -> String {
    "off".to_string()
}

impl Channel {
    fn new(id: String, name: String, now: u64) -> Self {
        Self {
            id,
            name,
            members: Vec::new(),
            queue: Vec::new(),
            index: 0,
            playing: false,
            position_ms: 0,
            updated_ms: now,
            repeat: default_repeat(),
            shuffle: false,
            votes: Vec::new(),
            picker: String::new(),
        }
    }

    fn current_track_id(&self) -> Option<&str> {
        self.queue.get(self.index).map(String::as_str)
    }

    fn is_member(&self, user: &str) -> bool {
        self.members.iter().any(|m| m == user)
    }

    fn has_majority_vote(&self) -> bool {
        !self.members.is_empty() && self.votes.len().saturating_mul(2) > self.members.len()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Music {
    #[serde(default)]
    pub channels: Vec<Channel>,
    #[serde(default)]
    pub library: Vec<Track>,
    #[serde(default)]
    pub playlists: Vec<Playlist>,
    #[serde(default)]
    pub history: Vec<String>,
    #[serde(default)]
    pub djs: Vec<String>,
    #[serde(default)]
    pub open_controls: bool,
}

impl Default for Music {
    fn default() -> Self {
        Self {
            channels: vec![Channel::new(
                DEFAULT_CHANNEL_ID.to_string(),
                DEFAULT_CHANNEL_NAME.to_string(),
                0,
            )],
            library: Vec::new(),
            playlists: Vec::new(),
            history: Vec::new(),
            djs: Vec::new(),
            open_controls: false,
        }
    }
}

fn sanitize_text(input: &str, max_chars: usize) -> String {
    input
        .replace(['\r', '\n', '\t'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(max_chars)
        .collect()
}

fn text_key(input: &str) -> String {
    input
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace('I', "ı")
        .replace('İ', "i")
        .to_lowercase()
}

fn is_sha256_hex(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_youtube_id(id: &str) -> bool {
    let Some(rest) = id.strip_prefix("yt:") else {
        return false;
    };
    (1..=32).contains(&rest.len())
        && rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn is_spotify_id(id: &str) -> bool {
    let Some(rest) = id.strip_prefix("sp:") else {
        return false;
    };
    (1..=32).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn is_valid_track_id(id: &str) -> bool {
    is_sha256_hex(id) || is_youtube_id(id) || is_spotify_id(id)
}

fn is_valid_repeat(value: &str) -> bool {
    matches!(value, "off" | "one" | "all")
}

fn pick_other_index(len: usize, current: usize, seed: u64) -> usize {
    if len <= 1 {
        return 0;
    }
    let mixed = seed
        .wrapping_mul(6364136223846793005)
        .wrapping_add(1442695040888963407)
        ^ (current as u64).rotate_left(17);
    let offset = 1 + (mixed as usize % (len - 1));
    (current + offset) % len
}

fn req_str<'a>(action: &'a Value, key: &str, err: &str) -> Result<&'a str, String> {
    action
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| err.to_string())
}

fn opt_str<'a>(action: &'a Value, key: &str) -> Option<&'a str> {
    action.get(key).and_then(Value::as_str)
}

fn req_usize(action: &Value, key: &str, err: &str) -> Result<usize, String> {
    action
        .get(key)
        .and_then(Value::as_u64)
        .and_then(|v| usize::try_from(v).ok())
        .ok_or_else(|| err.to_string())
}

fn req_u64(action: &Value, key: &str, err: &str) -> Result<u64, String> {
    action
        .get(key)
        .and_then(Value::as_u64)
        .ok_or_else(|| err.to_string())
}

fn new_id(prefix: &str) -> String {
    let raw = Uuid::new_v4().simple().to_string();
    format!("{prefix}_{}", &raw[..12])
}

impl Music {
    pub fn apply(
        &mut self,
        actor: &str,
        host: &str,
        users: &[String],
        action: Value,
        now: u64,
    ) -> Result<(), String> {
        if actor.is_empty() {
            return Err("Geçersiz kullanıcı.".to_string());
        }
        let is_host = actor == host;
        if !is_host && !users.iter().any(|u| u == actor) {
            return Err("Bu kullanıcı odada değil.".to_string());
        }

        let op = req_str(&action, "op", "İşlem belirtilmedi.")?;

        match op {
            "create" => {
                self.require_manager(actor, host)?;
                if self.channels.len() >= MAX_CHANNELS {
                    return Err(format!("En fazla {MAX_CHANNELS} kanal oluşturulabilir."));
                }
                let name = sanitize_text(
                    req_str(&action, "name", "Kanal adı gerekli.")?,
                    MAX_CHANNEL_NAME_CHARS,
                );
                if name.is_empty() {
                    return Err("Kanal adı boş olamaz.".to_string());
                }
                let key = text_key(&name);
                if self.channels.iter().any(|c| text_key(&c.name) == key) {
                    return Err("Bu isimde bir kanal zaten var.".to_string());
                }
                let id = new_id("ch");
                self.channels.push(Channel::new(id, name, now));
                Ok(())
            }
            "rename" => {
                self.require_manager(actor, host)?;
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let name = sanitize_text(
                    req_str(&action, "name", "Kanal adı gerekli.")?,
                    MAX_CHANNEL_NAME_CHARS,
                );
                if name.is_empty() {
                    return Err("Kanal adı boş olamaz.".to_string());
                }
                let key = text_key(&name);
                if self
                    .channels
                    .iter()
                    .any(|c| c.id != ch_id && text_key(&c.name) == key)
                {
                    return Err("Bu isimde başka bir kanal zaten var.".to_string());
                }
                let ch = self.channel_mut(ch_id)?;
                ch.name = name;
                Ok(())
            }
            "delete" => {
                self.require_manager(actor, host)?;
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                if self.channels.len() <= 1 {
                    return Err("Son kanal silinemez.".to_string());
                }
                let pos = self
                    .channels
                    .iter()
                    .position(|c| c.id == ch_id)
                    .ok_or_else(|| "Kanal bulunamadı.".to_string())?;
                self.channels.remove(pos);
                Ok(())
            }
            "join" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                if !self.channels.iter().any(|c| c.id == ch_id) {
                    return Err("Kanal bulunamadı.".to_string());
                }
                let mut left_idx = None;
                for (i, ch) in self.channels.iter_mut().enumerate() {
                    if ch.id != ch_id {
                        let had = ch.members.len();
                        ch.members.retain(|m| m != actor);
                        ch.votes.retain(|v| v != actor);
                        if ch.members.len() != had {
                            left_idx = Some(i);
                        }
                    }
                }
                if let Some(i) = left_idx {
                    self.after_member_removed(i, now);
                }
                let ch = self.channel_mut(ch_id)?;
                if !ch.is_member(actor) {
                    ch.members.push(actor.to_string());
                }
                Ok(())
            }
            "leave" => {
                let ch_opt = opt_str(&action, "channel");
                let target_idx = match ch_opt {
                    Some(ch_id) => self
                        .channels
                        .iter()
                        .position(|c| c.id == ch_id)
                        .ok_or_else(|| "Kanal bulunamadı.".to_string())?,
                    None => match self.channels.iter().position(|c| c.is_member(actor)) {
                        Some(i) => i,
                        None => return Ok(()),
                    },
                };
                let ch = &mut self.channels[target_idx];
                ch.members.retain(|m| m != actor);
                ch.votes.retain(|v| v != actor);
                self.after_member_removed(target_idx, now);
                Ok(())
            }
            "dj" => {
                self.require_host(actor, host)?;
                let user = req_str(&action, "user", "Kullanıcı belirtilmedi.")?;
                if user.is_empty() {
                    return Err("Geçersiz kullanıcı.".to_string());
                }
                if user == host {
                    return Err("Oda yöneticisi zaten tüm yetkilere sahip.".to_string());
                }
                if let Some(pos) = self.djs.iter().position(|u| u == user) {
                    self.djs.remove(pos);
                } else {
                    if !users.iter().any(|u| u == user) {
                        return Err("Bu kullanıcı odada değil.".to_string());
                    }
                    self.djs.push(user.to_string());
                }
                Ok(())
            }
            "open" => {
                self.require_host(actor, host)?;
                self.open_controls = !self.open_controls;
                Ok(())
            }
            "add" => {
                let mode = opt_str(&action, "mode").unwrap_or("queue");
                if !matches!(mode, "save" | "queue" | "play") {
                    return Err("Geçersiz ekleme modu.".to_string());
                }
                let raw_track = action
                    .get("track")
                    .ok_or_else(|| "Parça bilgisi eksik.".to_string())?;
                let mut track: Track = serde_json::from_value(raw_track.clone())
                    .map_err(|_| "Parça bilgisi geçersiz.".to_string())?;
                track.id = track.id.trim().to_string();
                if !is_valid_track_id(&track.id) {
                    return Err("Geçersiz parça kimliği.".to_string());
                }
                if is_spotify_id(&track.id) && mode != "save" {
                    return Err(
                        "Spotify parçaları yalnızca yer imi olarak kaydedilebilir, oynatılamaz."
                            .to_string(),
                    );
                }
                track.title = sanitize_text(&track.title, MAX_TITLE_CHARS);
                if track.title.is_empty() {
                    return Err("Parça başlığı boş olamaz.".to_string());
                }
                track.artist = sanitize_text(&track.artist, MAX_ARTIST_CHARS);
                track.duration_ms = track.duration_ms.min(MAX_TRACK_DURATION_MS);
                track.added_by = actor.to_string();

                let ch_idx = if mode == "save" {
                    None
                } else {
                    let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                    let idx = self.channel_index(ch_id)?;
                    if mode == "play" && self.channels[idx].picker != actor {
                        self.require_control(actor, host, idx)?;
                    } else {
                        self.require_enqueue(actor, host, idx)?;
                    }
                    if self.channels[idx].queue.len() >= MAX_QUEUE {
                        return Err(format!("Sıra en fazla {MAX_QUEUE} parça alabilir."));
                    }
                    Some(idx)
                };

                let track_id = track.id.clone();
                let manager = self.is_manager(actor, host);
                if let Some(existing) = self.library.iter_mut().find(|t| t.id == track.id) {
                    if !manager && existing.added_by != actor {
                        return Err("Bu parçayı düzenlemek için DJ yetkisi gerekir.".into());
                    }
                    if !track.title.is_empty() {
                        existing.title = track.title;
                    }
                    if !track.artist.is_empty() {
                        existing.artist = track.artist;
                    }
                    if track.duration_ms > 0 {
                        existing.duration_ms = track.duration_ms;
                    }
                } else {
                    if self.library.len() >= MAX_LIBRARY {
                        return Err(format!("Kitaplık en fazla {MAX_LIBRARY} parça alabilir."));
                    }
                    self.library.push(track);
                }

                if let Some(idx) = ch_idx {
                    self.enqueue_track(idx, track_id, mode == "play", now)?;
                }
                Ok(())
            }
            "enqueue" => {
                let mode = opt_str(&action, "mode").unwrap_or("queue");
                if !matches!(mode, "save" | "queue" | "play") {
                    return Err("Geçersiz ekleme modu.".to_string());
                }
                let track_id = req_str(&action, "id", "Parça kimliği gerekli.")?.trim();
                if !is_valid_track_id(track_id) {
                    return Err("Geçersiz parça kimliği.".to_string());
                }
                if !self.library.iter().any(|t| t.id == track_id) {
                    return Err("Parça kitaplıkta bulunamadı.".to_string());
                }
                if mode == "save" {
                    return Ok(());
                }
                if is_spotify_id(track_id) {
                    return Err(
                        "Spotify parçaları yalnızca yer imi olarak kaydedilebilir, oynatılamaz."
                            .to_string(),
                    );
                }
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let idx = self.channel_index(ch_id)?;
                if mode == "play" && self.channels[idx].picker != actor {
                    self.require_control(actor, host, idx)?;
                } else {
                    self.require_enqueue(actor, host, idx)?;
                }
                self.enqueue_track(idx, track_id.to_string(), mode == "play", now)
            }
            "forget" => {
                self.require_manager(actor, host)?;
                let track_id = req_str(&action, "id", "Parça kimliği gerekli.")?;
                let prev_len = self.library.len();
                self.library.retain(|t| t.id != track_id);
                if self.library.len() == prev_len {
                    return Err("Parça kitaplıkta bulunamadı.".to_string());
                }
                self.history.retain(|id| id != track_id);
                for pl in &mut self.playlists {
                    pl.tracks.retain(|id| id != track_id);
                }
                for ch in &mut self.channels {
                    remove_track_occurrences(ch, track_id, now);
                }
                Ok(())
            }
            "playlist" => {
                self.require_manager(actor, host)?;
                if self.playlists.len() >= MAX_PLAYLISTS {
                    return Err(format!("En fazla {MAX_PLAYLISTS} çalma listesi olabilir."));
                }
                let name = sanitize_text(
                    req_str(&action, "name", "Çalma listesi adı gerekli.")?,
                    MAX_PLAYLIST_NAME_CHARS,
                );
                if name.is_empty() {
                    return Err("Çalma listesi adı boş olamaz.".to_string());
                }
                let key = text_key(&name);
                if self.playlists.iter().any(|p| text_key(&p.name) == key) {
                    return Err("Bu isimde bir çalma listesi zaten var.".to_string());
                }
                self.playlists.push(Playlist {
                    id: new_id("pl"),
                    name,
                    tracks: Vec::new(),
                });
                Ok(())
            }
            "playlist_add" => {
                self.require_manager(actor, host)?;
                let pl_id = req_str(&action, "playlist", "Çalma listesi belirtilmedi.")?;
                let track_id = req_str(&action, "id", "Parça kimliği gerekli.")?;
                if !self.library.iter().any(|t| t.id == track_id) {
                    return Err("Parça kitaplıkta bulunamadı.".to_string());
                }
                let pl = self
                    .playlists
                    .iter_mut()
                    .find(|p| p.id == pl_id)
                    .ok_or_else(|| "Çalma listesi bulunamadı.".to_string())?;
                if pl.tracks.len() >= MAX_PLAYLIST_TRACKS {
                    return Err(format!(
                        "Bir çalma listesinde en fazla {MAX_PLAYLIST_TRACKS} parça olabilir."
                    ));
                }
                pl.tracks.push(track_id.to_string());
                Ok(())
            }
            "playlist_remove" => {
                self.require_manager(actor, host)?;
                let pl_id = req_str(&action, "playlist", "Çalma listesi belirtilmedi.")?;
                let idx = req_usize(&action, "index", "Geçerli bir sıra numarası gerekli.")?;
                let pl = self
                    .playlists
                    .iter_mut()
                    .find(|p| p.id == pl_id)
                    .ok_or_else(|| "Çalma listesi bulunamadı.".to_string())?;
                if idx >= pl.tracks.len() {
                    return Err("Geçersiz sıra numarası.".to_string());
                }
                pl.tracks.remove(idx);
                Ok(())
            }
            "playlist_delete" => {
                self.require_manager(actor, host)?;
                let pl_id = req_str(&action, "playlist", "Çalma listesi belirtilmedi.")?;
                let pos = self
                    .playlists
                    .iter()
                    .position(|p| p.id == pl_id)
                    .ok_or_else(|| "Çalma listesi bulunamadı.".to_string())?;
                self.playlists.remove(pos);
                Ok(())
            }
            "playlist_queue" => {
                let pl_id = req_str(&action, "playlist", "Çalma listesi belirtilmedi.")?;
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_enqueue(actor, host, ch_idx)?;
                let tracks: Vec<String> = self
                    .playlists
                    .iter()
                    .find(|p| p.id == pl_id)
                    .ok_or_else(|| "Çalma listesi bulunamadı.".to_string())?
                    .tracks
                    .iter()
                    .filter(|id| !is_spotify_id(id) && self.library.iter().any(|t| &t.id == *id))
                    .cloned()
                    .collect();
                if tracks.is_empty() {
                    return Err("Çalma listesinde oynatılabilir parça yok.".to_string());
                }
                let ch = &mut self.channels[ch_idx];
                let remaining = MAX_QUEUE.saturating_sub(ch.queue.len());
                if remaining == 0 {
                    return Err(format!("Sıra en fazla {MAX_QUEUE} parça alabilir."));
                }
                let was_empty = ch.queue.is_empty();
                ch.queue.extend(tracks.into_iter().take(remaining));
                if was_empty {
                    ch.index = 0;
                    ch.position_ms = 0;
                    ch.updated_ms = now;
                }
                Ok(())
            }
            "play" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                let ch = &mut self.channels[ch_idx];
                if ch.queue.is_empty() {
                    return Err("Sırada oynatılacak parça yok.".to_string());
                }
                let mut started_track: Option<String> = None;
                if let Some(raw_idx) = action.get("index") {
                    let target = raw_idx
                        .as_u64()
                        .and_then(|v| usize::try_from(v).ok())
                        .ok_or_else(|| "Geçersiz sıra numarası.".to_string())?;
                    if target >= ch.queue.len() {
                        return Err("Geçersiz sıra numarası.".to_string());
                    }
                    if target != ch.index || !ch.playing {
                        if target != ch.index {
                            ch.index = target;
                            ch.position_ms = 0;
                            ch.votes.clear();
                        }
                        started_track = ch.current_track_id().map(str::to_string);
                    }
                } else {
                    if ch.index >= ch.queue.len() {
                        ch.index = 0;
                        ch.position_ms = 0;
                    }
                    if !ch.playing {
                        started_track = ch.current_track_id().map(str::to_string);
                    }
                }
                if ch.playing && started_track.is_none() {
                    return Ok(());
                }
                ch.playing = true;
                ch.updated_ms = now;
                if let Some(id) = started_track {
                    self.push_history(id);
                }
                Ok(())
            }
            "pause" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                self.pause_channel(ch_idx, now);
                Ok(())
            }
            "seek" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                let raw_pos = req_u64(&action, "position_ms", "Konum bilgisi gerekli.")?;
                let dur = self.current_duration(ch_idx);
                let limit = if dur > 0 { dur } else { MAX_POSITION_MS };
                let ch = &mut self.channels[ch_idx];
                if ch.queue.is_empty() {
                    return Err("Sırada oynatılacak parça yok.".to_string());
                }
                ch.position_ms = raw_pos.min(limit);
                ch.updated_ms = now;
                Ok(())
            }
            "next" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                if self.channels[ch_idx].queue.is_empty() {
                    return Err("Sırada oynatılacak parça yok.".to_string());
                }
                self.advance_channel(ch_idx, now, true);
                Ok(())
            }
            "prev" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                if self.channels[ch_idx].queue.is_empty() {
                    return Err("Sırada oynatılacak parça yok.".to_string());
                }
                let elapsed = self.effective_position(ch_idx, now);
                let ch = &mut self.channels[ch_idx];
                if elapsed > PREV_RESTART_THRESHOLD_MS {
                    ch.position_ms = 0;
                    ch.updated_ms = now;
                    return Ok(());
                }
                if ch.index > 0 {
                    ch.index -= 1;
                } else if ch.repeat == "all" {
                    ch.index = ch.queue.len() - 1;
                } else {
                    ch.index = 0;
                }
                ch.position_ms = 0;
                ch.votes.clear();
                ch.updated_ms = now;
                let track = ch.current_track_id().map(str::to_string);
                if ch.playing {
                    if let Some(id) = track {
                        self.push_history(id);
                    }
                }
                Ok(())
            }
            "draw" => {
                let idx = self.channel_index(req_str(&action, "channel", "Kanal seçin.")?)?;
                self.require_control(actor, host, idx)?;
                let user = req_str(&action, "user", "Üye seçin.")?;
                if !self.channels[idx].is_member(user) {
                    return Err("Üye kanalda değil.".into());
                }
                self.channels[idx].picker = user.to_owned();
                Ok(())
            }
            "ended" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let track_id = req_str(&action, "id", "Parça kimliği gerekli.")?;
                let updated_ms = req_u64(&action, "updated_ms", "Zaman damgası gerekli.")?;
                let ch_idx = self.channel_index(ch_id)?;
                let ch = &self.channels[ch_idx];
                if !is_host && ch.members.first().map(String::as_str) != Some(actor) {
                    return Err("Parça bitişi bildirilemez.".into());
                }
                if !ch.playing || ch.current_track_id() != Some(track_id) {
                    return Err("Eski veya geçersiz parça bitiş bildirimi.".to_string());
                }
                if ch.updated_ms != updated_ms {
                    return Err("Eski parça bitiş bildirimi yok sayıldı.".to_string());
                }
                self.advance_channel(ch_idx, now, false);
                Ok(())
            }
            "vote" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                let ch = &mut self.channels[ch_idx];
                if !ch.is_member(actor) {
                    return Err("Oy vermek için önce kanala katılmalısınız.".to_string());
                }
                if ch.queue.is_empty() || ch.index >= ch.queue.len() {
                    return Err("Atlanacak aktif parça yok.".to_string());
                }
                if let Some(pos) = ch.votes.iter().position(|v| v == actor) {
                    ch.votes.remove(pos);
                } else {
                    ch.votes.push(actor.to_string());
                }
                if ch.has_majority_vote() {
                    self.advance_channel(ch_idx, now, true);
                }
                Ok(())
            }
            "shuffle" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                let ch = &mut self.channels[ch_idx];
                ch.shuffle = !ch.shuffle;
                Ok(())
            }
            "repeat" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let value = req_str(&action, "value", "Tekrar modu gerekli.")?;
                if !is_valid_repeat(value) {
                    return Err("Geçersiz tekrar modu.".to_string());
                }
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                let ch = &mut self.channels[ch_idx];
                ch.repeat = value.to_string();
                Ok(())
            }
            "remove" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let target = req_usize(&action, "index", "Geçerli bir sıra numarası gerekli.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                let ch = &mut self.channels[ch_idx];
                if target >= ch.queue.len() {
                    return Err("Geçersiz sıra numarası.".to_string());
                }
                if target == ch.index {
                    ch.updated_ms = now;
                }
                ch.queue.remove(target);
                if ch.queue.is_empty() {
                    ch.index = 0;
                    ch.playing = false;
                    ch.position_ms = 0;
                    ch.votes.clear();
                } else if target < ch.index {
                    ch.index -= 1;
                } else if target == ch.index {
                    ch.position_ms = 0;
                    ch.votes.clear();
                    if ch.index >= ch.queue.len() {
                        ch.index = 0;
                        ch.playing = false;
                    }
                }
                Ok(())
            }
            "move" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let from = req_usize(&action, "index", "Geçerli bir kaynak sıra gerekli.")?;
                let to = req_usize(&action, "to", "Geçerli bir hedef sıra gerekli.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                let ch = &mut self.channels[ch_idx];
                let len = ch.queue.len();
                if from >= len || to >= len {
                    return Err("Geçersiz sıra numarası.".to_string());
                }
                if from == to {
                    return Ok(());
                }
                let item = ch.queue.remove(from);
                ch.queue.insert(to, item);
                if ch.index == from {
                    ch.index = to;
                } else if from < ch.index && to >= ch.index {
                    ch.index -= 1;
                } else if from > ch.index && to <= ch.index {
                    ch.index += 1;
                }
                Ok(())
            }
            "clear" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                let ch = &mut self.channels[ch_idx];
                ch.queue.clear();
                ch.index = 0;
                ch.playing = false;
                ch.position_ms = 0;
                ch.votes.clear();
                ch.updated_ms = now;
                Ok(())
            }
            _ => Err(format!("Bilinmeyen işlem: {op}")),
        }
    }

    pub fn disconnect(&mut self, user: &str, now: u64) {
        self.djs.retain(|u| u != user);
        for i in 0..self.channels.len() {
            let ch = &mut self.channels[i];
            let was_member = ch.members.iter().any(|m| m == user);
            ch.members.retain(|m| m != user);
            ch.votes.retain(|v| v != user);
            if was_member {
                self.after_member_removed(i, now);
            }
        }
    }

    pub fn restore(&mut self, now: u64) {
        self.djs.clear();
        for ch in &mut self.channels {
            ch.members.clear();
            ch.picker.clear();
            ch.votes.clear();
            ch.playing = false;
            ch.updated_ms = now;
        }
    }

    pub fn tick(&mut self, now: u64) -> bool {
        let mut changed = false;
        for i in 0..self.channels.len() {
            if !self.channels[i].playing {
                continue;
            }
            let duration = self.current_duration(i);
            if duration == 0 {
                continue;
            }
            let pos = self.effective_position(i, now);
            if pos >= duration {
                self.advance_channel(i, now, false);
                changed = true;
            }
        }
        changed
    }

    fn is_manager(&self, actor: &str, host: &str) -> bool {
        actor == host || self.djs.iter().any(|d| d == actor)
    }

    fn require_host(&self, actor: &str, host: &str) -> Result<(), String> {
        if actor == host {
            Ok(())
        } else {
            Err("Bu işlem yalnızca oda yöneticisi tarafından yapılabilir.".to_string())
        }
    }

    fn require_manager(&self, actor: &str, host: &str) -> Result<(), String> {
        if self.is_manager(actor, host) {
            Ok(())
        } else {
            Err("Bu işlem için oda yöneticisi veya DJ yetkisi gerekir.".to_string())
        }
    }

    fn require_control(&self, actor: &str, host: &str, ch_idx: usize) -> Result<(), String> {
        if self.is_manager(actor, host)
            || (self.open_controls && self.channels[ch_idx].is_member(actor))
        {
            Ok(())
        } else {
            Err("Oynatma kontrolü için yetkiniz yok.".to_string())
        }
    }

    fn require_enqueue(&self, actor: &str, host: &str, ch_idx: usize) -> Result<(), String> {
        if self.is_manager(actor, host) || self.channels[ch_idx].is_member(actor) {
            Ok(())
        } else {
            Err("Sıraya parça eklemek için önce kanala katılmalısınız.".to_string())
        }
    }

    fn channel_index(&self, ch_id: &str) -> Result<usize, String> {
        self.channels
            .iter()
            .position(|c| c.id == ch_id)
            .ok_or_else(|| "Kanal bulunamadı.".to_string())
    }

    fn channel_mut(&mut self, ch_id: &str) -> Result<&mut Channel, String> {
        self.channels
            .iter_mut()
            .find(|c| c.id == ch_id)
            .ok_or_else(|| "Kanal bulunamadı.".to_string())
    }

    fn current_duration(&self, ch_idx: usize) -> u64 {
        let Some(track_id) = self.channels[ch_idx].current_track_id() else {
            return 0;
        };
        self.library
            .iter()
            .find(|t| t.id == track_id)
            .map(|t| t.duration_ms)
            .unwrap_or(0)
    }

    fn effective_position(&self, ch_idx: usize, now: u64) -> u64 {
        let ch = &self.channels[ch_idx];
        if !ch.playing {
            return ch.position_ms;
        }
        ch.position_ms
            .saturating_add(now.saturating_sub(ch.updated_ms))
    }

    fn pause_channel(&mut self, ch_idx: usize, now: u64) {
        let dur = self.current_duration(ch_idx);
        let pos = self.effective_position(ch_idx, now);
        let ch = &mut self.channels[ch_idx];
        ch.position_ms = if dur > 0 { pos.min(dur) } else { pos };
        ch.playing = false;
        ch.updated_ms = now;
    }

    fn after_member_removed(&mut self, ch_idx: usize, now: u64) {
        let ch = &mut self.channels[ch_idx];
        if !ch.is_member(&ch.picker) {
            ch.picker.clear();
        }
        if self.channels[ch_idx].members.is_empty() {
            if self.channels[ch_idx].playing {
                self.pause_channel(ch_idx, now);
            }
            self.channels[ch_idx].votes.clear();
        } else if self.channels[ch_idx].has_majority_vote()
            && !self.channels[ch_idx].queue.is_empty()
        {
            self.advance_channel(ch_idx, now, true);
        }
    }

    fn enqueue_track(
        &mut self,
        ch_idx: usize,
        track_id: String,
        play_now: bool,
        now: u64,
    ) -> Result<(), String> {
        let ch = &mut self.channels[ch_idx];
        if ch.queue.len() >= MAX_QUEUE {
            return Err(format!("Sıra en fazla {MAX_QUEUE} parça alabilir."));
        }
        let was_empty = ch.queue.is_empty();
        ch.queue.push(track_id.clone());
        if play_now {
            ch.picker.clear();
            ch.index = ch.queue.len() - 1;
            ch.position_ms = 0;
            ch.playing = true;
            ch.votes.clear();
            ch.updated_ms = now;
            self.push_history(track_id);
        } else if was_empty {
            ch.index = 0;
            ch.position_ms = 0;
            ch.updated_ms = now;
        }
        Ok(())
    }

    fn advance_channel(&mut self, ch_idx: usize, now: u64, manual: bool) {
        let ch = &mut self.channels[ch_idx];
        let len = ch.queue.len();
        if len == 0 {
            ch.index = 0;
            ch.playing = false;
            ch.position_ms = 0;
            ch.votes.clear();
            ch.updated_ms = now;
            return;
        }

        if !manual && ch.repeat == "one" {
            ch.position_ms = 0;
            ch.votes.clear();
            ch.updated_ms = now;
            let id = ch.current_track_id().map(str::to_string);
            if ch.playing {
                if let Some(id) = id {
                    self.push_history(id);
                }
            }
            return;
        }

        if ch.shuffle && len > 1 {
            ch.index = pick_other_index(len, ch.index, now ^ ch.updated_ms);
        } else if ch.index + 1 < len {
            ch.index += 1;
        } else if ch.repeat == "all" {
            ch.index = 0;
        } else {
            ch.playing = false;
            ch.position_ms = 0;
            ch.votes.clear();
            ch.updated_ms = now;
            return;
        }

        ch.position_ms = 0;
        ch.votes.clear();
        ch.updated_ms = now;
        let id = ch.current_track_id().map(str::to_string);
        if ch.playing {
            if let Some(id) = id {
                self.push_history(id);
            }
        }
    }

    fn push_history(&mut self, track_id: String) {
        self.history.retain(|id| id != &track_id);
        self.history.insert(0, track_id);
        if self.history.len() > MAX_HISTORY {
            self.history.truncate(MAX_HISTORY);
        }
    }
}

fn remove_track_occurrences(ch: &mut Channel, track_id: &str, now: u64) {
    let mut removed_before = 0usize;
    let mut removed_current = false;
    let old_index = ch.index;
    let mut i = 0usize;
    ch.queue.retain(|id| {
        let keep = id != track_id;
        if !keep {
            if i < old_index {
                removed_before += 1;
            } else if i == old_index {
                removed_current = true;
            }
        }
        i += 1;
        keep
    });

    if ch.queue.is_empty() {
        ch.index = 0;
        ch.playing = false;
        ch.position_ms = 0;
        ch.votes.clear();
        ch.updated_ms = now;
        return;
    }

    ch.index = old_index.saturating_sub(removed_before);
    if removed_current {
        ch.position_ms = 0;
        ch.votes.clear();
        if ch.index >= ch.queue.len() {
            ch.index = 0;
            ch.playing = false;
        }
        ch.updated_ms = now;
    } else if ch.index >= ch.queue.len() {
        ch.index = ch.queue.len() - 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SHA_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const SHA_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const YT_ID: &str = "yt:dQw4w9WgXcQ";
    const SP_ID: &str = "sp:4uLU6hMCjMI75M1A2tKUQC";

    fn users() -> Vec<String> {
        vec!["host".into(), "alice".into(), "bob".into(), "carol".into()]
    }

    fn track(id: &str, title: &str, duration_ms: u64) -> Value {
        json!({
            "id": id,
            "title": title,
            "artist": "Sanatçı",
            "duration_ms": duration_ms,
            "added_by": "ignored"
        })
    }

    #[test]
    fn default_has_general_channel() {
        let m = Music::default();
        assert_eq!(m.channels.len(), 1);
        assert_eq!(m.channels[0].name, "Genel Müzik");
        assert_eq!(m.channels[0].repeat, "off");
        assert!(!m.open_controls);
    }

    #[test]
    fn track_id_validation_and_spotify_bookmark_only() {
        let mut m = Music::default();
        let u = users();

        // Spotify bookmark can be saved.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "add", "mode": "save", "track": track(SP_ID, "Spot", 1000)}),
            100,
        )
        .unwrap();
        assert_eq!(m.library.len(), 1);

        // Spotify bookmark cannot be queued or played.
        assert!(m
            .apply(
                "host",
                "host",
                &u,
                json!({"op": "enqueue", "channel": DEFAULT_CHANNEL_ID, "id": SP_ID, "mode": "queue"}),
                110
            )
            .is_err());
        assert!(m
            .apply(
                "host",
                "host",
                &u,
                json!({"op": "add", "channel": DEFAULT_CHANNEL_ID, "mode": "play", "track": track(SP_ID, "Spot", 1000)}),
                120
            )
            .is_err());

        // Uppercase SHA or malformed ID rejected.
        assert!(m
            .apply(
                "host",
                "host",
                &u,
                json!({"op": "add", "mode": "save", "track": track(&SHA_A.to_uppercase(), "Bad", 1000)}),
                130
            )
            .is_err());
        assert!(m
            .apply(
                "host",
                "host",
                &u,
                json!({"op": "add", "mode": "save", "track": track("mp3:bad", "Bad", 1000)}),
                140
            )
            .is_err());
    }

    #[test]
    fn permissions_dj_open_controls_and_majority_vote() {
        let mut m = Music::default();
        let u = users();

        for user in ["alice", "bob", "carol"] {
            m.apply(
                user,
                "host",
                &u,
                json!({"op": "join", "channel": DEFAULT_CHANNEL_ID}),
                10,
            )
            .unwrap();
        }

        // Alice can enqueue after joining, cannot play/pause yet.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "add", "channel": DEFAULT_CHANNEL_ID, "mode": "queue", "track": track(SHA_A, "A", 10_000)}),
            20,
        )
        .unwrap();
        assert!(m
            .apply(
                "alice",
                "host",
                &u,
                json!({"op": "play", "channel": DEFAULT_CHANNEL_ID}),
                21
            )
            .is_err());

        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "add", "channel": DEFAULT_CHANNEL_ID, "mode": "queue", "track": track(YT_ID, "B", 10_000)}),
            22,
        )
        .unwrap();
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "play", "channel": DEFAULT_CHANNEL_ID}),
            25,
        )
        .unwrap();

        // 1/3 vote does not skip; 2/3 skips.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "vote", "channel": DEFAULT_CHANNEL_ID}),
            30,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 0);
        m.apply(
            "bob",
            "host",
            &u,
            json!({"op": "vote", "channel": DEFAULT_CHANNEL_ID}),
            35,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 1);
        assert!(m.channels[0].votes.is_empty());

        // Host grants DJ to alice.
        m.apply("host", "host", &u, json!({"op": "dj", "user": "alice"}), 40)
            .unwrap();
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "pause", "channel": DEFAULT_CHANNEL_ID}),
            45,
        )
        .unwrap();
        assert!(!m.channels[0].playing);

        // Open controls lets joined bob resume.
        m.apply("host", "host", &u, json!({"op": "open"}), 50)
            .unwrap();
        m.apply(
            "bob",
            "host",
            &u,
            json!({"op": "play", "channel": DEFAULT_CHANNEL_ID}),
            55,
        )
        .unwrap();
        assert!(m.channels[0].playing);
    }

    #[test]
    fn tick_ended_stale_validation_and_repeat_modes() {
        let mut m = Music::default();
        let u = users();

        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "add", "channel": DEFAULT_CHANNEL_ID, "mode": "play", "track": track(SHA_A, "A", 5_000)}),
            1_000,
        )
        .unwrap();
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "add", "channel": DEFAULT_CHANNEL_ID, "mode": "queue", "track": track(SHA_B, "B", 0)}),
            1_100,
        )
        .unwrap();

        // Not ended yet.
        assert!(!m.tick(5_999));
        // Advances at duration boundary.
        assert!(m.tick(6_000));
        assert_eq!(m.channels[0].index, 1);
        assert_eq!(m.channels[0].updated_ms, 6_000);
        // Unknown duration (0) is not auto-advanced by tick.
        assert!(!m.tick(100_000));

        // Stale ended event rejected.
        assert!(m
            .apply(
                "host",
                "host",
                &u,
                json!({"op": "ended", "channel": DEFAULT_CHANNEL_ID, "id": SHA_B, "updated_ms": 1_000}),
                100_000
            )
            .is_err());

        // Repeat all wraps back to 0.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "repeat", "channel": DEFAULT_CHANNEL_ID, "value": "all"}),
            100_000,
        )
        .unwrap();
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "ended", "channel": DEFAULT_CHANNEL_ID, "id": SHA_B, "updated_ms": 6_000}),
            101_000,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 0);
        assert!(m.channels[0].playing);
    }

    #[test]
    fn editing_queue_keeps_playback_clock() {
        let mut m = Music::default();
        let u = users();
        for (id, mode) in [(SHA_A, "play"), (SHA_B, "queue")] {
            m.apply(
                "host",
                "host",
                &u,
                json!({"op":"add","track":track(id,"Parça",42000),"mode":mode,"channel":"general"}),
                1000,
            )
            .unwrap();
        }
        for action in [
            json!({"op":"shuffle","channel":"general"}),
            json!({"op":"repeat","channel":"general","value":"one"}),
            json!({"op":"move","channel":"general","index":1,"to":0}),
            json!({"op":"remove","channel":"general","index":0}),
            json!({"op":"play","channel":"general"}),
        ] {
            m.apply("host", "host", &u, action, 8000).unwrap();
            assert_eq!(m.effective_position(0, 9000), 8000);
            assert_eq!(m.channels[0].current_track_id(), Some(SHA_A));
        }
    }

    #[test]
    fn playlists_move_remove_forget_disconnect_and_restore() {
        let mut m = Music::default();
        let u = users();

        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "add", "mode": "save", "track": track(SHA_A, "A", 4_000)}),
            10,
        )
        .unwrap();
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "add", "mode": "save", "track": track(SHA_B, "B", 4_000)}),
            11,
        )
        .unwrap();
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "add", "mode": "save", "track": track(SP_ID, "Spot", 4_000)}),
            12,
        )
        .unwrap();

        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "playlist", "name": "Favoriler"}),
            13,
        )
        .unwrap();
        let pl_id = m.playlists[0].id.clone();
        for id in [SHA_A, SP_ID, SHA_B] {
            m.apply(
                "host",
                "host",
                &u,
                json!({"op": "playlist_add", "playlist": pl_id, "id": id}),
                14,
            )
            .unwrap();
        }
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "playlist_queue", "playlist": pl_id, "channel": DEFAULT_CHANNEL_ID}),
            15,
        )
        .unwrap();
        // Spotify bookmark skipped when queueing playlist.
        assert_eq!(m.channels[0].queue, vec![SHA_A, SHA_B]);

        // Move index 1 to 0 while playing index 1.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "play", "channel": DEFAULT_CHANNEL_ID, "index": 1}),
            20,
        )
        .unwrap();
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "move", "channel": DEFAULT_CHANNEL_ID, "index": 1, "to": 0}),
            25,
        )
        .unwrap();
        assert_eq!(m.channels[0].queue, vec![SHA_B, SHA_A]);
        assert_eq!(m.channels[0].index, 0);

        // Forget removes from library, playlists, queue, history.
        m.apply("host", "host", &u, json!({"op": "forget", "id": SHA_B}), 30)
            .unwrap();
        assert_eq!(m.channels[0].queue, vec![SHA_A]);
        assert!(!m.history.iter().any(|id| id == SHA_B));
        assert!(!m.playlists[0].tracks.iter().any(|id| id == SHA_B));

        // Disconnect clears member & dj and pauses empty channel.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "join", "channel": DEFAULT_CHANNEL_ID}),
            31,
        )
        .unwrap();
        m.apply("host", "host", &u, json!({"op": "dj", "user": "alice"}), 32)
            .unwrap();
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "play", "channel": DEFAULT_CHANNEL_ID}),
            33,
        )
        .unwrap();
        m.disconnect("alice", 40);
        assert!(m.djs.is_empty());
        assert!(!m.channels[0].playing);

        // Restore clears transient state and pauses.
        m.apply(
            "bob",
            "host",
            &u,
            json!({"op": "join", "channel": DEFAULT_CHANNEL_ID}),
            41,
        )
        .unwrap();
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "play", "channel": DEFAULT_CHANNEL_ID}),
            42,
        )
        .unwrap();
        m.restore(50);
        assert!(m.channels[0].members.is_empty());
        assert!(m.channels[0].votes.is_empty());
        assert!(!m.channels[0].playing);
    }

    #[test]
    fn channel_lifecycle_create_rename_delete() {
        let mut m = Music::default();
        let u = users();

        assert!(m
            .apply(
                "host",
                "host",
                &u,
                json!({"op": "delete", "channel": DEFAULT_CHANNEL_ID}),
                10
            )
            .is_err());

        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "create", "name": "Oyun"}),
            11,
        )
        .unwrap();
        assert_eq!(m.channels.len(), 2);
        let new_id = m.channels[1].id.clone();

        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "rename", "channel": new_id, "name": "Sohbet"}),
            12,
        )
        .unwrap();
        assert_eq!(m.channels[1].name, "Sohbet");

        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "delete", "channel": new_id}),
            13,
        )
        .unwrap();
        assert_eq!(m.channels.len(), 1);
    }
}
