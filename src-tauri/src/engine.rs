//! Room rules without any networking: classic wheel, permissions, undo,
//! fairness, repeat blocking and the joint decision ("Ortak Karar") flow.

use crate::models::{
    AcceptRule, ClientMsg, Decision, DecisionSettings, HistoryEntry, Phase, RepeatMode, RoomState,
    ServerMsg, SpinEvent, SpinOutcome, Suggestion, UndoEntry, UndoInfo, UndoKind, UserInfo, Vault, Veto,
    WheelOption, WheelSlice,
};
use chrono::{Local, NaiveDate, TimeZone};
use rand::rngs::StdRng;
use rand::seq::SliceRandom;
use rand::{Rng, SeedableRng};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const SLICE_PALETTE_LEN: usize = 12;
const MAX_NAME_CHARS: usize = 20;
const MAX_BIO_CHARS: usize = 140;
const MAX_AVATAR_BYTES: usize = 120 * 1024;
const MAX_BANNER_BYTES: usize = 240 * 1024;
const MAX_SUGGESTION_CHARS: usize = 48;
const MAX_OPTION_CHARS: usize = 48;
const MAX_OPTIONS: usize = 200;
const MAX_COLOR_CHARS: usize = 32;
const DEFAULT_USER_COLOR: &str = "#D96B27";
const MAX_HISTORY: usize = 200;
const MAX_UNDO: usize = 10;
const ANONYMOUS_NAME: &str = "Gizli";
const ANONYMOUS_COLOR: &str = "#8a8178";

pub fn sanitize_text(input: &str, max_chars: usize) -> String {
    input
        .replace("\r\n", "\n")
        .trim()
        .chars()
        .take(max_chars)
        .collect()
}

pub fn sanitize_image_data_url(input: &str, max_bytes: usize) -> String {
    let trimmed = input.trim();
    if trimmed.is_empty() || trimmed.len() > max_bytes {
        return String::new();
    }
    let allowed = [
        "data:image/jpeg;base64,",
        "data:image/jpg;base64,",
        "data:image/png;base64,",
        "data:image/webp;base64,",
    ];
    let lower = trimmed.to_ascii_lowercase();
    if let Some(prefix) = allowed.iter().find(|p| lower.starts_with(**p)) {
        let rest = &trimmed[prefix.len()..];
        if rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
        {
            return trimmed.to_string();
        }
    }
    String::new()
}

pub fn sanitize_color(input: &str) -> String {
    let trimmed = input.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_COLOR_CHARS {
        return DEFAULT_USER_COLOR.to_string();
    }
    if trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'#' || b == b'-')
    {
        trimmed.to_string()
    } else {
        DEFAULT_USER_COLOR.to_string()
    }
}

pub fn sanitize_profile(name: &str, bio: &str, avatar: &str, banner: &str) -> [String; 4] {
    [
        sanitize_text(name, MAX_NAME_CHARS),
        sanitize_text(bio, MAX_BIO_CHARS),
        sanitize_image_data_url(avatar, MAX_AVATAR_BYTES),
        sanitize_image_data_url(banner, MAX_BANNER_BYTES),
    ]
}

/// Comparison key for option texts, with Turkish dotted/dotless I.
fn text_key(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace('I', "ı")
        .replace('İ', "i")
        .to_lowercase()
}

fn next_color_index(options: &[WheelOption]) -> usize {
    let last = options.last().map(|o| o.color_index).unwrap_or(usize::MAX);
    let mut idx = options.len() % SLICE_PALETTE_LEN;
    if idx == last {
        idx = (idx + 1) % SLICE_PALETTE_LEN;
    }
    idx
}

fn local_date(at_ms: u64) -> Option<NaiveDate> {
    Local
        .timestamp_millis_opt(at_ms as i64)
        .single()
        .map(|time| time.date_naive())
}

fn clock_label(at_ms: u64) -> String {
    Local
        .timestamp_millis_opt(at_ms as i64)
        .single()
        .map(|time| time.format("%H:%M").to_string())
        .unwrap_or_default()
}

/// Texts that the repeat rule keeps off the wheel. History is newest first.
fn blocked_keys(state: &RoomState, current: &HashSet<String>, now: u64) -> HashSet<String> {
    let value = state.rules.repeat_value.max(1);
    let history = &state.history;
    // In elimination mode, blocking a previous winner from being drawn would protect it.
    let repeat_key = |entry: &HistoryEntry| match &entry.outcome {
        SpinOutcome::Winner { eliminated_text, .. }
            if state.elimination_mode && state.decision.is_none() => text_key(eliminated_text),
        _ => text_key(&entry.text),
    };
    match state.rules.repeat {
        RepeatMode::Off => HashSet::new(),
        RepeatMode::LastN => history
            .iter()
            .take(value as usize)
            .map(repeat_key)
            .collect(),
        RepeatMode::Days => {
            let Some(today) = local_date(now) else {
                return HashSet::new();
            };
            history
                .iter()
                .filter(|h| h.at_ms > 0)
                .filter(|h| {
                    local_date(h.at_ms)
                        .is_some_and(|date| (today - date).num_days() < i64::from(value))
                })
                .map(repeat_key)
                .collect()
        }
        RepeatMode::Hours => history
            .iter()
            .filter(|h| h.at_ms > 0 && now.saturating_sub(h.at_ms) < u64::from(value) * 3_600_000)
            .map(repeat_key)
            .collect(),
        RepeatMode::Cycle => {
            let mut seen = HashSet::new();
            for entry in history.iter().rev() {
                let key = repeat_key(entry);
                if current.contains(&key) {
                    seen.insert(key);
                    if seen.len() == current.len() {
                        seen.clear();
                    }
                }
            }
            seen
        }
    }
}

/// Indexes that may be drawn now, and whether repeat blocking had to be ignored.
fn eligible(state: &RoomState, now: u64) -> (Vec<usize>, bool) {
    let base: Vec<usize> = (0..state.options.len())
        .filter(|&i| !state.options[i].disabled && !state.options[i].vetoed)
        .collect();
    let current = base
        .iter()
        .map(|&i| text_key(&state.options[i].text))
        .collect();
    let blocked = blocked_keys(state, &current, now);
    let open: Vec<usize> = base
        .iter()
        .copied()
        .filter(|&i| !blocked.contains(&text_key(&state.options[i].text)))
        .collect();
    if open.is_empty() && !base.is_empty() {
        (base, true)
    } else {
        (open, false)
    }
}

#[derive(Default)]
pub struct Outcome {
    pub persist: bool,
    /// Timer token and delay for a countdown that just started.
    pub countdown: Option<(u64, u64)>,
    /// A spin that just started.
    pub spin: Option<SpinEvent>,
}

pub struct Room {
    pub state: RoomState,
    pub vault: Vault,
    timer: u64,
    countdown_until: u64,
    /// The session ended; late timers must do nothing.
    pub closed: bool,
}

impl Room {
    /// Wraps a new, restored or migrated room. Timers do not survive, so a
    /// pending countdown or spin goes back to the veto step.
    pub fn new(state: RoomState, vault: Vault, now: u64) -> Self {
        let mut room = Room {
            state,
            vault,
            timer: 0,
            countdown_until: 0,
            closed: false,
        };
        room.state.dedupe_offline_users();
        room.state.is_spinning = false;
        if room.enabled_count() < 2 {
            room.state.ready_mode = false;
        }
        if let Some(decision) = room.state.decision.as_mut() {
            decision.ready.clear();
            if matches!(decision.phase, Phase::Countdown | Phase::Spinning) {
                decision.phase = Phase::Veto;
            }
            if decision.phase == Phase::Veto {
                room.mark_vetoes();
            }
        }
        room.refresh(now);
        room
    }

    /// A known member id can only be reused with the same rejoin key.
    pub fn authorize(&self, user_id: &str, key: &str) -> bool {
        self.vault
            .keys
            .get(user_id)
            .map_or(true, |known| known == key)
    }

    pub fn private_view(&self, user_id: &str) -> ServerMsg {
        ServerMsg::Private {
            room_id: self.state.room_id.clone(),
            suggestions: self
                .vault
                .suggestions
                .iter()
                .filter(|s| s.user_id == user_id)
                .cloned()
                .collect(),
            vetoes: self
                .vault
                .vetoes
                .iter()
                .filter(|v| v.user_id == user_id)
                .map(|v| v.option_id.clone())
                .collect(),
            vote: self.vault.votes.get(user_id).copied(),
        }
    }

    fn enabled_count(&self) -> usize {
        self.state.options.iter().filter(|o| !o.disabled).count()
    }

    fn is_host(&self, actor: &str) -> bool {
        self.state.host_id == actor
    }

    fn require(&self, actor: &str, allowed: bool) -> Result<(), String> {
        if allowed || self.is_host(actor) {
            Ok(())
        } else {
            Err("Bu işlem için oda kurucusunun izni yok.".into())
        }
    }

    fn may_touch(&self, actor: &str, option_id: &str) -> Result<(), String> {
        let permissions = self.state.permissions;
        let own = self
            .state
            .options
            .iter()
            .any(|o| o.id == option_id && o.author_id == actor);
        self.require(actor, permissions.manage || (own && permissions.add))
    }

    fn check_editable(&self) -> Result<(), String> {
        if self.state.decision.is_some() {
            Err("Ortak Karar sürerken çark seçenekleri değiştirilemez.".into())
        } else if self.state.is_spinning || self.state.ready_mode {
            Err("Hazır modda veya çevirme sırasında seçenekler kilitlidir.".into())
        } else {
            Ok(())
        }
    }

    fn author_of(&self, actor: &str) -> (String, String) {
        self.state
            .users
            .iter()
            .find(|u| u.id == actor)
            .map(|u| (u.name.clone(), u.color.clone()))
            .unwrap_or_else(|| ("Oyuncu".to_string(), "#D96B27".to_string()))
    }

    fn push_option(&mut self, actor: &str, text: String) -> String {
        let (author_name, author_color) = self.author_of(actor);
        let id = Uuid::new_v4().to_string();
        let color_index = next_color_index(&self.state.options);
        self.state.options.push(WheelOption {
            id: id.clone(),
            text,
            author_id: actor.to_string(),
            author_name,
            author_color,
            color_index,
            ..Default::default()
        });
        id
    }

    fn remember(&mut self, entry: UndoEntry) {
        self.vault.undo.push(entry);
        if self.vault.undo.len() > MAX_UNDO {
            self.vault.undo.remove(0);
        }
    }

    fn undo(&mut self, actor: &str) -> Result<(), String> {
        let Some(last) = self.vault.undo.last() else {
            return Ok(());
        };
        let history = last.kind == UndoKind::ClearHistory;
        let allowed = last.actor_id == actor
            || if history {
                self.state.permissions.settings
            } else {
                self.state.permissions.manage
            };
        self.require(actor, allowed)?;
        if !history {
            self.check_editable()?;
        }
        let entry = self.vault.undo.pop().expect("checked above");
        if history {
            self.state.history.extend(entry.history);
            self.state.history.truncate(MAX_HISTORY);
        } else {
            let remaining = self
                .state
                .options
                .iter()
                .filter(|o| !entry.added.contains(&o.id))
                .count();
            let to_restore = entry
                .options
                .iter()
                .filter(|(_, option)| {
                    !self
                        .state
                        .options
                        .iter()
                        .any(|o| !entry.added.contains(&o.id) && o.id == option.id)
                })
                .count();
            if remaining + to_restore > MAX_OPTIONS {
                return Err(format!(
                    "Geri alma {MAX_OPTIONS} seçenek sınırını aşacağı için yapılamadı."
                ));
            }
            self.state.options.retain(|o| !entry.added.contains(&o.id));
            for (index, option) in entry.options {
                if !self.state.options.iter().any(|o| o.id == option.id) {
                    let index = index.min(self.state.options.len());
                    self.state.options.insert(index, option);
                }
            }
        }
        Ok(())
    }

    fn anonymous(&self) -> bool {
        self.state
            .decision
            .as_ref()
            .is_some_and(|d| d.settings.anonymous)
    }

    /// Relative chance of each drawable option.
    fn draw_weights(&self, indexes: &[usize]) -> Vec<f64> {
        if !self.state.rules.equal_chance {
            return vec![1.0; indexes.len()];
        }
        let owners: Vec<&str> = indexes
            .iter()
            .map(|&i| {
                let option = &self.state.options[i];
                let owner = self
                    .vault
                    .authors
                    .get(&option.id)
                    .unwrap_or(&option.author_id);
                if owner.is_empty() {
                    option.id.as_str()
                } else {
                    owner.as_str()
                }
            })
            .collect();
        let mut counts: HashMap<&str, usize> = HashMap::new();
        for owner in &owners {
            *counts.entry(owner).or_default() += 1;
        }
        owners.iter().map(|o| 1.0 / counts[o] as f64).collect()
    }

    /// Visible slices. Weighted sizes would group anonymous authors, so hide them.
    fn slices(&self, indexes: &[usize]) -> Vec<WheelSlice> {
        let weights = if self.anonymous() {
            vec![1.0; indexes.len()]
        } else {
            self.draw_weights(indexes)
        };
        indexes
            .iter()
            .zip(weights)
            .map(|(&i, weight)| WheelSlice {
                id: self.state.options[i].id.clone(),
                weight,
            })
            .collect()
    }

    fn start_spin(&mut self, spinner_name: String, now: u64) -> Result<SpinEvent, String> {
        let (indexes, relaxed) = eligible(&self.state, now);
        if indexes.is_empty() {
            return Err("Çarkta çevrilebilecek seçenek yok.".into());
        }
        let weights = self.draw_weights(&indexes);
        let mut rng = StdRng::from_entropy();
        let mut roll = rng.gen_range(0.0..weights.iter().sum::<f64>());
        let mut target_index = indexes.len() - 1;
        for (i, weight) in weights.iter().enumerate() {
            if roll < *weight {
                target_index = i;
                break;
            }
            roll -= weight;
        }
        let target = self.state.options[indexes[target_index]].clone();
        let slices = self.slices(&indexes);
        self.state.wheel = slices.clone();
        self.state.repeat_relaxed = relaxed;
        self.state.is_spinning = true;
        Ok(SpinEvent {
            spin_id: Uuid::new_v4().to_string(),
            target_index,
            target_option_id: target.id,
            target_text: target.text,
            author_name: target.author_name,
            author_color: target.author_color,
            spinner_name,
            extra_turns: rng.gen_range(6..=8),
            duration_ms: 4800,
            stop_offset: rng.gen_range(0.16..0.84),
            total_options: slices.len(),
            slices,
        })
    }

    fn eliminate(&mut self, target_id: &str, entry: &mut HistoryEntry) -> Option<String> {
        let index = self.state.options.iter().position(|o| o.id == target_id)?;
        let removed = self.state.options.remove(index);
        entry.outcome = SpinOutcome::Eliminated;

        // Repeat rules can hide slices temporarily. Only disabled options sit out the final.
        if self.enabled_count() < 2 {
            self.state.ready_mode = false;
            if let Some(winner) = self.state.options.iter().find(|o| !o.disabled) {
                entry.outcome = SpinOutcome::Winner {
                    option_id: winner.id.clone(),
                    eliminated_text: removed.text,
                };
                entry.text = winner.text.clone();
                entry.author_name = winner.author_name.clone();
                entry.author_color = winner.author_color.clone();
            }
        }
        Some(removed.id)
    }

    pub fn finish_spin(&mut self, spin: &SpinEvent, now: u64) -> (HistoryEntry, Option<String>) {
        let mut entry = HistoryEntry {
            id: Uuid::new_v4().to_string(),
            text: spin.target_text.clone(),
            outcome: SpinOutcome::Draw,
            author_name: spin.author_name.clone(),
            author_color: spin.author_color.clone(),
            spinner_name: spin.spinner_name.clone(),
            timestamp: clock_label(now),
            at_ms: now,
        };
        self.state.is_spinning = false;
        let mut eliminated = None;
        if let Some(decision) = self.state.decision.as_mut() {
            decision.result = Some(entry.clone());
            decision.result_option_id = spin.target_option_id.clone();
            if decision.settings.vote {
                decision.phase = Phase::Vote;
                self.vault.votes.clear();
            } else {
                self.commit_result();
            }
        } else {
            if self.state.elimination_mode {
                eliminated = self.eliminate(&spin.target_option_id, &mut entry);
            }
            self.record(entry.clone());
        }
        self.refresh(now);
        (entry, eliminated)
    }

    fn record(&mut self, entry: HistoryEntry) {
        self.state.history.insert(0, entry);
        self.state.history.truncate(MAX_HISTORY);
    }

    fn commit_result(&mut self) {
        let Some(decision) = self.state.decision.as_mut() else {
            return;
        };
        decision.phase = Phase::Done;
        let result = decision.result.clone();
        self.vault.votes.clear();
        if let Some(entry) = result {
            self.record(entry);
        }
    }

    /// Recomputes the fields derived from secrets, rules and time.
    pub fn refresh(&mut self, now: u64) {
        let frozen = self.state.is_spinning
            || self
                .state
                .decision
                .as_ref()
                .is_some_and(|d| matches!(d.phase, Phase::Vote | Phase::Done));
        if !frozen {
            let (indexes, relaxed) = eligible(&self.state, now);
            self.state.wheel = self.slices(&indexes);
            self.state.repeat_relaxed = relaxed;
        }
        self.state.undo = self.vault.undo.last().map(|entry| UndoInfo {
            kind: entry.kind,
            actor_id: entry.actor_id.clone(),
            count: match entry.kind {
                UndoKind::ClearHistory => entry.history.len(),
                _ => entry.options.len(),
            },
        });
        let voted = self
            .state
            .users
            .iter()
            .filter(|u| self.vault.votes.contains_key(&u.id))
            .map(|u| u.id.clone())
            .collect();
        if let Some(decision) = self.state.decision.as_mut() {
            decision.voted = voted;
            decision.suggestion_count = self.vault.suggestions.len();
            decision.countdown_ms = if decision.phase == Phase::Countdown {
                self.countdown_until.saturating_sub(now)
            } else {
                0
            };
        }
    }

    /// Recomputes veto flags during the veto step. Secret vetoes stay hidden.
    fn mark_vetoes(&mut self) {
        let secret = self
            .state
            .decision
            .as_ref()
            .is_some_and(|d| d.settings.veto_secret);
        let by_key = self.veto_keys();
        let names: HashMap<&str, &str> = self
            .state
            .users
            .iter()
            .chain(&self.state.offline_users)
            .map(|u| (u.id.as_str(), u.name.as_str()))
            .collect();
        for option in &mut self.state.options {
            let voters = by_key.get(&text_key(&option.text)).filter(|_| !secret);
            option.vetoed = voters.is_some();
            option.vetoed_by = voters
                .into_iter()
                .flatten()
                .filter_map(|id| names.get(id.as_str()).map(|n| n.to_string()))
                .collect();
        }
    }

    /// Veto voters grouped by option text, so duplicates fall together.
    fn veto_keys(&self) -> HashMap<String, Vec<String>> {
        let mut keys: HashMap<String, Vec<String>> = HashMap::new();
        for veto in &self.vault.vetoes {
            if let Some(option) = self.state.options.iter().find(|o| o.id == veto.option_id) {
                let voters = keys.entry(text_key(&option.text)).or_default();
                if !voters.contains(&veto.user_id) {
                    voters.push(veto.user_id.clone());
                }
            }
        }
        keys
    }

    fn set_ready(&mut self, actor: &str, ready: bool) {
        if let Some(decision) = self.state.decision.as_mut() {
            decision.ready.retain(|id| id != actor);
            if ready {
                decision.ready.push(actor.to_string());
            }
        }
    }

    fn reveal(&mut self) {
        let Some(decision) = self.state.decision.as_mut() else {
            return;
        };
        decision.phase = Phase::Veto;
        decision.ready.clear();
        decision.notice.clear();
        let anonymous = decision.settings.anonymous;
        let mut suggestions = self.vault.suggestions.clone();
        suggestions.shuffle(&mut StdRng::from_entropy());
        self.state.options.clear();
        for suggestion in suggestions {
            if self.state.options.len() >= MAX_OPTIONS {
                break;
            }
            let id = self.push_option(&suggestion.user_id, suggestion.text);
            self.vault.authors.insert(id, suggestion.user_id);
            if anonymous {
                let option = self.state.options.last_mut().expect("just pushed");
                option.author_id.clear();
                option.author_name = ANONYMOUS_NAME.to_string();
                option.author_color = ANONYMOUS_COLOR.to_string();
            }
        }
    }

    fn start_countdown(&mut self, now: u64, out: &mut Outcome) {
        let Some(phase) = self.state.decision.as_ref().map(|d| d.phase) else {
            return;
        };
        let mut void = false;
        if phase == Phase::Veto {
            let keys = self.veto_keys();
            void = !self.state.options.is_empty()
                && self
                    .state
                    .options
                    .iter()
                    .all(|o| keys.contains_key(&text_key(&o.text)));
            for option in &mut self.state.options {
                option.vetoed = !void && keys.contains_key(&text_key(&option.text));
                if void {
                    option.vetoed_by.clear();
                }
            }
        }
        let decision = self.state.decision.as_mut().expect("checked above");
        if void {
            decision.notice = "Tüm seçenekler veto edildi; vetolar geçersiz sayıldı.".into();
        }
        decision.phase = Phase::Countdown;
        decision.ready.clear();
        let delay = u64::from(decision.settings.countdown_secs) * 1000;
        self.timer += 1;
        self.countdown_until = now + delay;
        out.countdown = Some((self.timer, delay));
    }

    /// Moves on once every connected member is ready. Offline members do not count.
    fn advance(&mut self, now: u64, out: &mut Outcome) {
        let Some(decision) = self.state.decision.as_ref() else {
            return;
        };
        let everyone = !self.state.users.is_empty()
            && self
                .state
                .users
                .iter()
                .all(|u| decision.ready.contains(&u.id));
        match decision.phase {
            Phase::Suggest if everyone => {
                if self.vault.suggestions.len() >= 2 {
                    self.reveal();
                } else if let Some(decision) = self.state.decision.as_mut() {
                    decision.notice = "Açılış için en az 2 öneri gerekli.".into();
                }
            }
            Phase::Veto if everyone => self.start_countdown(now, out),
            Phase::Vote => self.resolve_vote(false, now, out),
            _ => {}
        }
    }

    fn resolve_vote(&mut self, force: bool, now: u64, out: &mut Outcome) {
        let Some(decision) = self.state.decision.as_ref() else {
            return;
        };
        let members = self.state.users.len();
        let count = |choice: bool| {
            self.state
                .users
                .iter()
                .filter(|u| self.vault.votes.get(&u.id) == Some(&choice))
                .count()
        };
        let (yes, no) = (count(true), count(false));
        let need = match decision.settings.accept {
            AcceptRule::Majority => members / 2 + 1,
            AcceptRule::TwoThirds => (members * 2).div_ceil(3),
            AcceptRule::Unanimous => members,
        };
        let accepted = if force {
            yes >= no
        } else if yes >= need {
            true
        } else if members - no < need {
            false
        } else {
            return;
        };
        if accepted {
            self.commit_result();
            return;
        }
        let rejected = decision.result_option_id.clone();
        let can_retry = decision.respins_used < decision.settings.max_respins;
        let rejected_key = self
            .state
            .options
            .iter()
            .find(|o| o.id == rejected)
            .map(|o| text_key(&o.text));
        let others = self
            .state
            .options
            .iter()
            .any(|o| !o.disabled && !o.vetoed && Some(text_key(&o.text)) != rejected_key);
        if can_retry && others {
            for option in &mut self.state.options {
                if Some(text_key(&option.text)) == rejected_key {
                    option.vetoed = true;
                }
            }
            self.vault.votes.clear();
            let decision = self.state.decision.as_mut().expect("checked above");
            decision.respins_used += 1;
            decision.result = None;
            decision.notice = "Sonuç reddedildi; çark tekrar dönüyor.".into();
            self.start_countdown(now, out);
        } else {
            if let Some(decision) = self.state.decision.as_mut() {
                decision.notice = "Tekrar hakkı kalmadı; sonuç kabul edildi.".into();
            }
            self.commit_result();
        }
    }

    fn clear_round(&mut self) {
        self.vault.suggestions.clear();
        self.vault.vetoes.clear();
        self.vault.votes.clear();
        self.vault.authors.clear();
        self.timer += 1;
    }

    fn phase(&self) -> Option<Phase> {
        self.state.decision.as_ref().map(|d| d.phase)
    }

    pub fn countdown_elapsed(&mut self, token: u64, now: u64) -> Option<Outcome> {
        if self.closed || token != self.timer || self.phase() != Some(Phase::Countdown) {
            return None;
        }
        let spin = self.start_spin("Ortak Karar".to_string(), now).ok()?;
        self.state.decision.as_mut()?.phase = Phase::Spinning;
        self.refresh(now);
        Some(Outcome {
            persist: false,
            countdown: None,
            spin: Some(spin),
        })
    }

    pub fn disconnect(&mut self, id: &str, explicit: bool, now: u64) -> Outcome {
        let mut out = Outcome {
            persist: explicit || self.state.decision.is_some(),
            ..Default::default()
        };
        self.state.music.disconnect(id, now);
        self.state.disconnect(id, explicit);
        self.set_ready(id, false);
        if explicit {
            self.vault.suggestions.retain(|s| s.user_id != id);
            self.vault.vetoes.retain(|v| v.user_id != id);
            self.vault.votes.remove(id);
            if self.phase() == Some(Phase::Veto) {
                self.mark_vetoes();
            }
        }
        self.advance(now, &mut out);
        self.refresh(now);
        out
    }

    /// Applies one member action. On error nothing has changed.
    pub fn apply(
        &mut self,
        actor: &str,
        peer_ip: Option<&str>,
        msg: ClientMsg,
        now: u64,
    ) -> Result<Outcome, String> {
        let mut out = Outcome {
            persist: !matches!(&msg, ClientMsg::SetStatus { .. } | ClientMsg::Spin),
            ..Default::default()
        };
        let permissions = self.state.permissions;
        match msg {
            ClientMsg::Music { action } => {
                let users = self.state.users.iter().map(|u| u.id.clone()).collect::<Vec<_>>();
                let mut music = self.state.music.clone();
                music.apply(actor, &self.state.host_id, &users, action, now)?;
                self.state.music = music;
                return Ok(out);
            }
            ClientMsg::DirectMessage { .. } => {}
            ClientMsg::Join {
                user_id,
                name,
                color,
                bio,
                avatar,
                banner,
                status,
                key,
            } => {
                let [name, bio, avatar, banner] = sanitize_profile(&name, &bio, &avatar, &banner);
                let color = sanitize_color(&color);
                let name = if name.is_empty() {
                    "Misafir".to_string()
                } else {
                    name
                };
                let peer_ip = peer_ip.unwrap_or_default().trim().to_string();
                if !key.is_empty() {
                    self.vault.keys.insert(user_id.clone(), key);
                }
                if let Some(u) = self.state.users.iter_mut().find(|u| u.id == user_id) {
                    u.name = name;
                    u.color = color;
                    u.bio = bio;
                    u.avatar = avatar;
                    u.banner = banner;
                    u.status = status;
                    if !peer_ip.is_empty() {
                        u.peer_ip = peer_ip;
                    }
                    self.state.dedupe_offline_users();
                } else {
                    self.state.join(UserInfo {
                        id: user_id,
                        name,
                        color,
                        is_host: false,
                        bio,
                        avatar,
                        banner,
                        status,
                        peer_ip,
                    });
                }
            }
            ClientMsg::SetStatus { status } => {
                if let Some(user) = self.state.users.iter_mut().find(|u| u.id == actor) {
                    user.status = status;
                }
            }
            ClientMsg::UpdateProfile {
                name,
                color,
                bio,
                avatar,
                banner,
            } => {
                let [name, bio, avatar, banner] = sanitize_profile(&name, &bio, &avatar, &banner);
                let color = sanitize_color(&color);
                if !name.is_empty() {
                    if let Some(u) = self.state.users.iter_mut().find(|u| u.id == actor) {
                        u.name = name.clone();
                        u.color = color.clone();
                        u.bio = bio;
                        u.avatar = avatar;
                        u.banner = banner;
                    }
                    let classic = self
                        .state
                        .decision
                        .iter_mut()
                        .flat_map(|d| d.classic_options.iter_mut());
                    for option in self.state.options.iter_mut().chain(classic) {
                        if option.author_id == actor {
                            option.author_name = name.clone();
                            option.author_color = color.clone();
                        }
                    }
                }
            }
            ClientMsg::AddOption { text } => {
                self.require(actor, permissions.add)?;
                self.check_editable()?;
                if self.state.options.len() >= MAX_OPTIONS {
                    return Err(format!("En fazla {MAX_OPTIONS} seçenek eklenebilir."));
                }
                let text = sanitize_text(&text, MAX_OPTION_CHARS);
                if !text.is_empty() {
                    self.push_option(actor, text);
                }
            }
            ClientMsg::EditOption { id, text } => {
                self.may_touch(actor, &id)?;
                self.check_editable()?;
                let text = sanitize_text(&text, MAX_OPTION_CHARS);
                if !text.is_empty() {
                    if let Some(option) = self.state.options.iter_mut().find(|o| o.id == id) {
                        option.text = text;
                    }
                }
            }
            ClientMsg::ToggleOption { id, disabled } => {
                self.may_touch(actor, &id)?;
                self.check_editable()?;
                if let Some(option) = self.state.options.iter_mut().find(|o| o.id == id) {
                    option.disabled = disabled;
                }
            }
            ClientMsg::DeleteOption { id } => {
                self.may_touch(actor, &id)?;
                self.check_editable()?;
                if let Some(index) = self.state.options.iter().position(|o| o.id == id) {
                    let option = self.state.options.remove(index);
                    self.remember(UndoEntry {
                        kind: UndoKind::Delete,
                        actor_id: actor.to_string(),
                        options: vec![(index, option)],
                        added: Vec::new(),
                        history: Vec::new(),
                    });
                }
            }
            ClientMsg::ClearOptions => {
                self.require(actor, permissions.manage)?;
                self.check_editable()?;
                if !self.state.options.is_empty() {
                    let options = self.state.options.drain(..).enumerate().collect();
                    self.remember(UndoEntry {
                        kind: UndoKind::Clear,
                        actor_id: actor.to_string(),
                        options,
                        added: Vec::new(),
                        history: Vec::new(),
                    });
                }
            }
            ClientMsg::LoadOptions { items, replace } => {
                self.require(
                    actor,
                    if replace {
                        permissions.manage
                    } else {
                        permissions.add
                    },
                )?;
                self.check_editable()?;
                let old: Vec<(usize, WheelOption)> = if replace {
                    self.state.options.drain(..).enumerate().collect()
                } else {
                    Vec::new()
                };
                let mut added = Vec::new();
                for item in items {
                    if self.state.options.len() >= MAX_OPTIONS {
                        break;
                    }
                    let item = sanitize_text(&item, MAX_OPTION_CHARS);
                    if !item.is_empty() {
                        added.push(self.push_option(actor, item));
                    }
                }
                if !old.is_empty() {
                    self.remember(UndoEntry {
                        kind: UndoKind::Replace,
                        actor_id: actor.to_string(),
                        options: old,
                        added,
                        history: Vec::new(),
                    });
                }
            }
            ClientMsg::Undo => self.undo(actor)?,
            ClientMsg::SetEliminationMode { enabled } => {
                self.require(actor, permissions.settings)?;
                self.state.elimination_mode = enabled;
            }
            ClientMsg::SetReadyMode { enabled } => {
                self.require(actor, permissions.spin)?;
                if self.state.decision.is_some() {
                    return Err("Önce Ortak Karar'ı bitirin.".into());
                }
                if !self.state.is_spinning {
                    if enabled && self.enabled_count() < 2 {
                        return Err("Hazır moda geçmek için en az 2 açık seçenek gerekli.".into());
                    }
                    self.state.ready_mode = enabled;
                }
            }
            ClientMsg::ClearHistory => {
                self.require(actor, permissions.settings)?;
                if !self.state.history.is_empty() {
                    let history = std::mem::take(&mut self.state.history);
                    self.remember(UndoEntry {
                        kind: UndoKind::ClearHistory,
                        actor_id: actor.to_string(),
                        options: Vec::new(),
                        added: Vec::new(),
                        history,
                    });
                }
            }
            ClientMsg::Spin => {
                self.require(actor, permissions.spin)?;
                if self.state.decision.is_some() {
                    return Err("Ortak Karar çarkı kendisi çevirir.".into());
                }
                if !self.state.is_spinning {
                    if !self.state.ready_mode {
                        return Err("Çarkı çevirmek için önce hazır moda geçin.".into());
                    }
                    if self.enabled_count() < 2 {
                        return Err("Çarkı çevirmek için en az 2 açık seçenek gerekli.".into());
                    }
                    let spinner = self.author_of(actor).0;
                    out.spin = Some(self.start_spin(spinner, now)?);
                }
            }
            ClientMsg::SetPermissions { permissions } => {
                self.require(actor, false)?;
                self.state.permissions = permissions;
            }
            ClientMsg::SetDrawRules { mut rules } => {
                self.require(actor, permissions.settings)?;
                if self.state.is_spinning {
                    return Err("Çark dönerken kurallar değiştirilemez.".into());
                }
                rules.repeat_value = rules.repeat_value.clamp(1, 365);
                self.state.rules = rules;
            }
            ClientMsg::DecisionStart { settings } => {
                self.require(actor, permissions.spin)?;
                if self.state.decision.is_none() {
                    if self.state.is_spinning {
                        return Err("Çark dönerken Ortak Karar başlatılamaz.".into());
                    }
                    let settings = DecisionSettings {
                        suggestion_limit: settings.suggestion_limit.clamp(1, 10),
                        veto_limit: settings.veto_limit.min(3),
                        countdown_secs: settings.countdown_secs.clamp(3, 10),
                        max_respins: settings.max_respins.min(3),
                        ..settings
                    };
                    self.clear_round();
                    self.vault.undo.retain(|u| u.kind == UndoKind::ClearHistory);
                    self.state.ready_mode = false;
                    self.state.decision = Some(Decision {
                        round: 1,
                        settings,
                        classic_options: std::mem::take(&mut self.state.options),
                        ..Default::default()
                    });
                }
            }
            ClientMsg::DecisionStop => {
                self.require(actor, permissions.spin)?;
                if self.state.is_spinning {
                    return Err("Çark dönerken Ortak Karar bitirilemez.".into());
                }
                if let Some(decision) = self.state.decision.take() {
                    self.state.options = decision.classic_options;
                    self.clear_round();
                }
            }
            ClientMsg::DecisionSuggest { text } => {
                let Some(decision) = self.state.decision.as_ref() else {
                    return Err("Ortak Karar açık değil.".into());
                };
                if decision.phase != Phase::Suggest {
                    return Err("Öneri süresi bitti.".into());
                }
                let limit = usize::from(decision.settings.suggestion_limit);
                let text = sanitize_text(&text, MAX_SUGGESTION_CHARS);
                if !text.is_empty() {
                    let own = self.vault.suggestions.iter().filter(|s| s.user_id == actor);
                    if own.clone().count() >= limit {
                        return Err(format!("En fazla {limit} öneri ekleyebilirsin."));
                    }
                    // Only the member's own list is checked, so nothing leaks.
                    if own.into_iter().any(|s| text_key(&s.text) == text_key(&text)) {
                        return Err("Bunu zaten önerdin.".into());
                    }
                    self.vault.suggestions.push(Suggestion {
                        id: Uuid::new_v4().to_string(),
                        user_id: actor.to_string(),
                        text,
                    });
                    self.set_ready(actor, false);
                }
            }
            ClientMsg::DecisionRemove { id } => {
                if self.phase() == Some(Phase::Suggest) {
                    self.vault
                        .suggestions
                        .retain(|s| s.id != id || s.user_id != actor);
                    self.set_ready(actor, false);
                }
            }
            ClientMsg::DecisionReady { ready } => {
                if matches!(self.phase(), Some(Phase::Suggest | Phase::Veto)) {
                    self.set_ready(actor, ready);
                    self.advance(now, &mut out);
                }
            }
            ClientMsg::DecisionVeto { option_id, veto } => {
                let Some(decision) = self.state.decision.as_ref() else {
                    return Err("Ortak Karar açık değil.".into());
                };
                if decision.phase != Phase::Veto {
                    return Err("Veto süresi bitti.".into());
                }
                let limit = usize::from(decision.settings.veto_limit);
                if self.state.options.iter().any(|o| o.id == option_id) {
                    let own = |v: &Veto| v.user_id == actor && v.option_id == option_id;
                    let exists = self.vault.vetoes.iter().any(own);
                    if veto && !exists {
                        let used = self.vault.vetoes.iter().filter(|v| v.user_id == actor);
                        if used.count() >= limit {
                            return Err("Veto hakkın kalmadı.".into());
                        }
                        self.vault.vetoes.push(Veto {
                            user_id: actor.to_string(),
                            option_id: option_id.clone(),
                        });
                    } else if !veto {
                        self.vault.vetoes.retain(|v| !own(v));
                    }
                    self.set_ready(actor, false);
                    self.mark_vetoes();
                }
            }
            ClientMsg::DecisionAdvance => {
                self.require(actor, permissions.spin)?;
                match self.phase() {
                    Some(Phase::Suggest) => {
                        if self.vault.suggestions.len() < 2 {
                            return Err("Açılış için en az 2 öneri gerekli.".into());
                        }
                        self.reveal();
                    }
                    Some(Phase::Veto) => self.start_countdown(now, &mut out),
                    Some(Phase::Vote) => self.resolve_vote(true, now, &mut out),
                    _ => {}
                }
            }
            ClientMsg::DecisionVote { accept } => {
                if self.phase() == Some(Phase::Vote) {
                    self.vault.votes.insert(actor.to_string(), accept);
                    self.resolve_vote(false, now, &mut out);
                }
            }
            ClientMsg::DecisionNewRound => {
                self.require(actor, permissions.spin)?;
                if self.phase() == Some(Phase::Done) {
                    self.clear_round();
                    self.state.options.clear();
                    let decision = self.state.decision.as_mut().expect("phase checked");
                    decision.phase = Phase::Suggest;
                    decision.round += 1;
                    decision.ready.clear();
                    decision.respins_used = 0;
                    decision.result = None;
                    decision.result_option_id.clear();
                    decision.notice.clear();
                }
            }
        }
        self.refresh(now);
        Ok(out)
    }
}

#[cfg(test)]
#[path = "engine_tests.rs"]
mod tests;
