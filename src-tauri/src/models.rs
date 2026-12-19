use serde::{Deserialize, Serialize};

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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WheelOption {
    pub id: String,
    pub text: String,
    pub author_id: String,
    pub author_name: String,
    pub author_color: String,
    pub color_index: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct HistoryEntry {
    pub id: String,
    pub text: String,
    pub author_name: String,
    pub author_color: String,
    pub spinner_name: String,
    pub timestamp: String,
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomState {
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

impl RoomState {
    pub fn disconnect(&mut self, id: &str, explicit_leave: bool) {
        if let Some(index) = self.users.iter().position(|u| u.id == id && !u.is_host) {
            let user = self.users.remove(index);
            if !explicit_leave {
                self.offline_users.push(user.into_offline());
            }
        }
    }

    pub fn join(&mut self, user: UserInfo) {
        self.offline_users.retain(|u| u.id != user.id);
        self.users.push(user);
    }

    // After a host change or restart, only the host is connected until guests rejoin.
    pub fn offline_except(&self, host_id: &str) -> Vec<UserInfo> {
        self.users
            .iter()
            .chain(&self.offline_users)
            .filter(|u| u.id != host_id)
            .cloned()
            .map(UserInfo::into_offline)
            .collect()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientMsg {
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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMsg {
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
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PersistedClientSession {
    pub host_ip: String,
    pub port: u16,
    pub user_id: String,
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
