use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Presence {
    #[default]
    Online,
    Idle,
    Dnd,
    Offline,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct UserInfo {
    pub id: String,
    pub name: String,
    pub color: String,
    pub is_host: bool,
    #[serde(default)]
    pub bio: String,
    #[serde(default)]
    pub avatar: String,
    #[serde(default)]
    pub banner: String,
    #[serde(default)]
    pub status: Presence,
    #[serde(default)]
    pub peer_ip: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct WheelOption {
    pub id: String,
    pub text: String,
    pub author_id: String,
    pub author_name: String,
    pub author_color: String,
    pub color_index: usize,
    /// Temporarily kept off the wheel without deleting it.
    #[serde(default)]
    pub disabled: bool,
    /// Removed from the current joint decision round (veto or rejected result).
    #[serde(default)]
    pub vetoed: bool,
    /// Names of open vetoes. Always empty for secret vetoes.
    #[serde(default)]
    pub vetoed_by: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SpinOutcome {
    #[default]
    Draw,
    Eliminated,
    Winner { option_id: String, eliminated_text: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct HistoryEntry {
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub outcome: SpinOutcome,
    pub author_name: String,
    pub author_color: String,
    pub spinner_name: String,
    pub timestamp: String,
    #[serde(default)]
    pub at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpinEvent {
    pub spin_id: String,
    pub target_index: usize,
    pub target_option_id: String,
    pub target_text: String,
    pub author_name: String,
    pub author_color: String,
    pub spinner_name: String,
    pub extra_turns: u32,
    pub duration_ms: u64,
    pub stop_offset: f64,
    pub total_options: usize,
    /// Wheel layout `target_index` refers to.
    #[serde(default)]
    pub slices: Vec<WheelSlice>,
}

/// One visible slice. `weight` is its relative size.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WheelSlice {
    pub id: String,
    pub weight: f64,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum RepeatMode {
    #[default]
    Off,
    LastN,
    Days,
    Cycle,
    Hours,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct DrawRules {
    pub equal_chance: bool,
    pub repeat: RepeatMode,
    pub repeat_value: u32,
}

/// What non-host members may do. The defaults match the classic room.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Permissions {
    pub add: bool,
    pub manage: bool,
    pub spin: bool,
    pub settings: bool,
}

impl Default for Permissions {
    fn default() -> Self {
        Self {
            add: true,
            manage: true,
            spin: true,
            settings: true,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum AcceptRule {
    #[default]
    Majority,
    TwoThirds,
    Unanimous,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct DecisionSettings {
    pub suggestion_limit: u8,
    pub anonymous: bool,
    pub veto_limit: u8,
    pub veto_secret: bool,
    pub countdown_secs: u8,
    pub vote: bool,
    pub accept: AcceptRule,
    pub max_respins: u8,
}

impl Default for DecisionSettings {
    fn default() -> Self {
        Self {
            suggestion_limit: 3,
            anonymous: true,
            veto_limit: 1,
            veto_secret: true,
            countdown_secs: 5,
            vote: true,
            accept: AcceptRule::Majority,
            max_respins: 1,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    #[default]
    Suggest,
    Veto,
    Countdown,
    Spinning,
    Vote,
    Done,
}

/// Joint decision state that every member may see. Secrets live in `Vault`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Decision {
    pub phase: Phase,
    pub round: u32,
    pub settings: DecisionSettings,
    pub ready: Vec<String>,
    pub voted: Vec<String>,
    pub suggestion_count: usize,
    pub countdown_ms: u64,
    pub respins_used: u8,
    pub result: Option<HistoryEntry>,
    pub result_option_id: String,
    pub notice: String,
    /// Classic wheel options, restored when the flow ends.
    pub classic_options: Vec<WheelOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Suggestion {
    pub id: String,
    pub user_id: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Veto {
    pub user_id: String,
    pub option_id: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum UndoKind {
    Delete,
    Clear,
    Replace,
    ClearHistory,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct UndoEntry {
    pub kind: UndoKind,
    pub actor_id: String,
    #[serde(default)]
    pub options: Vec<(usize, WheelOption)>,
    #[serde(default)]
    pub added: Vec<String>,
    #[serde(default)]
    pub history: Vec<HistoryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct UndoInfo {
    pub kind: UndoKind,
    pub actor_id: String,
    pub count: usize,
}

/// Server-only data. Never put it in `RoomState` or a broadcast.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Vault {
    pub suggestions: Vec<Suggestion>,
    pub vetoes: Vec<Veto>,
    pub votes: HashMap<String, bool>,
    /// Rejoin secrets, so a member id cannot be borrowed to read their data.
    pub keys: HashMap<String, String>,
    /// Real owners of anonymous options.
    pub authors: HashMap<String, String>,
    pub undo: Vec<UndoEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomState {
    #[serde(default)]
    pub music: crate::music::Music,
    #[serde(default)]
    pub room_id: String,
    pub room_name: String,
    pub host_id: String,
    pub port: u16,
    pub elimination_mode: bool,
    #[serde(default)]
    pub ready_mode: bool,
    pub is_spinning: bool,
    pub users: Vec<UserInfo>,
    #[serde(default)]
    pub offline_users: Vec<UserInfo>,
    pub options: Vec<WheelOption>,
    pub history: Vec<HistoryEntry>,
    #[serde(default)]
    pub permissions: Permissions,
    #[serde(default)]
    pub rules: DrawRules,
    /// Eligible slices, computed by the host.
    #[serde(default)]
    pub wheel: Vec<WheelSlice>,
    /// Repeat blocking left nothing, so it was ignored.
    #[serde(default)]
    pub repeat_relaxed: bool,
    #[serde(default)]
    pub undo: Option<UndoInfo>,
    #[serde(default)]
    pub decision: Option<Decision>,
}

impl UserInfo {
    fn into_offline(mut self) -> Self {
        self.status = Presence::Offline;
        self.is_host = false;
        self.peer_ip.clear();
        self.banner.clear();
        self
    }
}

fn same_member_name(a: &str, b: &str) -> bool {
    let a = a.trim();
    let b = b.trim();
    !a.is_empty() && a.to_lowercase() == b.to_lowercase()
}

impl RoomState {
    pub fn dedupe_offline_users(&mut self) {
        let mut kept: Vec<UserInfo> = Vec::new();
        for entry in std::mem::take(&mut self.offline_users) {
            let matches_online = self
                .users
                .iter()
                .any(|u| u.id == entry.id || same_member_name(&u.name, &entry.name));
            let matches_kept = kept
                .iter()
                .any(|u| u.id == entry.id || same_member_name(&u.name, &entry.name));
            if !matches_online && !matches_kept {
                kept.push(entry);
            }
        }
        self.offline_users = kept;
    }

    pub fn disconnect(&mut self, id: &str, explicit_leave: bool) {
        if let Some(index) = self.users.iter().position(|u| u.id == id && !u.is_host) {
            let user = self.users.remove(index);
            if !explicit_leave {
                self.offline_users
                    .retain(|u| u.id != user.id && !same_member_name(&u.name, &user.name));
                self.offline_users.push(user.into_offline());
            }
        }
    }

    pub fn join(&mut self, user: UserInfo) {
        self.offline_users
            .retain(|u| u.id != user.id && !same_member_name(&u.name, &user.name));
        if let Some(existing) = self.users.iter_mut().find(|u| u.id == user.id) {
            *existing = user;
        } else {
            self.users.push(user);
        }
    }

    // After a host change or restart, only the host is connected until guests rejoin.
    pub fn offline_except(&self, host_id: &str) -> Vec<UserInfo> {
        let mut result: Vec<UserInfo> = Vec::new();
        for user in self
            .users
            .iter()
            .chain(&self.offline_users)
            .filter(|u| u.id != host_id)
        {
            if result
                .iter()
                .any(|u| u.id == user.id || same_member_name(&u.name, &user.name))
            {
                continue;
            }
            result.push(user.clone().into_offline());
        }
        result
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientMsg {
    Music { action: serde_json::Value },
    DirectMessage { to: String, text: String },
    SetStatus { status: Presence },
    Join {
        user_id: String,
        name: String,
        color: String,
        #[serde(default)]
        bio: String,
        #[serde(default)]
        avatar: String,
        #[serde(default)]
        banner: String,
        #[serde(default)]
        status: Presence,
        #[serde(default)]
        key: String,
    },
    UpdateProfile {
        name: String,
        color: String,
        #[serde(default)]
        bio: String,
        #[serde(default)]
        avatar: String,
        #[serde(default)]
        banner: String,
    },
    AddOption {
        text: String,
    },
    EditOption {
        id: String,
        text: String,
    },
    DeleteOption {
        id: String,
    },
    ClearOptions,
    LoadOptions {
        items: Vec<String>,
        replace: bool,
    },
    SetEliminationMode {
        enabled: bool,
    },
    SetReadyMode {
        enabled: bool,
    },
    Spin,
    ClearHistory,
    ToggleOption {
        id: String,
        disabled: bool,
    },
    Undo,
    SetPermissions {
        permissions: Permissions,
    },
    SetDrawRules {
        rules: DrawRules,
    },
    DecisionStart {
        settings: DecisionSettings,
    },
    DecisionStop,
    DecisionSuggest {
        text: String,
    },
    DecisionRemove {
        id: String,
    },
    DecisionReady {
        ready: bool,
    },
    DecisionVeto {
        option_id: String,
        veto: bool,
    },
    DecisionAdvance,
    DecisionVote {
        accept: bool,
    },
    DecisionNewRound,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMsg {
    MediaSession { token: String, room: String },
    MusicResult { request: String, error: Option<String> },
    DirectMessage {
        room_id: String,
        from: String,
        to: String,
        text: String,
        sent_at: u64,
    },
    State {
        state: RoomState,
    },
    SpinStart {
        spin: SpinEvent,
    },
    SpinFinished {
        spin_id: String,
        entry: HistoryEntry,
        eliminated_id: Option<String>,
    },
    Error {
        message: String,
    },
    /// Sent only to its owner.
    Private {
        room_id: String,
        suggestions: Vec<Suggestion>,
        vetoes: Vec<String>,
        vote: Option<bool>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IpItem {
    pub label: String,
    pub ip: String,
    pub is_radmin: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkInfo {
    pub radmin_ip: Option<String>,
    pub all_ips: Vec<IpItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveredRoom {
    pub room_id: String,
    pub room_name: String,
    pub host_name: String,
    pub ip: String,
    pub port: u16,
    pub user_count: usize,
    pub option_count: usize,
    pub last_seen_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedList {
    pub id: String,
    pub name: String,
    pub items: Vec<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PersistedHostSession {
    #[serde(default)]
    pub music: crate::music::Music,
    pub room_id: String,
    pub room_name: String,
    pub host_user_id: String,
    pub port: u16,
    pub elimination_mode: bool,
    #[serde(default)]
    pub ready_mode: bool,
    #[serde(default)]
    pub options: Vec<WheelOption>,
    #[serde(default)]
    pub history: Vec<HistoryEntry>,
    pub host_user: UserInfo,
    #[serde(default)]
    pub offline_users: Vec<UserInfo>,
    #[serde(default)]
    pub permissions: Permissions,
    #[serde(default)]
    pub rules: DrawRules,
    #[serde(default)]
    pub decision: Option<Decision>,
    #[serde(default)]
    pub vault: Vault,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PersistedClientSession {
    pub host_ip: String,
    pub port: u16,
    pub user_id: String,
    #[serde(default)]
    pub key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "role", rename_all = "snake_case")]
pub enum PersistedSession {
    Host(PersistedHostSession),
    Client(PersistedClientSession),
}

#[cfg(test)]
mod presence_tests {
    use super::*;

    #[test]
    fn legacy_join_defaults_online_and_invisible_is_sent_as_offline() {
        let legacy = r#"{"type":"join","user_id":"a","name":"Ada","color":"red"}"#;
        assert!(matches!(
            serde_json::from_str::<ClientMsg>(legacy).unwrap(),
            ClientMsg::Join { status: Presence::Online, .. }
        ));
        let action = ClientMsg::SetStatus { status: Presence::Offline };
        assert_eq!(
            serde_json::to_value(action).unwrap(),
            serde_json::json!({"type":"set_status","status":"offline"})
        );
    }
}
