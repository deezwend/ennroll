use crate::models::{PersistedHostSession, PersistedSession, RoomState, SavedList};
use chrono::Local;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use uuid::Uuid;

static SESSION_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static LISTS_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static SESSION_GEN: AtomicU64 = AtomicU64::new(0);

fn session_lock() -> &'static Mutex<()> {
    SESSION_LOCK.get_or_init(|| Mutex::new(()))
}

fn lists_lock() -> &'static Mutex<()> {
    LISTS_LOCK.get_or_init(|| Mutex::new(()))
}

pub fn next_session_gen() -> u64 {
    SESSION_GEN.fetch_add(1, Ordering::SeqCst) + 1
}

fn ennroll_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Ennroll");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn storage_path() -> PathBuf {
    ennroll_dir().join("lists.json")
}

pub fn session_storage_path() -> PathBuf {
    ennroll_dir().join("active_room.json")
}

pub fn load_session_from(path: &Path) -> Option<PersistedSession> {
    let content = fs::read_to_string(path).ok()?;
    serde_json::from_str::<PersistedSession>(&content).ok()
}

fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let stem = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data");
    let tmp_path = path.with_file_name(format!("{stem}.{}.tmp", Uuid::new_v4().simple()));
    fs::write(&tmp_path, content).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        e.to_string()
    })?;
    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        e.to_string()
    })
}

pub fn save_session_to(path: &Path, session: &PersistedSession) -> Result<(), String> {
    let json = serde_json::to_string_pretty(session).map_err(|e| e.to_string())?;
    write_atomic(path, &json)
}

pub fn clear_session_at(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

pub fn load_session() -> Option<PersistedSession> {
    load_session_from(&session_storage_path())
}

pub fn save_session(session: &PersistedSession) -> Result<(), String> {
    let _guard = session_lock().lock().map_err(|e| e.to_string())?;
    next_session_gen();
    save_session_to(&session_storage_path(), session)
}

pub fn save_session_if_current(session: &PersistedSession, expected_gen: u64) -> Result<(), String> {
    let _guard = session_lock().lock().map_err(|e| e.to_string())?;
    if SESSION_GEN.load(Ordering::SeqCst) != expected_gen {
        return Ok(());
    }
    save_session_to(&session_storage_path(), session)
}

pub fn clear_session() -> Result<(), String> {
    let _guard = session_lock().lock().map_err(|e| e.to_string())?;
    next_session_gen();
    clear_session_at(&session_storage_path())
}

pub fn room_state_from_host_session(host: &PersistedHostSession) -> RoomState {
    let mut host_user = host.host_user.clone();
    host_user.id = host.host_user_id.clone();
    host_user.is_host = true;
    RoomState {
        room_id: host.room_id.clone(),
        music: host.music.clone(),
        room_name: host.room_name.clone(),
        host_id: host.host_user_id.clone(),
        port: host.port,
        elimination_mode: host.elimination_mode,
        ready_mode: if host.options.len() >= 2 {
            host.ready_mode
        } else {
            false
        },
        is_spinning: false,
        users: vec![host_user],
        offline_users: host.offline_users.clone(),
        options: host.options.clone(),
        history: host.history.clone(),
        permissions: host.permissions,
        rules: host.rules,
        wheel: Vec::new(),
        repeat_relaxed: false,
        undo: None,
        decision: host.decision.clone(),
    }
}

pub fn host_session_from_room_state(
    room_id: &str,
    host_user_id: &str,
    state: &RoomState,
) -> Option<PersistedHostSession> {
    let host_user = state
        .users
        .iter()
        .find(|u| u.id == host_user_id || u.is_host)?
        .clone();
    Some(PersistedHostSession {
        room_id: room_id.to_string(),
        music: state.music.clone(),
        room_name: state.room_name.clone(),
        host_user_id: host_user_id.to_string(),
        port: state.port,
        elimination_mode: state.elimination_mode,
        ready_mode: state.ready_mode,
        options: state.options.clone(),
        history: state.history.clone(),
        offline_users: state.offline_except(&host_user.id),
        permissions: state.permissions,
        rules: state.rules,
        decision: state.decision.clone(),
        vault: Default::default(),
        host_user,
    })
}

fn default_lists() -> Vec<SavedList> {
    vec![
        SavedList {
            id: Uuid::new_v4().to_string(),
            name: "Bu akşam ne oynasak?".to_string(),
            items: vec![
                "Valorant".to_string(),
                "CS2".to_string(),
                "Minecraft".to_string(),
                "Lethal Company".to_string(),
                "Among Us".to_string(),
            ],
            updated_at: Local::now().format("%d.%m.%Y").to_string(),
        },
        SavedList {
            id: Uuid::new_v4().to_string(),
            name: "Ne yesek?".to_string(),
            items: vec![
                "Döner".to_string(),
                "Lahmacun".to_string(),
                "Burger".to_string(),
                "Pizza".to_string(),
                "Pide".to_string(),
            ],
            updated_at: Local::now().format("%d.%m.%Y").to_string(),
        },
    ]
}

fn load_lists_strict() -> Result<Vec<SavedList>, String> {
    let path = storage_path();
    match fs::read_to_string(&path) {
        Ok(content) => serde_json::from_str::<Vec<SavedList>>(&content)
            .map_err(|_| "Kayıtlı listeler dosyası okunamadı veya bozuk.".to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(default_lists()),
        Err(e) => Err(format!("Kayıtlı listeler okunamadı: {e}")),
    }
}

pub fn load_lists() -> Vec<SavedList> {
    let _guard = lists_lock().lock().ok();
    let path = storage_path();
    match fs::read_to_string(&path) {
        Ok(content) => {
            if let Ok(lists) = serde_json::from_str::<Vec<SavedList>>(&content) {
                return lists;
            }
            default_lists()
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let defaults = default_lists();
            let _ = save_all(&defaults);
            defaults
        }
        Err(_) => default_lists(),
    }
}

fn save_all(lists: &[SavedList]) -> Result<(), String> {
    let path = storage_path();
    let json = serde_json::to_string_pretty(lists).map_err(|e| e.to_string())?;
    write_atomic(&path, &json)
}

pub fn upsert_list(name: String, items: Vec<String>) -> Result<Vec<SavedList>, String> {
    let clean_name = name.trim().to_string();
    if clean_name.is_empty() {
        return Err("Liste adı boş olamaz.".to_string());
    }
    let clean_items: Vec<String> = items
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if clean_items.is_empty() {
        return Err("Listeye en az bir seçenek ekleyin.".to_string());
    }
    let _guard = lists_lock().lock().map_err(|e| e.to_string())?;
    let mut lists = load_lists_strict()?;
    let now = Local::now().format("%d.%m.%Y %H:%M").to_string();
    if let Some(existing) = lists
        .iter_mut()
        .find(|l| l.name.eq_ignore_ascii_case(&clean_name))
    {
        existing.items = clean_items;
        existing.updated_at = now;
    } else {
        lists.insert(
            0,
            SavedList {
                id: Uuid::new_v4().to_string(),
                name: clean_name,
                items: clean_items,
                updated_at: now,
            },
        );
    }
    save_all(&lists)?;
    Ok(lists)
}

pub fn delete_list(id: &str) -> Result<Vec<SavedList>, String> {
    let _guard = lists_lock().lock().map_err(|e| e.to_string())?;
    let mut lists = load_lists_strict()?;
    lists.retain(|l| l.id != id);
    save_all(&lists)?;
    Ok(lists)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{HistoryEntry, PersistedClientSession, UserInfo, WheelOption};

    fn temp_session_path(label: &str) -> PathBuf {
        let dir = std::env::temp_dir()
            .join("ennroll-tests")
            .join(format!("{}-{}", label, Uuid::new_v4()));
        dir.join("active_room.json")
    }

    fn sample_host_session() -> PersistedHostSession {
        PersistedHostSession {
            room_id: "room-abc".to_string(),
            room_name: "Gece Çarkı".to_string(),
            host_user_id: "host-123".to_string(),
            port: 45454,
            elimination_mode: true,
            ready_mode: true,
            options: vec![
                WheelOption {
                    id: "opt-1".to_string(),
                    text: "Valorant".to_string(),
                    author_id: "host-123".to_string(),
                    author_name: "Deniz".to_string(),
                    author_color: "#d96b27".to_string(),
                    color_index: 0,
                    ..Default::default()
                },
                WheelOption {
                    id: "opt-2".to_string(),
                    text: "Minecraft".to_string(),
                    author_id: "host-123".to_string(),
                    author_name: "Deniz".to_string(),
                    author_color: "#d96b27".to_string(),
                    color_index: 1,
                    ..Default::default()
                },
            ],
            permissions: Default::default(),
            rules: Default::default(),
            music: Default::default(),
            decision: None,
            vault: Default::default(),
            history: vec![HistoryEntry {
                at_ms: 0,
                outcome: Default::default(),
                id: "hist-1".to_string(),
                text: "CS2".to_string(),
                author_name: "Deniz".to_string(),
                author_color: "#d96b27".to_string(),
                spinner_name: "Deniz".to_string(),
                timestamp: "23:10".to_string(),
            }],
            offline_users: Vec::new(),
            host_user: UserInfo {
                id: "host-123".to_string(),
                name: "Deniz".to_string(),
                color: "#d96b27".to_string(),
                is_host: true,
                bio: "Oda kurucu".to_string(),
                avatar: String::new(),
                banner: String::new(),
                status: Default::default(),
                peer_ip: String::new(),
            },
        }
    }

    #[test]
    fn host_session_round_trips_and_clears_cleanly() {
        let path = temp_session_path("host-roundtrip");
        let saved = PersistedSession::Host(sample_host_session());

        save_session_to(&path, &saved).expect("save host session");
        assert_eq!(load_session_from(&path), Some(saved));
        assert!(!path.with_extension("json.tmp").exists());

        clear_session_at(&path).expect("clear host session");
        assert_eq!(load_session_from(&path), None);
        // Clearing again when already absent should succeed cleanly.
        clear_session_at(&path).expect("clear missing session");

        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn client_session_round_trips_with_same_user_id() {
        let path = temp_session_path("client-roundtrip");
        let saved = PersistedSession::Client(PersistedClientSession {
            host_ip: "26.10.20.30".to_string(),
            port: 45454,
            user_id: "friend-uuid".to_string(),
            key: "rejoin-key".to_string(),
        });

        save_session_to(&path, &saved).expect("save client session");
        assert_eq!(load_session_from(&path), Some(saved));

        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn corrupted_session_file_returns_none() {
        let path = temp_session_path("corrupt");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "{not-valid-json").unwrap();

        assert_eq!(load_session_from(&path), None);

        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn room_state_from_host_session_resets_spinning_and_guards_ready_mode() {
        let host = sample_host_session();
        let restored = room_state_from_host_session(&host);
        assert_eq!(restored.room_name, "Gece Çarkı");
        assert_eq!(restored.host_id, "host-123");
        assert_eq!(restored.port, 45454);
        assert!(restored.elimination_mode);
        assert!(restored.ready_mode);
        assert!(!restored.is_spinning);
        assert_eq!(restored.users.len(), 1);
        assert!(restored.users[0].is_host);
        assert_eq!(restored.options.len(), 2);
        assert_eq!(restored.history.len(), 1);

        let mut fewer_options = host;
        fewer_options.options.truncate(1);
        let guarded = room_state_from_host_session(&fewer_options);
        assert!(!guarded.ready_mode);
    }

    #[test]
    fn host_session_from_room_state_captures_host_and_state() {
        let original = sample_host_session();
        let mut state = room_state_from_host_session(&original);
        // Simulate a guest currently connected — only the host stays connected after restore.
        state.users.push(UserInfo {
            id: "guest-1".to_string(),
            name: "Arkadaş".to_string(),
            color: "#3f7d58".to_string(),
            is_host: false,
            bio: String::new(),
            avatar: String::new(),
            banner: String::new(),
            status: Default::default(),
            peer_ip: "26.10.20.40".to_string(),
        });
        state.is_spinning = true;

        let snapshot = host_session_from_room_state("room-abc", "host-123", &state)
            .expect("snapshot host session");
        let restored = room_state_from_host_session(&snapshot);
        assert_eq!(restored.users, vec![original.host_user.clone()]);
        assert_eq!(restored.offline_users.len(), 1);
        assert_eq!(restored.offline_users[0].id, "guest-1");
        assert!(restored.offline_users[0].peer_ip.is_empty());
        assert_eq!(PersistedHostSession { offline_users: vec![], ..snapshot }, original);
    }

    #[test]
    fn save_session_gen_advances_and_skips_stale_writes() {
        let g1 = next_session_gen();
        let g2 = next_session_gen();
        assert!(g2 > g1);
        let stale = PersistedSession::Host(sample_host_session());
        // Must return Ok without touching the real session file when generation is stale.
        assert!(save_session_if_current(&stale, g1).is_ok());
    }
}
