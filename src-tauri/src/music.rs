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
const MAX_PREPARING: usize = 3;
const WAIT_PARTIAL_MS: u64 = 20_000;
const WAIT_MAX_MS: u64 = 120_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Prepare {
    pub id: String,
    #[serde(default)]
    pub full: bool,
}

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
    #[serde(default)]
    pub unavailable: Vec<String>,
    #[serde(default)]
    pub fail_skips: usize,
    #[serde(default)]
    pub waiting: bool,
    #[serde(default)]
    pub ready: Vec<String>,
    #[serde(default)]
    pub wait_since: u64,
    #[serde(default)]
    pub next: String,
    #[serde(default)]
    pub preparing: Vec<Prepare>,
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
            unavailable: Vec::new(),
            fail_skips: 0,
            waiting: false,
            ready: Vec::new(),
            wait_since: 0,
            next: String::new(),
            preparing: Vec::new(),
        }
    }

    fn current_track_id(&self) -> Option<&str> {
        self.queue.get(self.index).map(String::as_str)
    }

    fn is_member(&self, user: &str) -> bool {
        self.members.iter().any(|m| m == user)
    }

    fn is_active(&self) -> bool {
        self.playing || self.waiting
    }

    fn has_majority_vote(&self) -> bool {
        !self.members.is_empty() && self.votes.len().saturating_mul(2) > self.members.len()
    }

    fn all_unavailable(&self) -> bool {
        !self.members.is_empty() && self.members.iter().all(|m| self.unavailable.contains(m))
    }

    fn all_settled(&self) -> bool {
        !self.members.is_empty()
            && self
                .members
                .iter()
                .all(|m| self.ready.contains(m) || self.unavailable.contains(m))
    }

    fn has_ready(&self) -> bool {
        self.members.iter().any(|m| self.ready.contains(m))
    }

    fn clear_unavailable(&mut self) {
        self.unavailable.clear();
        self.fail_skips = 0;
    }

    fn clear_wait(&mut self) {
        self.waiting = false;
        self.ready.clear();
        self.wait_since = 0;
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

fn is_strict_youtube_id(id: &str) -> bool {
    let Some(rest) = id.strip_prefix("yt:") else {
        return false;
    };
    rest.len() == 11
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

fn is_placeholder_yt_title(title: &str) -> bool {
    matches!(
        title.trim(),
        "" | "YouTube Videosu" | "YouTube Music Parçası" | "YouTube"
    )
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

fn is_valid_next(ch: &Channel, id: &str) -> bool {
    ch.queue
        .iter()
        .enumerate()
        .any(|(i, q)| i != ch.index && q == id)
}

fn shuffle_seed(now: u64, ch: &Channel) -> u64 {
    let entropy = rand::random::<u64>();
    now ^ ch.updated_ms.rotate_left(13) ^ (ch.index as u64).rotate_left(29) ^ (ch.queue.len() as u64).rotate_left(7) ^ entropy
}

fn sync_next(ch: &mut Channel, seed: u64) {
    if !ch.shuffle || ch.queue.len() <= 1 {
        ch.next.clear();
        return;
    }
    if !ch.next.is_empty() && is_valid_next(ch, &ch.next) {
        return;
    }
    let idx = pick_other_index(ch.queue.len(), ch.index, seed);
    ch.next = ch.queue.get(idx).cloned().unwrap_or_default();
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
        let res = self.apply_inner(actor, host, users, action, now);
        if res.is_ok() {
            for ch in &mut self.channels {
                let seed = shuffle_seed(now, ch);
                sync_next(ch, seed);
            }
        }
        res
    }

    fn apply_inner(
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
                        ch.unavailable.retain(|u| u != actor);
                        ch.ready.retain(|r| r != actor);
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
                ch.unavailable.retain(|u| u != actor);
                ch.ready.retain(|r| r != actor);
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
            "describe" => {
                self.require_host(actor, host)?;
                let track_id = req_str(&action, "id", "Parça kimliği gerekli.")?.trim();
                let track = self
                    .library
                    .iter_mut()
                    .find(|t| t.id == track_id)
                    .ok_or_else(|| "Parça kitaplıkta bulunamadı.".to_string())?;
                if !track.id.starts_with("yt:") {
                    return Ok(());
                }
                if track.duration_ms == 0 {
                    if let Some(dur) = action.get("duration_ms").and_then(Value::as_u64) {
                        if dur > 0 {
                            track.duration_ms = dur.min(MAX_TRACK_DURATION_MS);
                        }
                    }
                }
                if is_placeholder_yt_title(&track.title) {
                    if let Some(raw_title) = opt_str(&action, "title") {
                        let title = sanitize_text(raw_title, MAX_TITLE_CHARS);
                        if !title.is_empty() {
                            track.title = title;
                        }
                    }
                    if track.artist.trim().is_empty() {
                        if let Some(raw_artist) = opt_str(&action, "artist") {
                            let artist = sanitize_text(raw_artist, MAX_ARTIST_CHARS);
                            if !artist.is_empty() {
                                track.artist = artist;
                            }
                        }
                    }
                }
                Ok(())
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
                for ch_idx in 0..self.channels.len() {
                    self.remove_track_occurrences(ch_idx, track_id, now);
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
                    ch.clear_unavailable();
                    ch.updated_ms = now;
                }
                Ok(())
            }
            "play" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_control(actor, host, ch_idx)?;
                if self.channels[ch_idx].queue.is_empty() {
                    return Err("Sırada oynatılacak parça yok.".to_string());
                }
                if let Some(raw_idx) = action.get("index") {
                    let target = raw_idx
                        .as_u64()
                        .and_then(|v| usize::try_from(v).ok())
                        .ok_or_else(|| "Geçersiz sıra numarası.".to_string())?;
                    if target >= self.channels[ch_idx].queue.len() {
                        return Err("Geçersiz sıra numarası.".to_string());
                    }
                    if target != self.channels[ch_idx].index {
                        let ch = &mut self.channels[ch_idx];
                        ch.index = target;
                        ch.votes.clear();
                        ch.clear_unavailable();
                        self.begin_track(ch_idx, now);
                        return Ok(());
                    }
                    if self.channels[ch_idx].is_active() {
                        return Ok(());
                    }
                } else {
                    let ch = &mut self.channels[ch_idx];
                    if ch.index >= ch.queue.len() {
                        ch.index = 0;
                        ch.position_ms = 0;
                        ch.votes.clear();
                    }
                    if ch.is_active() {
                        return Ok(());
                    }
                }
                if self.channels[ch_idx].position_ms > 0 {
                    let ch = &mut self.channels[ch_idx];
                    ch.playing = true;
                    ch.clear_wait();
                    ch.clear_unavailable();
                    ch.updated_ms = now;
                    let id = ch.current_track_id().map(str::to_string);
                    if let Some(id) = id {
                        self.push_history(id);
                    }
                } else {
                    self.channels[ch_idx].clear_unavailable();
                    self.begin_track(ch_idx, now);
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
                if self.channels[ch_idx].waiting {
                    return Ok(());
                }
                let raw_pos = req_u64(&action, "position_ms", "Konum bilgisi gerekli.")?;
                let dur = self.current_duration(ch_idx);
                let limit = if dur > 0 { dur } else { MAX_POSITION_MS };
                let ch = &mut self.channels[ch_idx];
                if ch.queue.is_empty() {
                    return Err("Sırada oynatılacak parça yok.".to_string());
                }
                ch.position_ms = raw_pos.min(limit);
                ch.clear_unavailable();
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
                    ch.clear_unavailable();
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
                ch.votes.clear();
                ch.clear_unavailable();
                if ch.is_active() {
                    self.begin_track(ch_idx, now);
                } else {
                    ch.position_ms = 0;
                    ch.updated_ms = now;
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
            "ready" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let track_id = req_str(&action, "id", "Parça kimliği gerekli.")?;
                let updated_ms = req_u64(&action, "updated_ms", "Zaman damgası gerekli.")?;
                let ch_idx = self.channel_index(ch_id)?;
                let ch = &mut self.channels[ch_idx];
                if !ch.is_member(actor) {
                    return Err("Hazır bildirmek için önce kanala katılmalısınız.".to_string());
                }
                if !ch.waiting
                    || ch.current_track_id() != Some(track_id)
                    || ch.updated_ms != updated_ms
                {
                    return Ok(());
                }
                if !ch.ready.iter().any(|r| r == actor) {
                    ch.ready.push(actor.to_string());
                }
                ch.unavailable.retain(|u| u != actor);
                self.settle_wait(ch_idx, now);
                Ok(())
            }
            "prepare" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let ch_idx = self.channel_index(ch_id)?;
                self.require_enqueue(actor, host, ch_idx)?;
                let track_id = req_str(&action, "id", "Parça kimliği gerekli.")?.trim();
                if !is_strict_youtube_id(track_id) {
                    return Err("Geçersiz YouTube parça kimliği.".to_string());
                }
                let full = action.get("full").and_then(Value::as_bool).unwrap_or(false);
                let ch = &mut self.channels[ch_idx];
                if let Some(pos) = ch.preparing.iter().position(|p| p.id == track_id) {
                    let prev = ch.preparing.remove(pos);
                    ch.preparing.push(Prepare {
                        id: prev.id,
                        full: prev.full || full,
                    });
                } else {
                    ch.preparing.push(Prepare {
                        id: track_id.to_string(),
                        full,
                    });
                    if ch.preparing.len() > MAX_PREPARING {
                        let extra = ch.preparing.len() - MAX_PREPARING;
                        ch.preparing.drain(0..extra);
                    }
                }
                Ok(())
            }
            "unavailable" => {
                let ch_id = req_str(&action, "channel", "Kanal belirtilmedi.")?;
                let track_id = req_str(&action, "id", "Parça kimliği gerekli.")?;
                let updated_ms = req_u64(&action, "updated_ms", "Zaman damgası gerekli.")?;
                let ch_idx = self.channel_index(ch_id)?;
                let ch = &mut self.channels[ch_idx];
                if !ch.is_member(actor) {
                    return Err("Hata bildirmek için önce kanala katılmalısınız.".to_string());
                }
                if !ch.is_active()
                    || ch.current_track_id() != Some(track_id)
                    || ch.updated_ms != updated_ms
                {
                    return Ok(());
                }
                if !ch.unavailable.iter().any(|u| u == actor) {
                    ch.unavailable.push(actor.to_string());
                }
                ch.ready.retain(|r| r != actor);
                if ch.waiting {
                    self.settle_wait(ch_idx, now);
                } else if ch.all_unavailable() {
                    self.skip_unavailable(ch_idx, now);
                }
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
                    ch.clear_unavailable();
                    ch.updated_ms = now;
                }
                ch.queue.remove(target);
                if ch.queue.is_empty() {
                    ch.index = 0;
                    ch.playing = false;
                    ch.clear_wait();
                    ch.position_ms = 0;
                    ch.votes.clear();
                    ch.clear_unavailable();
                    ch.updated_ms = now;
                } else if target < ch.index {
                    ch.index -= 1;
                } else if target == ch.index {
                    ch.votes.clear();
                    ch.clear_unavailable();
                    if ch.index >= ch.queue.len() {
                        ch.index = 0;
                        ch.playing = false;
                        ch.clear_wait();
                        ch.position_ms = 0;
                        ch.updated_ms = now;
                    } else if ch.is_active() {
                        self.begin_track(ch_idx, now);
                    } else {
                        ch.position_ms = 0;
                        ch.updated_ms = now;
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
                ch.clear_wait();
                ch.position_ms = 0;
                ch.votes.clear();
                ch.clear_unavailable();
                ch.updated_ms = now;
                Ok(())
            }
            _ => Err(format!("Bilinmeyen işlem: {op}")),
        }
    }

    pub fn disconnect(&mut self, user: &str, now: u64) {
        self.djs.retain(|u| u != user);
        let mut changed = false;
        for i in 0..self.channels.len() {
            let ch = &mut self.channels[i];
            let was_member = ch.members.iter().any(|m| m == user);
            ch.members.retain(|m| m != user);
            ch.votes.retain(|v| v != user);
            ch.unavailable.retain(|u| u != user);
            ch.ready.retain(|r| r != user);
            if was_member {
                self.after_member_removed(i, now);
                changed = true;
            }
        }
        if changed {
            for ch in &mut self.channels {
                let seed = shuffle_seed(now, ch);
                sync_next(ch, seed);
            }
        }
    }

    pub fn restore(&mut self, now: u64) {
        self.djs.clear();
        for ch in &mut self.channels {
            ch.members.clear();
            ch.picker.clear();
            ch.votes.clear();
            ch.clear_unavailable();
            ch.clear_wait();
            ch.preparing.clear();
            ch.next.clear();
            ch.playing = false;
            ch.updated_ms = now;
        }
    }

    pub fn tick(&mut self, now: u64) -> bool {
        let mut changed = false;
        for i in 0..self.channels.len() {
            if self.channels[i].waiting {
                if self.settle_wait(i, now) {
                    changed = true;
                }
                continue;
            }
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
        if changed {
            for ch in &mut self.channels {
                let seed = shuffle_seed(now, ch);
                sync_next(ch, seed);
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

    fn begin_track(&mut self, ch_idx: usize, now: u64) {
        let ch = &mut self.channels[ch_idx];
        ch.position_ms = 0;
        ch.updated_ms = now;
        ch.ready.clear();
        if ch.members.is_empty() {
            ch.waiting = false;
            ch.wait_since = 0;
            ch.playing = true;
        } else {
            ch.playing = false;
            ch.waiting = true;
            ch.wait_since = now;
        }
        let id = ch.current_track_id().map(str::to_string);
        if let Some(id) = id {
            self.push_history(id);
        }
    }

    fn settle_wait(&mut self, ch_idx: usize, now: u64) -> bool {
        let ch = &self.channels[ch_idx];
        if !ch.waiting {
            return false;
        }
        if ch.all_unavailable() {
            self.skip_unavailable(ch_idx, now);
            return true;
        }
        let elapsed = now.saturating_sub(ch.wait_since);
        let has_ready = ch.has_ready();
        let start = (ch.all_settled() && has_ready)
            || (elapsed >= WAIT_PARTIAL_MS && has_ready)
            || elapsed >= WAIT_MAX_MS;
        if start {
            let ch = &mut self.channels[ch_idx];
            ch.waiting = false;
            ch.ready.clear();
            ch.wait_since = 0;
            ch.playing = true;
            ch.updated_ms = now;
            return true;
        }
        false
    }

    fn pause_channel(&mut self, ch_idx: usize, now: u64) {
        let dur = self.current_duration(ch_idx);
        let pos = self.effective_position(ch_idx, now);
        let ch = &mut self.channels[ch_idx];
        ch.position_ms = if dur > 0 { pos.min(dur) } else { pos };
        ch.playing = false;
        ch.clear_wait();
        ch.clear_unavailable();
        ch.updated_ms = now;
    }

    fn after_member_removed(&mut self, ch_idx: usize, now: u64) {
        let ch = &mut self.channels[ch_idx];
        if !ch.is_member(&ch.picker) {
            ch.picker.clear();
        }
        if self.channels[ch_idx].members.is_empty() {
            if self.channels[ch_idx].is_active() {
                self.pause_channel(ch_idx, now);
            }
            self.channels[ch_idx].votes.clear();
            self.channels[ch_idx].clear_unavailable();
            self.channels[ch_idx].clear_wait();
        } else if self.channels[ch_idx].has_majority_vote()
            && !self.channels[ch_idx].queue.is_empty()
        {
            self.advance_channel(ch_idx, now, true);
        } else if self.channels[ch_idx].waiting {
            self.settle_wait(ch_idx, now);
        } else if self.channels[ch_idx].playing
            && self.channels[ch_idx].all_unavailable()
            && !self.channels[ch_idx].queue.is_empty()
        {
            self.skip_unavailable(ch_idx, now);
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
        ch.queue.push(track_id);
        if play_now {
            ch.picker.clear();
            ch.index = ch.queue.len() - 1;
            ch.votes.clear();
            ch.clear_unavailable();
            self.begin_track(ch_idx, now);
        } else if was_empty {
            ch.index = 0;
            ch.position_ms = 0;
            ch.clear_unavailable();
            ch.updated_ms = now;
        }
        Ok(())
    }

    fn skip_unavailable(&mut self, ch_idx: usize, now: u64) {
        let len = self.channels[ch_idx].queue.len();
        if len == 0 {
            let ch = &mut self.channels[ch_idx];
            ch.index = 0;
            ch.playing = false;
            ch.clear_wait();
            ch.position_ms = 0;
            ch.votes.clear();
            ch.clear_unavailable();
            ch.updated_ms = now;
            return;
        }
        let next_skips = self.channels[ch_idx].fail_skips.saturating_add(1);
        if next_skips >= len {
            let ch = &mut self.channels[ch_idx];
            ch.playing = false;
            ch.clear_wait();
            ch.position_ms = 0;
            ch.votes.clear();
            ch.clear_unavailable();
            ch.updated_ms = now;
            return;
        }
        self.channels[ch_idx].fail_skips = next_skips;
        self.advance_channel_inner(ch_idx, now, true, false);
    }

    fn advance_channel(&mut self, ch_idx: usize, now: u64, manual: bool) {
        self.advance_channel_inner(ch_idx, now, manual, true);
    }

    fn advance_channel_inner(
        &mut self,
        ch_idx: usize,
        now: u64,
        manual: bool,
        reset_fail_skips: bool,
    ) {
        let ch = &mut self.channels[ch_idx];
        let len = ch.queue.len();
        if len == 0 {
            ch.index = 0;
            ch.playing = false;
            ch.clear_wait();
            ch.position_ms = 0;
            ch.votes.clear();
            ch.clear_unavailable();
            ch.updated_ms = now;
            return;
        }

        if !manual && ch.repeat == "one" {
            ch.position_ms = 0;
            ch.votes.clear();
            ch.unavailable.clear();
            if reset_fail_skips {
                ch.fail_skips = 0;
            }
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
            let next_idx = if !ch.next.is_empty() {
                ch.queue
                    .iter()
                    .enumerate()
                    .position(|(i, id)| i != ch.index && id == &ch.next)
            } else {
                None
            };
            ch.index =
                next_idx.unwrap_or_else(|| pick_other_index(len, ch.index, shuffle_seed(now, ch)));
            ch.next.clear();
        } else if ch.index + 1 < len {
            ch.index += 1;
        } else if ch.repeat == "all" {
            ch.index = 0;
        } else {
            ch.playing = false;
            ch.clear_wait();
            ch.position_ms = 0;
            ch.votes.clear();
            ch.clear_unavailable();
            ch.updated_ms = now;
            return;
        }

        ch.votes.clear();
        ch.unavailable.clear();
        if reset_fail_skips {
            ch.fail_skips = 0;
        }
        if ch.is_active() {
            self.begin_track(ch_idx, now);
        } else {
            ch.position_ms = 0;
            ch.updated_ms = now;
        }
        let seed = shuffle_seed(now, &self.channels[ch_idx]);
        sync_next(&mut self.channels[ch_idx], seed);
    }

    fn remove_track_occurrences(&mut self, ch_idx: usize, track_id: &str, now: u64) {
        let ch = &mut self.channels[ch_idx];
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
            ch.clear_wait();
            ch.position_ms = 0;
            ch.votes.clear();
            ch.clear_unavailable();
            ch.updated_ms = now;
            return;
        }

        ch.index = old_index.saturating_sub(removed_before);
        if removed_current {
            ch.votes.clear();
            ch.clear_unavailable();
            if ch.index >= ch.queue.len() {
                ch.index = 0;
                ch.playing = false;
                ch.clear_wait();
                ch.position_ms = 0;
                ch.updated_ms = now;
            } else if ch.is_active() {
                self.begin_track(ch_idx, now);
            } else {
                ch.position_ms = 0;
                ch.updated_ms = now;
            }
        } else if ch.index >= ch.queue.len() {
            ch.index = ch.queue.len() - 1;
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

        // Open controls lets joined bob start waiting (position_ms == 0).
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
        assert!(m.channels[0].waiting);
        assert!(!m.channels[0].playing);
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

    fn setup_playing_yt_channel(
        members: &[&str],
        tracks: &[(&str, &str, u64)],
        repeat: &str,
        shuffle: bool,
    ) -> (Music, Vec<String>) {
        let mut m = Music::default();
        let u = users();
        for user in members {
            m.apply(
                user,
                "host",
                &u,
                json!({"op": "join", "channel": DEFAULT_CHANNEL_ID}),
                10,
            )
            .unwrap();
        }
        for (i, (id, title, dur)) in tracks.iter().enumerate() {
            let mode = if i == 0 { "play" } else { "queue" };
            m.apply(
                "host",
                "host",
                &u,
                json!({"op": "add", "channel": DEFAULT_CHANNEL_ID, "mode": mode, "track": track(id, title, *dur)}),
                100,
            )
            .unwrap();
        }
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "repeat", "channel": DEFAULT_CHANNEL_ID, "value": repeat}),
            100,
        )
        .unwrap();
        if shuffle {
            m.apply(
                "host",
                "host",
                &u,
                json!({"op": "shuffle", "channel": DEFAULT_CHANNEL_ID}),
                100,
            )
            .unwrap();
        }
        // Start playing: mark all members ready so tests exercise active playback.
        let id = m.channels[0].current_track_id().unwrap().to_string();
        let ts = m.channels[0].updated_ms;
        for user in members {
            m.apply(
                user,
                "host",
                &u,
                json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": id, "updated_ms": ts}),
                100,
            )
            .unwrap();
        }
        (m, u)
    }

    #[test]
    fn unavailable_single_failure_does_not_skip_and_all_failures_skip() {
        let yt_b = "yt:abcdefghijk";
        let (mut m, u) =
            setup_playing_yt_channel(&["alice", "bob"], &[(YT_ID, "A", 10_000), (yt_b, "B", 10_000)], "off", false);
        let ts = m.channels[0].updated_ms;

        // Non-member rejected.
        assert!(m
            .apply(
                "carol",
                "host",
                &u,
                json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": ts}),
                110,
            )
            .is_err());

        // Single failure and duplicate report do not skip.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": ts}),
            120,
        )
        .unwrap();
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": ts}),
            125,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 0);
        assert!(m.channels[0].playing);
        assert_eq!(m.channels[0].unavailable, vec!["alice"]);

        // Second member fails -> skips to next track and clears reports.
        m.apply(
            "bob",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": ts}),
            130,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 1);
        assert!(m.channels[0].waiting);
        assert!(!m.channels[0].playing);
        assert!(m.channels[0].unavailable.is_empty());
        assert_eq!(m.channels[0].fail_skips, 1);
        assert_eq!(m.channels[0].updated_ms, 130);
    }

    #[test]
    fn unavailable_stale_and_paused_reports_ignored() {
        let yt_b = "yt:abcdefghijk";
        let (mut m, u) =
            setup_playing_yt_channel(&["alice"], &[(YT_ID, "A", 10_000), (yt_b, "B", 10_000)], "off", false);
        let ts = m.channels[0].updated_ms;

        // Wrong track id -> Ok, no change.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": yt_b, "updated_ms": ts}),
            110,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 0);
        assert!(m.channels[0].unavailable.is_empty());

        // Wrong updated_ms -> Ok, no change.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": ts + 1}),
            115,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 0);
        assert!(m.channels[0].unavailable.is_empty());

        // Paused channel -> Ok, no change.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "pause", "channel": DEFAULT_CHANNEL_ID}),
            120,
        )
        .unwrap();
        let paused_ts = m.channels[0].updated_ms;
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": paused_ts}),
            125,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 0);
        assert!(!m.channels[0].playing);
        assert!(m.channels[0].unavailable.is_empty());
    }

    #[test]
    fn unavailable_all_failing_queue_pauses_in_all_modes() {
        let yt_b = "yt:abcdefghijk";
        let yt_c = "yt:lmnopqrstuv";

        // Repeat all
        let (mut m, u) = setup_playing_yt_channel(
            &["alice"],
            &[(YT_ID, "A", 10_000), (yt_b, "B", 10_000)],
            "all",
            false,
        );
        let mut now = 200;
        for _ in 0..2 {
            let id = m.channels[0].current_track_id().unwrap().to_string();
            let ts = m.channels[0].updated_ms;
            m.apply(
                "alice",
                "host",
                &u,
                json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": id, "updated_ms": ts}),
                now,
            )
            .unwrap();
            now += 10;
        }
        assert!(!m.channels[0].playing);
        assert!(m.channels[0].unavailable.is_empty());
        assert_eq!(m.channels[0].fail_skips, 0);

        // Repeat one (forced advance moves to next track, then stops)
        let (mut m, u) = setup_playing_yt_channel(
            &["alice"],
            &[(YT_ID, "A", 10_000), (yt_b, "B", 10_000)],
            "one",
            false,
        );
        let id = m.channels[0].current_track_id().unwrap().to_string();
        let ts = m.channels[0].updated_ms;
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": id, "updated_ms": ts}),
            200,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 1);
        assert!(m.channels[0].waiting);
        assert!(!m.channels[0].playing);

        let id = m.channels[0].current_track_id().unwrap().to_string();
        let ts = m.channels[0].updated_ms;
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": id, "updated_ms": ts}),
            210,
        )
        .unwrap();
        assert!(!m.channels[0].playing);
        assert!(!m.channels[0].waiting);
        assert_eq!(m.channels[0].fail_skips, 0);

        // Shuffle
        let (mut m, u) = setup_playing_yt_channel(
            &["alice"],
            &[(YT_ID, "A", 10_000), (yt_b, "B", 10_000), (yt_c, "C", 10_000)],
            "all",
            true,
        );
        for step in 0..3 {
            assert!(m.channels[0].playing || m.channels[0].waiting);
            let id = m.channels[0].current_track_id().unwrap().to_string();
            let ts = m.channels[0].updated_ms;
            m.apply(
                "alice",
                "host",
                &u,
                json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": id, "updated_ms": ts}),
                300 + step * 10,
            )
            .unwrap();
        }
        assert!(!m.channels[0].playing);
        assert!(!m.channels[0].waiting);
        assert_eq!(m.channels[0].fail_skips, 0);

        // Single-item queue under repeat all / one / shuffle
        for (repeat, shuffle) in [("all", false), ("one", false), ("off", true)] {
            let (mut m, u) =
                setup_playing_yt_channel(&["alice"], &[(YT_ID, "A", 10_000)], repeat, shuffle);
            let ts = m.channels[0].updated_ms;
            m.apply(
                "alice",
                "host",
                &u,
                json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": ts}),
                400,
            )
            .unwrap();
            assert!(!m.channels[0].playing);
            assert!(!m.channels[0].waiting);
            assert_eq!(m.channels[0].fail_skips, 0);
        }
    }

    #[test]
    fn unavailable_leaving_or_disconnecting_member_triggers_skip() {
        let yt_b = "yt:abcdefghijk";
        let (mut m, u) =
            setup_playing_yt_channel(&["alice", "bob"], &[(YT_ID, "A", 10_000), (yt_b, "B", 10_000)], "off", false);
        let ts = m.channels[0].updated_ms;

        // Alice fails, bob hasn't -> still on track 0.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": ts}),
            110,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 0);

        // Bob leaves -> alice is the only remaining member and has failed -> skip.
        m.apply(
            "bob",
            "host",
            &u,
            json!({"op": "leave", "channel": DEFAULT_CHANNEL_ID}),
            120,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 1);
        assert!(m.channels[0].waiting);
        assert!(!m.channels[0].playing);
        assert!(m.channels[0].unavailable.is_empty());

        // Also verify disconnect path when alice joins back and bob disconnects.
        let (mut m, u) =
            setup_playing_yt_channel(&["alice", "bob"], &[(YT_ID, "A", 10_000), (yt_b, "B", 10_000)], "off", false);
        let ts = m.channels[0].updated_ms;
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": ts}),
            110,
        )
        .unwrap();
        m.disconnect("bob", 120);
        assert_eq!(m.channels[0].index, 1);
        assert!(m.channels[0].waiting);
        assert!(!m.channels[0].playing);
        assert!(m.channels[0].unavailable.is_empty());
    }

    #[test]
    fn old_channel_json_deserializes_with_defaults() {
        let raw = json!({
            "id": "general",
            "name": "Genel Müzik",
            "members": ["alice"],
            "queue": [YT_ID],
            "index": 0,
            "playing": true,
            "position_ms": 1000,
            "updated_ms": 2000,
            "repeat": "off",
            "shuffle": false,
            "votes": [],
            "picker": ""
        });
        let ch: Channel = serde_json::from_value(raw).unwrap();
        assert!(ch.unavailable.is_empty());
        assert_eq!(ch.fail_skips, 0);
        assert!(!ch.waiting);
        assert!(ch.ready.is_empty());
        assert_eq!(ch.wait_since, 0);
        assert!(ch.next.is_empty());
        assert!(ch.preparing.is_empty());
    }

    #[test]
    fn describe_permissions_and_no_overwrite() {
        let mut m = Music::default();
        let u = users();

        // Add placeholder YT track with empty artist and 0 duration.
        m.apply(
            "host",
            "host",
            &u,
            json!({
                "op": "add",
                "mode": "save",
                "track": {
                    "id": YT_ID,
                    "title": "YouTube Videosu",
                    "artist": "",
                    "duration_ms": 0
                }
            }),
            10,
        )
        .unwrap();

        // Non-host rejected.
        assert!(m
            .apply(
                "alice",
                "host",
                &u,
                json!({
                    "op": "describe",
                    "id": YT_ID,
                    "title": "Yeni Başlık",
                    "artist": "Sanatçı",
                    "duration_ms": 120_000
                }),
                20,
            )
            .is_err());

        // Unknown id rejected.
        assert!(m
            .apply(
                "host",
                "host",
                &u,
                json!({
                    "op": "describe",
                    "id": "yt:nonexistent",
                    "title": "Başlık",
                    "artist": "Sanatçı",
                    "duration_ms": 120_000
                }),
                25,
            )
            .is_err());

        // Host fills placeholder title, empty artist, 0 duration (sanitized and clamped).
        m.apply(
            "host",
            "host",
            &u,
            json!({
                "op": "describe",
                "id": YT_ID,
                "title": "  Gerçek\nBaşlık  ",
                "artist": "  Gerçek\tSanatçı ",
                "duration_ms": MAX_TRACK_DURATION_MS + 999
            }),
            30,
        )
        .unwrap();
        let t = m.library.iter().find(|t| t.id == YT_ID).unwrap();
        assert_eq!(t.title, "Gerçek Başlık");
        assert_eq!(t.artist, "Gerçek Sanatçı");
        assert_eq!(t.duration_ms, MAX_TRACK_DURATION_MS);

        // Does not overwrite existing non-placeholder title, artist, or duration.
        m.apply(
            "host",
            "host",
            &u,
            json!({
                "op": "describe",
                "id": YT_ID,
                "title": "Üzerine Yazma",
                "artist": "Başka Sanatçı",
                "duration_ms": 5_000
            }),
            40,
        )
        .unwrap();
        let t = m.library.iter().find(|t| t.id == YT_ID).unwrap();
        assert_eq!(t.title, "Gerçek Başlık");
        assert_eq!(t.artist, "Gerçek Sanatçı");
        assert_eq!(t.duration_ms, MAX_TRACK_DURATION_MS);

        // Non-yt track is a no-op returning Ok.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "add", "mode": "save", "track": track(SHA_A, "YouTube Videosu", 0)}),
            50,
        )
        .unwrap();
        m.apply(
            "host",
            "host",
            &u,
            json!({
                "op": "describe",
                "id": SHA_A,
                "title": "Değişmemeli",
                "artist": "X",
                "duration_ms": 10_000
            }),
            60,
        )
        .unwrap();
        let t = m.library.iter().find(|t| t.id == SHA_A).unwrap();
        assert_eq!(t.title, "YouTube Videosu");
        assert_eq!(t.duration_ms, 0);
    }

    fn setup_waiting_channel(
        members: &[&str],
        tracks: &[(&str, &str, u64)],
        start_now: u64,
    ) -> (Music, Vec<String>) {
        let mut m = Music::default();
        let u = users();
        for user in members {
            m.apply(
                user,
                "host",
                &u,
                json!({"op": "join", "channel": DEFAULT_CHANNEL_ID}),
                10,
            )
            .unwrap();
        }
        for (i, (id, title, dur)) in tracks.iter().enumerate() {
            let mode = if i == 0 { "play" } else { "queue" };
            m.apply(
                "host",
                "host",
                &u,
                json!({"op": "add", "channel": DEFAULT_CHANNEL_ID, "mode": mode, "track": track(id, title, *dur)}),
                start_now,
            )
            .unwrap();
        }
        (m, u)
    }

    #[test]
    fn wait_all_ready_starts_and_keeps_clock_frozen() {
        let (mut m, u) = setup_waiting_channel(&["alice", "bob"], &[(YT_ID, "A", 30_000)], 1_000);
        assert!(m.channels[0].waiting);
        assert!(!m.channels[0].playing);
        assert_eq!(m.channels[0].position_ms, 0);
        assert_eq!(m.channels[0].updated_ms, 1_000);
        assert_eq!(m.channels[0].wait_since, 1_000);

        // First ready keeps waiting with updated_ms unchanged.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            2_000,
        )
        .unwrap();
        // Duplicate ready is deduped.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            2_100,
        )
        .unwrap();
        assert!(m.channels[0].waiting);
        assert!(!m.channels[0].playing);
        assert_eq!(m.channels[0].ready, vec!["alice"]);
        assert_eq!(m.channels[0].updated_ms, 1_000);

        // Second ready starts playback at now.
        m.apply(
            "bob",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            3_500,
        )
        .unwrap();
        assert!(!m.channels[0].waiting);
        assert!(m.channels[0].playing);
        assert!(m.channels[0].ready.is_empty());
        assert_eq!(m.channels[0].wait_since, 0);
        assert_eq!(m.channels[0].updated_ms, 3_500);
        assert_eq!(m.channels[0].position_ms, 0);
    }

    #[test]
    fn wait_partial_timeout_at_20s_with_one_ready() {
        let (mut m, u) = setup_waiting_channel(&["alice", "bob"], &[(YT_ID, "A", 30_000)], 1_000);
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            5_000,
        )
        .unwrap();
        assert!(!m.tick(20_999));
        assert!(m.channels[0].waiting);
        assert!(!m.channels[0].playing);

        assert!(m.tick(21_000));
        assert!(!m.channels[0].waiting);
        assert!(m.channels[0].playing);
        assert_eq!(m.channels[0].updated_ms, 21_000);
        assert!(m.channels[0].ready.is_empty());
    }

    #[test]
    fn wait_nobody_ready_starts_at_120s_not_20s() {
        let (mut m, _u) = setup_waiting_channel(&["alice", "bob"], &[(YT_ID, "A", 30_000)], 1_000);
        assert!(!m.tick(21_000));
        assert!(m.channels[0].waiting);
        assert!(!m.tick(120_999));
        assert!(m.channels[0].waiting);

        assert!(m.tick(121_000));
        assert!(!m.channels[0].waiting);
        assert!(m.channels[0].playing);
        assert_eq!(m.channels[0].updated_ms, 121_000);
    }

    #[test]
    fn wait_one_failed_plus_one_ready_starts_and_keeps_unavailable() {
        let (mut m, u) = setup_waiting_channel(&["alice", "bob"], &[(YT_ID, "A", 30_000)], 1_000);
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            2_000,
        )
        .unwrap();
        assert!(m.channels[0].waiting);
        assert_eq!(m.channels[0].unavailable, vec!["alice"]);

        // Ready removes actor from unavailable if same actor flips state.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            2_100,
        )
        .unwrap();
        assert!(m.channels[0].unavailable.is_empty());
        assert_eq!(m.channels[0].ready, vec!["alice"]);

        // Now alice fails again (removed from ready) and bob is ready -> starts keeping alice unavailable.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            2_200,
        )
        .unwrap();
        assert!(m.channels[0].ready.is_empty());
        assert_eq!(m.channels[0].unavailable, vec!["alice"]);

        m.apply(
            "bob",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            2_500,
        )
        .unwrap();
        assert!(!m.channels[0].waiting);
        assert!(m.channels[0].playing);
        assert_eq!(m.channels[0].unavailable, vec!["alice"]);
        assert_eq!(m.channels[0].updated_ms, 2_500);
    }

    #[test]
    fn wait_all_failed_skips_and_stops_after_full_queue() {
        let yt_b = "yt:abcdefghijk";
        let (mut m, u) = setup_waiting_channel(
            &["alice", "bob"],
            &[(YT_ID, "A", 30_000), (yt_b, "B", 30_000)],
            1_000,
        );
        for user in ["alice", "bob"] {
            m.apply(
                user,
                "host",
                &u,
                json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
                1_500,
            )
            .unwrap();
        }
        assert_eq!(m.channels[0].index, 1);
        assert!(m.channels[0].waiting);
        assert!(!m.channels[0].playing);
        assert_eq!(m.channels[0].fail_skips, 1);
        assert_eq!(m.channels[0].updated_ms, 1_500);

        for user in ["alice", "bob"] {
            m.apply(
                user,
                "host",
                &u,
                json!({"op": "unavailable", "channel": DEFAULT_CHANNEL_ID, "id": yt_b, "updated_ms": 1_500}),
                2_000,
            )
            .unwrap();
        }
        assert!(!m.channels[0].waiting);
        assert!(!m.channels[0].playing);
        assert_eq!(m.channels[0].fail_skips, 0);
    }

    #[test]
    fn wait_leave_and_disconnect_complete_wait() {
        // Leave path
        let (mut m, u) = setup_waiting_channel(&["alice", "bob"], &[(YT_ID, "A", 30_000)], 1_000);
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            1_200,
        )
        .unwrap();
        m.apply(
            "bob",
            "host",
            &u,
            json!({"op": "leave", "channel": DEFAULT_CHANNEL_ID}),
            1_500,
        )
        .unwrap();
        assert!(!m.channels[0].waiting);
        assert!(m.channels[0].playing);
        assert_eq!(m.channels[0].updated_ms, 1_500);

        // Disconnect path
        let (mut m, u) = setup_waiting_channel(&["alice", "bob"], &[(YT_ID, "A", 30_000)], 1_000);
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            1_200,
        )
        .unwrap();
        m.disconnect("bob", 1_600);
        assert!(!m.channels[0].waiting);
        assert!(m.channels[0].playing);
        assert_eq!(m.channels[0].updated_ms, 1_600);
    }

    #[test]
    fn wait_pause_cancels_and_seek_play_are_noops_and_stale_ready_ignored() {
        let yt_b = "yt:abcdefghijk";
        let (mut m, u) = setup_waiting_channel(
            &["alice", "bob"],
            &[(YT_ID, "A", 30_000), (yt_b, "B", 30_000)],
            1_000,
        );

        // Non-member rejected.
        assert!(m
            .apply(
                "carol",
                "host",
                &u,
                json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
                1_100,
            )
            .is_err());

        // Stale id and updated_ms silently ignored.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": yt_b, "updated_ms": 1_000}),
            1_100,
        )
        .unwrap();
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 999}),
            1_100,
        )
        .unwrap();
        assert!(m.channels[0].ready.is_empty());

        // Seek while waiting is ignored with Ok.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "seek", "channel": DEFAULT_CHANNEL_ID, "position_ms": 5_000}),
            1_200,
        )
        .unwrap();
        assert_eq!(m.channels[0].position_ms, 0);
        assert_eq!(m.channels[0].updated_ms, 1_000);

        // Play while waiting is a no-op.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "play", "channel": DEFAULT_CHANNEL_ID}),
            1_300,
        )
        .unwrap();
        assert!(m.channels[0].waiting);
        assert_eq!(m.channels[0].updated_ms, 1_000);

        // Pause cancels wait and sets updated_ms.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "pause", "channel": DEFAULT_CHANNEL_ID}),
            1_400,
        )
        .unwrap();
        assert!(!m.channels[0].waiting);
        assert!(!m.channels[0].playing);
        assert!(m.channels[0].ready.is_empty());
        assert_eq!(m.channels[0].wait_since, 0);
        assert_eq!(m.channels[0].updated_ms, 1_400);

        // Ready while not waiting is silently ignored.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_400}),
            1_500,
        )
        .unwrap();
        assert!(m.channels[0].ready.is_empty());
    }

    #[test]
    fn resume_mid_track_does_not_wait_and_prev_while_waiting_goes_back() {
        let yt_b = "yt:abcdefghijk";
        let (mut m, u) = setup_waiting_channel(
            &["alice"],
            &[(YT_ID, "A", 30_000), (yt_b, "B", 30_000)],
            1_000,
        );
        // Make alice ready -> playing.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "ready", "channel": DEFAULT_CHANNEL_ID, "id": YT_ID, "updated_ms": 1_000}),
            1_000,
        )
        .unwrap();
        assert!(m.channels[0].playing);

        // Pause mid-track, then resume -> no wait.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "pause", "channel": DEFAULT_CHANNEL_ID}),
            5_000,
        )
        .unwrap();
        assert_eq!(m.channels[0].position_ms, 4_000);
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "play", "channel": DEFAULT_CHANNEL_ID}),
            6_000,
        )
        .unwrap();
        assert!(m.channels[0].playing);
        assert!(!m.channels[0].waiting);

        // Advance to track 1 -> enters wait.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "next", "channel": DEFAULT_CHANNEL_ID}),
            7_000,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 1);
        assert!(m.channels[0].waiting);

        // Prev while waiting goes back to track 0 and waits.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "prev", "channel": DEFAULT_CHANNEL_ID}),
            8_000,
        )
        .unwrap();
        assert_eq!(m.channels[0].index, 0);
        assert!(m.channels[0].waiting);
        assert_eq!(m.channels[0].updated_ms, 8_000);
    }

    #[test]
    fn prepare_dedupe_upgrade_cap_permission_and_validation() {
        let mut m = Music::default();
        let u = users();
        let id1 = "yt:aaaaaaaaaaa";
        let id2 = "yt:bbbbbbbbbbb";
        let id3 = "yt:ccccccccccc";
        let id4 = "yt:ddddddddddd";

        // Non-member without DJ cannot prepare.
        assert!(m
            .apply(
                "alice",
                "host",
                &u,
                json!({"op": "prepare", "channel": DEFAULT_CHANNEL_ID, "id": id1, "full": false}),
                10,
            )
            .is_err());

        // Invalid IDs rejected (too short, too long, wrong prefix, bad char).
        for bad in ["yt:short", "yt:toolong12345", "sp:4uLU6hMCjMI", "yt:bad!char123"] {
            assert!(m
                .apply(
                    "host",
                    "host",
                    &u,
                    json!({"op": "prepare", "channel": DEFAULT_CHANNEL_ID, "id": bad, "full": false}),
                    11,
                )
                .is_err());
        }

        // Alice joins -> can prepare.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "join", "channel": DEFAULT_CHANNEL_ID}),
            12,
        )
        .unwrap();
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "prepare", "channel": DEFAULT_CHANNEL_ID, "id": id1, "full": false}),
            13,
        )
        .unwrap();
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "prepare", "channel": DEFAULT_CHANNEL_ID, "id": id2, "full": false}),
            14,
        )
        .unwrap();
        // Upgrade id1 full:false -> full:true and move to newest (last).
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "prepare", "channel": DEFAULT_CHANNEL_ID, "id": id1, "full": true}),
            15,
        )
        .unwrap();
        // Attempt downgrade full:true -> full:false keeps full:true.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "prepare", "channel": DEFAULT_CHANNEL_ID, "id": id1, "full": false}),
            16,
        )
        .unwrap();
        assert_eq!(
            m.channels[0].preparing,
            vec![
                Prepare { id: id2.into(), full: false },
                Prepare { id: id1.into(), full: true },
            ]
        );

        // Cap at 3, oldest evicted.
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "prepare", "channel": DEFAULT_CHANNEL_ID, "id": id3, "full": false}),
            17,
        )
        .unwrap();
        m.apply(
            "alice",
            "host",
            &u,
            json!({"op": "prepare", "channel": DEFAULT_CHANNEL_ID, "id": id4, "full": true}),
            18,
        )
        .unwrap();
        assert_eq!(
            m.channels[0].preparing,
            vec![
                Prepare { id: id1.into(), full: true },
                Prepare { id: id3.into(), full: false },
                Prepare { id: id4.into(), full: true },
            ]
        );

        // Does not touch history or library.
        assert!(m.history.is_empty());
        assert!(m.library.is_empty());

        // Restore clears preparing.
        m.restore(20);
        assert!(m.channels[0].preparing.is_empty());
    }

    #[test]
    fn shuffle_next_is_used_and_survives_edits() {
        let mut m = Music::default();
        let u = users();
        let sha_c = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
        for (id, mode) in [(SHA_A, "play"), (SHA_B, "queue"), (sha_c, "queue")] {
            m.apply(
                "host",
                "host",
                &u,
                json!({"op": "add", "channel": DEFAULT_CHANNEL_ID, "mode": mode, "track": track(id, "T", 10_000)}),
                100,
            )
            .unwrap();
        }
        assert!(m.channels[0].next.is_empty());

        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "shuffle", "channel": DEFAULT_CHANNEL_ID}),
            110,
        )
        .unwrap();
        let chosen = m.channels[0].next.clone();
        assert!(!chosen.is_empty());
        assert_ne!(chosen, SHA_A);

        // Queue edit (append another copy of SHA_A) preserves chosen next.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "enqueue", "channel": DEFAULT_CHANNEL_ID, "mode": "queue", "id": SHA_A}),
            120,
        )
        .unwrap();
        assert_eq!(m.channels[0].next, chosen);

        // Advance actually lands on `chosen`, and picks a new `next` != current index.
        m.apply(
            "host",
            "host",
            &u,
            json!({"op": "next", "channel": DEFAULT_CHANNEL_ID}),
            130,
        )
        .unwrap();
        assert_eq!(m.channels[0].current_track_id(), Some(chosen.as_str()));
        assert!(!m.channels[0].next.is_empty());
        let ch = &m.channels[0];
        assert!(is_valid_next(ch, &ch.next));

        // Restore clears next.
        m.restore(200);
        assert!(m.channels[0].next.is_empty());
    }

    #[test]
    fn shuffle_seed_varies_for_five_track_queue() {
        let mut ch = Channel::new(DEFAULT_CHANNEL_ID.to_string(), "Genel".to_string(), 100);
        ch.shuffle = true;
        ch.queue = vec![
            SHA_A.to_string(),
            SHA_B.to_string(),
            "c".repeat(64),
            "d".repeat(64),
            "e".repeat(64),
        ];
        ch.index = 0;
        let mut picked = std::collections::HashSet::new();
        for _ in 0..40 {
            ch.next.clear();
            let seed = shuffle_seed(100, &ch);
            sync_next(&mut ch, seed);
            assert_ne!(ch.next, SHA_A);
            picked.insert(ch.next.clone());
        }
        assert!(picked.len() >= 2, "expected shuffle to pick varied tracks, got {picked:?}");
    }
}
