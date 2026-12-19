use crate::models::{
    ClientMsg, DiscoveredRoom, HistoryEntry, IpItem, NetworkInfo, PersistedClientSession,
    PersistedHostSession, PersistedSession, RoomState, ServerMsg, SpinEvent, UserInfo, WheelOption,
};
use crate::storage;
use chrono::Local;
use futures_util::{SinkExt, StreamExt};
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};
use serde::{Deserialize, Serialize};
use socket2::{Domain, Protocol, Socket, Type};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket as StdUdpSocket};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::net::{TcpListener, UdpSocket};
use tokio::sync::{broadcast, mpsc, Mutex};
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::{
    protocol::{frame::coding::CloseCode, CloseFrame},
    Message,
};
use uuid::Uuid;

pub const DEFAULT_WS_PORT: u16 = 45454;
pub const DISCOVERY_PORT: u16 = 45455;
const SLICE_PALETTE_LEN: usize = 12;
const MAX_NAME_CHARS: usize = 20;
const MAX_BIO_CHARS: usize = 140;
const MAX_AVATAR_BYTES: usize = 120 * 1024;
const MAX_BANNER_BYTES: usize = 240 * 1024;

fn sanitize_text(input: &str, max_chars: usize) -> String {
    input
        .replace("\r\n", "\n")
        .trim()
        .chars()
        .take(max_chars)
        .collect()
}

fn sanitize_image_data_url(input: &str, max_bytes: usize) -> String {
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

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub fn detect_network_ips() -> NetworkInfo {
    let mut all_ips = Vec::new();
    let mut radmin_ip: Option<String> = None;

    if let Ok(interfaces) = local_ip_address::list_afinet_netifas() {
        for (name, ip) in interfaces {
            if let IpAddr::V4(v4) = ip {
                if v4.is_loopback() || v4.is_link_local() {
                    continue;
                }
                let octets = v4.octets();
                let is_radmin = octets[0] == 26 || name.to_lowercase().contains("radmin");
                let ip_str = v4.to_string();
                if is_radmin && radmin_ip.is_none() {
                    radmin_ip = Some(ip_str.clone());
                }
                if !all_ips.iter().any(|i: &IpItem| i.ip == ip_str) {
                    all_ips.push(IpItem {
                        label: if is_radmin {
                            format!("Radmin VPN ({})", name)
                        } else {
                            name
                        },
                        ip: ip_str,
                        is_radmin,
                    });
                }
            }
        }
    }

    all_ips.sort_by(|a, b| b.is_radmin.cmp(&a.is_radmin).then(a.ip.cmp(&b.ip)));

    NetworkInfo { radmin_ip, all_ips }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct UdpBeacon {
    #[serde(rename = "type")]
    kind: String,
    room_id: String,
    room_name: String,
    host_name: String,
    ip: String,
    port: u16,
    user_count: usize,
    option_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct UdpProbe {
    #[serde(rename = "type")]
    kind: String,
}

fn bind_reusable_udp(port: u16) -> Result<UdpSocket, std::io::Error> {
    let socket = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    let _ = socket.set_reuse_address(true);
    let _ = socket.set_broadcast(true);
    let addr = SocketAddr::from((Ipv4Addr::UNSPECIFIED, port));
    socket.bind(&addr.into())?;
    let std_sock: StdUdpSocket = socket.into();
    std_sock.set_nonblocking(true)?;
    UdpSocket::from_std(std_sock)
}

type Mailboxes = HashMap<String, mpsc::Sender<ServerMsg>>;

fn register_peer(
    peers: &mut Mailboxes,
    host: &str,
    id: &str,
    inbox: mpsc::Sender<ServerMsg>,
) -> bool {
    if id.trim().is_empty() || id == host || peers.contains_key(id) {
        return false;
    }
    peers.insert(id.to_owned(), inbox);
    true
}

// Private traffic never enters the room broadcast or persisted state.
fn route_message(
    peers: &Mailboxes,
    room: &str,
    host: &str,
    from: &str,
    to: String,
    text: String,
    emit_local: impl Fn(ServerMsg),
) -> Result<(), String> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > 1000 || from == to {
        return Err("Geçersiz mesaj veya alıcı.".into());
    }
    let deliver = |id: &str, msg: ServerMsg| {
        if id == host {
            emit_local(msg);
            Ok(())
        } else {
            peers
                .get(id)
                .ok_or("Kullanıcı odadan ayrıldı.")?
                .try_send(msg)
                .map_err(|_| "Mesaj iletilemedi. Tekrar deneyin.")
        }
    };
    let msg = ServerMsg::DirectMessage {
        room_id: room.into(),
        from: from.into(),
        to: to.clone(),
        text: text.into(),
        sent_at: now_ms(),
    };
    deliver(&to, msg.clone())?;
    deliver(from, msg)?;
    Ok(())
}

pub(crate) struct HostRuntime {
    peers: Arc<Mutex<Mailboxes>>,
    room_id: String,
    host_user_id: String,
    state: Arc<Mutex<RoomState>>,
    tx: broadcast::Sender<String>,
    tasks: Vec<JoinHandle<()>>,
}

pub(crate) struct ClientRuntime {
    tx: mpsc::UnboundedSender<Message>,
    tasks: Vec<JoinHandle<()>>,
}

pub enum ActiveSession {
    None,
    Host(HostRuntime),
    Client(ClientRuntime),
}

pub struct AppNetState {
    pub session: Mutex<ActiveSession>,
    pub discovered: Arc<Mutex<HashMap<String, DiscoveredRoom>>>,
    discovery_started: Mutex<bool>,
}

impl AppNetState {
    pub fn new() -> Self {
        Self {
            session: Mutex::new(ActiveSession::None),
            discovered: Arc::new(Mutex::new(HashMap::new())),
            discovery_started: Mutex::new(false),
        }
    }

    pub async fn ensure_discovery_listener(&self, app: AppHandle) {
        let mut started = self.discovery_started.lock().await;
        if *started {
            return;
        }
        *started = true;
        drop(started);

        let discovered = self.discovered.clone();
        tokio::spawn(async move {
            let sock = match bind_reusable_udp(DISCOVERY_PORT) {
                Ok(s) => s,
                Err(_) => return,
            };
            let mut buf = [0u8; 2048];
            loop {
                match sock.recv_from(&mut buf).await {
                    Ok((len, src)) => {
                        let Ok(text) = std::str::from_utf8(&buf[..len]) else {
                            continue;
                        };
                        if let Ok(beacon) = serde_json::from_str::<UdpBeacon>(text) {
                            if beacon.kind == "ennroll_beacon" {
                                let ip = if beacon.ip.is_empty() || beacon.ip == "0.0.0.0" {
                                    src.ip().to_string()
                                } else {
                                    beacon.ip
                                };
                                let room = DiscoveredRoom {
                                    room_id: beacon.room_id.clone(),
                                    room_name: beacon.room_name,
                                    host_name: beacon.host_name,
                                    ip,
                                    port: beacon.port,
                                    user_count: beacon.user_count,
                                    option_count: beacon.option_count,
                                    last_seen_ms: now_ms(),
                                };
                                let mut map = discovered.lock().await;
                                map.insert(beacon.room_id, room);
                                let now = now_ms();
                                map.retain(|_, r| now.saturating_sub(r.last_seen_ms) < 6000);
                                let list: Vec<DiscoveredRoom> = map.values().cloned().collect();
                                drop(map);
                                let _ = app.emit("rooms_updated", list);
                            }
                        }
                    }
                    Err(_) => {
                        tokio::time::sleep(Duration::from_millis(200)).await;
                    }
                }
            }
        });
    }

    pub async fn scan_rooms(&self, app: AppHandle) -> Vec<DiscoveredRoom> {
        self.ensure_discovery_listener(app).await;
        let probe = serde_json::to_string(&UdpProbe {
            kind: "ennroll_discover".to_string(),
        })
        .unwrap_or_default();

        if let Ok(sock) = bind_reusable_udp(0) {
            let targets = [
                SocketAddr::from((Ipv4Addr::new(255, 255, 255, 255), DISCOVERY_PORT)),
                SocketAddr::from((Ipv4Addr::new(26, 255, 255, 255), DISCOVERY_PORT)),
            ];
            for t in targets {
                let _ = sock.send_to(probe.as_bytes(), t).await;
            }
        }

        tokio::time::sleep(Duration::from_millis(260)).await;
        let mut map = self.discovered.lock().await;
        let now = now_ms();
        map.retain(|_, r| now.saturating_sub(r.last_seen_ms) < 6000);
        let mut list: Vec<DiscoveredRoom> = map.values().cloned().collect();
        list.sort_by(|a, b| b.last_seen_ms.cmp(&a.last_seen_ms));
        list
    }

    async fn stop_session(&self, explicit_leave: bool) {
        let mut session = self.session.lock().await;
        match std::mem::replace(&mut *session, ActiveSession::None) {
            ActiveSession::Host(host) => {
                for task in host.tasks {
                    task.abort();
                }
            }
            ActiveSession::Client(client) => {
                if explicit_leave {
                    let _ = client.tx.send(leave_frame());
                }
                for mut task in client.tasks {
                    if explicit_leave {
                        let _ = tokio::time::timeout(Duration::from_millis(500), &mut task).await;
                    }
                    task.abort();
                }
            }
            ActiveSession::None => {}
        }
    }

    pub async fn leave_room(&self) {
        self.stop_session(true).await;
        let _ = storage::clear_session();
    }

    pub async fn start_host(
        &self,
        app: AppHandle,
        room_name: String,
        port: u16,
        user_name: String,
        user_color: String,
        user_bio: String,
        user_avatar: String,
        user_banner: String,
        user_status: crate::models::Presence,
    ) -> Result<(RoomState, String), String> {
        let host_user_id = Uuid::new_v4().to_string();
        let room_id = Uuid::new_v4().to_string();
        let clean_room = {
            let r = room_name.trim();
            if r.is_empty() {
                format!("{}'in Odası", user_name.trim())
            } else {
                r.to_string()
            }
        };

        let initial_state = RoomState {
            room_id: room_id.clone(),
            room_name: clean_room,
            host_id: host_user_id.clone(),
            port,
            elimination_mode: false,
            ready_mode: false,
            is_spinning: false,
            offline_users: Vec::new(),
            users: vec![UserInfo {
                id: host_user_id.clone(),
                name: sanitize_text(&user_name, MAX_NAME_CHARS),
                color: user_color,
                is_host: true,
                bio: sanitize_text(&user_bio, MAX_BIO_CHARS),
                avatar: sanitize_image_data_url(&user_avatar, MAX_AVATAR_BYTES),
                banner: sanitize_image_data_url(&user_banner, MAX_BANNER_BYTES),
                status: user_status,
                peer_ip: String::new(),
            }],
            options: Vec::new(),
            history: Vec::new(),
        };

        self.start_host_with_state(app, room_id, host_user_id, initial_state)
            .await
    }

    pub async fn promote_to_host(
        &self,
        app: AppHandle,
        previous_state: RoomState,
        new_host_id: String,
    ) -> Result<(RoomState, String), String> {
        let migrated = build_migrated_room_state(&previous_state, &new_host_id)?;
        let room_id = migrated.room_id.clone();
        self.start_host_with_state(app, room_id, new_host_id, migrated)
            .await
    }

    pub async fn restore_host_session(
        &self,
        app: AppHandle,
        saved: PersistedHostSession,
    ) -> Result<(RoomState, String), String> {
        let initial_state = storage::room_state_from_host_session(&saved);
        self.start_host_with_state(app, saved.room_id, saved.host_user_id, initial_state)
            .await
    }

    async fn start_host_with_state(
        &self,
        app: AppHandle,
        room_id: String,
        host_user_id: String,
        initial_state: RoomState,
    ) -> Result<(RoomState, String), String> {
        self.stop_session(false).await;
        self.ensure_discovery_listener(app.clone()).await;

        let port = initial_state.port;
        let listen_addr = format!("0.0.0.0:{}", port);
        let listener = TcpListener::bind(&listen_addr)
            .await
            .map_err(|e| format!("Port {} açılamadı: {}", port, e))?;

        let state = Arc::new(Mutex::new(initial_state.clone()));
        let (tx, _rx) = broadcast::channel::<String>(128);
        let mut tasks = Vec::new();

        // Broadcast server task
        let peers = Arc::new(Mutex::new(Mailboxes::new()));
        let accept_peers = peers.clone();
        let accept_state = state.clone();
        let accept_tx = tx.clone();
        let accept_app = app.clone();
        let accept_room_id = room_id.clone();
        let accept_host_id = host_user_id.clone();
        tasks.push(tokio::spawn(async move {
            let mut connections = tokio::task::JoinSet::new();
            while let Ok((stream, peer)) = listener.accept().await {
                let peer_ip = peer.ip().to_string();
                let ws_stream = match tokio_tungstenite::accept_async(stream).await {
                    Ok(ws) => ws,
                    Err(_) => continue,
                };
                let conn_state = accept_state.clone();
                let conn_tx = accept_tx.clone();
                let mut conn_rx = accept_tx.subscribe();
                let conn_app = accept_app.clone();
                let conn_room_id = accept_room_id.clone();
                let conn_host_id = accept_host_id.clone();

                let peers = accept_peers.clone();
                while connections.try_join_next().is_some() {}
                connections.spawn(async move {
                    let (mailbox, mut inbox) = mpsc::channel(128);
                    let (mut write, mut read) = ws_stream.split();
                    let mut user_id: Option<String> = None;
                    let mut explicit_leave = false;

                    // Send current state immediately
                    {
                        let st = conn_state.lock().await.clone();
                        if let Ok(json) = serde_json::to_string(&ServerMsg::State { state: st }) {
                            let _ = write.send(Message::Text(json.into())).await;
                        }
                    }

                    loop {
                        tokio::select! {
                            msg = read.next() => {
                                match msg {
                                    Some(Ok(Message::Text(text))) => {
                                        if let Ok(client_msg) = serde_json::from_str::<ClientMsg>(&text) {
                                            if let ClientMsg::Join { user_id: uid, .. } = &client_msg {
                                                if user_id.is_some() || !register_peer(&mut *peers.lock().await, &conn_host_id, uid, mailbox.clone()) {
                                                    break;
                                                }
                                                user_id = Some(uid.clone());
                                            }
                                            let Some(actor) = user_id.as_deref() else { break };
                                            if let ClientMsg::DirectMessage { to, text } = client_msg {
                                                let result = route_message(&*peers.lock().await, &conn_room_id, &conn_host_id, actor, to, text,
                                                    |msg| { let _ = conn_app.emit("net_event", msg); });
                                                if let Err(message) = result {
                                                    let _ = mailbox.try_send(ServerMsg::Error { message });
                                                }
                                                continue;
                                            }
                                            apply_action(
                                                &conn_app,
                                                &conn_state,
                                                &conn_tx,
                                                actor,
                                                Some(peer_ip.as_str()),
                                                Some((conn_room_id.as_str(), conn_host_id.as_str())),
                                                client_msg,
                                            ).await;
                                        }
                                    }
                                    Some(Ok(frame @ Message::Close(_))) => {
                                        explicit_leave = frame == leave_frame();
                                        break;
                                    }
                                    None => break,
                                    Some(Err(_)) => break,
                                    _ => {}
                                }
                            }
                            Some(msg) = inbox.recv() => {
                                if let Ok(json) = serde_json::to_string(&msg) {
                                    if write.send(Message::Text(json.into())).await.is_err() {
                                        break;
                                    }
                                }
                            }
                            bcast = conn_rx.recv() => {
                                match bcast {
                                    Ok(json) => {
                                        if write.send(Message::Text(json.into())).await.is_err() {
                                            break;
                                        }
                                    }
                                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                                    Err(_) => break,
                                }
                            }
                        }
                    }

                    if let Some(uid) = user_id {
                        let mut peers = peers.lock().await;
                        peers.remove(&uid);
                        let mut st = conn_state.lock().await;
                        st.disconnect(&uid, explicit_leave);
                        let snapshot = st.clone();
                        drop(st);
                        if explicit_leave {
                            persist_host_state(&conn_room_id, &conn_host_id, &snapshot);
                        }
                        emit_state(&conn_app, &conn_tx, snapshot);
                    }
                });
            }
        }));

        // UDP Beacon broadcaster & probe responder
        let beacon_state = state.clone();
        let beacon_room_id = room_id.clone();
        tasks.push(tokio::spawn(async move {
            let sock = match bind_reusable_udp(0) {
                Ok(s) => s,
                Err(_) => return,
            };
            let targets = [
                SocketAddr::from((Ipv4Addr::new(255, 255, 255, 255), DISCOVERY_PORT)),
                SocketAddr::from((Ipv4Addr::new(26, 255, 255, 255), DISCOVERY_PORT)),
            ];
            loop {
                let net = detect_network_ips();
                let ip = net
                    .radmin_ip
                    .or_else(|| net.all_ips.first().map(|i| i.ip.clone()))
                    .unwrap_or_default();
                let st = beacon_state.lock().await;
                let host_name = st
                    .users
                    .iter()
                    .find(|u| u.is_host)
                    .map(|u| u.name.clone())
                    .unwrap_or_else(|| "Host".to_string());
                let beacon = UdpBeacon {
                    kind: "ennroll_beacon".to_string(),
                    room_id: beacon_room_id.clone(),
                    room_name: st.room_name.clone(),
                    host_name,
                    ip,
                    port: st.port,
                    user_count: st.users.len(),
                    option_count: st.options.len(),
                };
                drop(st);
                if let Ok(json) = serde_json::to_string(&beacon) {
                    for t in &targets {
                        let _ = sock.send_to(json.as_bytes(), t).await;
                    }
                }
                tokio::time::sleep(Duration::from_millis(1600)).await;
            }
        }));

        // Respond immediately to discovery probes
        let probe_state = state.clone();
        let probe_room_id = room_id.clone();
        tasks.push(tokio::spawn(async move {
            let sock = match bind_reusable_udp(DISCOVERY_PORT) {
                Ok(s) => s,
                Err(_) => return,
            };
            let mut buf = [0u8; 512];
            loop {
                let Ok((len, src)) = sock.recv_from(&mut buf).await else {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    continue;
                };
                let Ok(text) = std::str::from_utf8(&buf[..len]) else {
                    continue;
                };
                if let Ok(probe) = serde_json::from_str::<UdpProbe>(text) {
                    if probe.kind == "ennroll_discover" {
                        let net = detect_network_ips();
                        let ip = net
                            .radmin_ip
                            .or_else(|| net.all_ips.first().map(|i| i.ip.clone()))
                            .unwrap_or_default();
                        let st = probe_state.lock().await;
                        let host_name = st
                            .users
                            .iter()
                            .find(|u| u.is_host)
                            .map(|u| u.name.clone())
                            .unwrap_or_else(|| "Host".to_string());
                        let beacon = UdpBeacon {
                            kind: "ennroll_beacon".to_string(),
                            room_id: probe_room_id.clone(),
                            room_name: st.room_name.clone(),
                            host_name,
                            ip,
                            port: st.port,
                            user_count: st.users.len(),
                            option_count: st.options.len(),
                        };
                        drop(st);
                        if let Ok(json) = serde_json::to_string(&beacon) {
                            let reply_addr = SocketAddr::from((src.ip(), DISCOVERY_PORT));
                            let _ = sock.send_to(json.as_bytes(), reply_addr).await;
                        }
                    }
                }
            }
        }));

        if let Some(persisted) =
            storage::host_session_from_room_state(&room_id, &host_user_id, &initial_state)
        {
            let _ = storage::save_session(&PersistedSession::Host(persisted));
        }

        let _ = app.emit(
            "net_event",
            ServerMsg::State {
                state: initial_state.clone(),
            },
        );

        let mut session = self.session.lock().await;
        *session = ActiveSession::Host(HostRuntime {
            peers,
            room_id,
            host_user_id: host_user_id.clone(),
            state,
            tx,
            tasks,
        });

        Ok((initial_state, host_user_id))
    }

    pub async fn join_room(
        &self,
        app: AppHandle,
        host_ip: String,
        port: u16,
        user_name: String,
        user_color: String,
        user_bio: String,
        user_avatar: String,
        user_banner: String,
        user_status: crate::models::Presence,
        existing_user_id: Option<String>,
    ) -> Result<String, String> {
        self.stop_session(false).await;

        let clean_ip = host_ip.trim();
        if clean_ip.is_empty() {
            return Err("Oda sahibinin IP adresini girin.".to_string());
        }
        let url = format!("ws://{}:{}", clean_ip, port);
        let connect_res = tokio::time::timeout(
            Duration::from_secs(6),
            tokio_tungstenite::connect_async(&url),
        )
        .await
        .map_err(|_| {
            "Bağlantı zaman aşımına uğradı. Radmin VPN açık ve IP doğru mu?".to_string()
        })?
        .map_err(|e| format!("Odaya bağlanılamadı: {}", e))?;

        let (ws_stream, _) = connect_res;
        let (mut write, mut read) = ws_stream.split();
        let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Message>();
        let user_id = existing_user_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        let join_msg = ClientMsg::Join {
            user_id: user_id.clone(),
            name: sanitize_text(&user_name, MAX_NAME_CHARS),
            color: user_color,
            bio: sanitize_text(&user_bio, MAX_BIO_CHARS),
            avatar: sanitize_image_data_url(&user_avatar, MAX_AVATAR_BYTES),
            banner: sanitize_image_data_url(&user_banner, MAX_BANNER_BYTES),
            status: user_status,
        };
        let join_json = serde_json::to_string(&join_msg).map_err(|e| e.to_string())?;
        write
            .send(Message::Text(join_json.into()))
            .await
            .map_err(|e| e.to_string())?;

        let mut tasks = Vec::new();
        let read_app = app.clone();
        tasks.push(tokio::spawn(async move {
            loop {
                tokio::select! {
                    incoming = read.next() => {
                        match incoming {
                            Some(Ok(Message::Text(text))) => {
                                if let Ok(server_msg) = serde_json::from_str::<ServerMsg>(&text) {
                                    let _ = read_app.emit("net_event", server_msg);
                                }
                            }
                            Some(Ok(Message::Close(_))) | None => {
                                let _ = read_app.emit("net_disconnected", "Oda bağlantısı kapandı.");
                                break;
                            }
                            Some(Err(_)) => {
                                let _ = read_app.emit("net_disconnected", "Bağlantı koptu.");
                                break;
                            }
                            _ => {}
                        }
                    }
                    outgoing = out_rx.recv() => {
                        match outgoing {
                            Some(frame @ Message::Close(_)) => {
                                let _ = write.send(frame).await;
                                break;
                            }
                            Some(frame) => {
                                if write.send(frame).await.is_err() {
                                    let _ = read_app.emit("net_disconnected", "Mesaj gönderilemedi.");
                                    break;
                                }
                            }
                            None => break,
                        }
                    }
                }
            }
        }));

        let _ = storage::save_session(&PersistedSession::Client(PersistedClientSession {
            host_ip: clean_ip.to_string(),
            port,
            user_id: user_id.clone(),
        }));

        let mut session = self.session.lock().await;
        *session = ActiveSession::Client(ClientRuntime { tx: out_tx, tasks });

        Ok(user_id)
    }

    pub async fn send_action(&self, app: AppHandle, msg: ClientMsg) -> Result<(), String> {
        let session = self.session.lock().await;
        match &*session {
            ActiveSession::Host(host) => {
                let actor = host.host_user_id.clone();
                if let ClientMsg::DirectMessage { to, text } = msg {
                    return route_message(
                        &*host.peers.lock().await,
                        &host.room_id,
                        &actor,
                        &actor,
                        to,
                        text,
                        |msg| {
                            let _ = app.emit("net_event", msg);
                        },
                    );
                }
                let room_id = host.room_id.clone();
                let state = host.state.clone();
                let tx = host.tx.clone();
                drop(session);
                apply_action(
                    &app,
                    &state,
                    &tx,
                    &actor,
                    None,
                    Some((room_id.as_str(), actor.as_str())),
                    msg,
                )
                .await;
                Ok(())
            }
            ActiveSession::Client(client) => {
                let json = serde_json::to_string(&msg).map_err(|e| e.to_string())?;
                client
                    .tx
                    .send(Message::Text(json.into()))
                    .map_err(|_| "Bağlantı kopmuş görünüyor.".to_string())
            }
            ActiveSession::None => Err("Aktif bir oda yok.".to_string()),
        }
    }
}

fn leave_frame() -> Message {
    Message::Close(Some(CloseFrame {
        code: CloseCode::Normal,
        reason: "leave_room".into(),
    }))
}

fn emit_state(app: &AppHandle, tx: &broadcast::Sender<String>, state: RoomState) {
    let msg = ServerMsg::State { state };
    let _ = app.emit("net_event", msg.clone());
    if let Ok(json) = serde_json::to_string(&msg) {
        let _ = tx.send(json);
    }
}

fn emit_server_msg(app: &AppHandle, tx: &broadcast::Sender<String>, msg: ServerMsg) {
    let _ = app.emit("net_event", msg.clone());
    if let Ok(json) = serde_json::to_string(&msg) {
        let _ = tx.send(json);
    }
}

fn next_color_index(options: &[WheelOption]) -> usize {
    let last = options.last().map(|o| o.color_index).unwrap_or(usize::MAX);
    let mut idx = options.len() % SLICE_PALETTE_LEN;
    if idx == last {
        idx = (idx + 1) % SLICE_PALETTE_LEN;
    }
    idx
}

fn persist_host_state(room_id: &str, host_user_id: &str, state: &RoomState) {
    if let Some(persisted) = storage::host_session_from_room_state(room_id, host_user_id, state) {
        let _ = storage::save_session(&PersistedSession::Host(persisted));
    }
}

pub(crate) fn build_migrated_room_state(
    prev: &RoomState,
    new_host_id: &str,
) -> Result<RoomState, String> {
    let clean_id = new_host_id.trim();
    if clean_id.is_empty() {
        return Err("Yeni oda kurucusu kimliği boş.".to_string());
    }
    let mut new_host = prev
        .users
        .iter()
        .find(|u| u.id == clean_id)
        .cloned()
        .ok_or_else(|| "Yeni oda kurucusu oda listesinde bulunamadı.".to_string())?;
    new_host.is_host = true;

    let room_id = if prev.room_id.trim().is_empty() {
        Uuid::new_v4().to_string()
    } else {
        prev.room_id.clone()
    };

    Ok(RoomState {
        room_id,
        room_name: prev.room_name.clone(),
        host_id: clean_id.to_string(),
        port: prev.port,
        elimination_mode: prev.elimination_mode,
        ready_mode: if prev.options.len() >= 2 {
            prev.ready_mode
        } else {
            false
        },
        is_spinning: false,
        users: vec![new_host],
        offline_users: prev.offline_except(clean_id),
        options: prev.options.clone(),
        history: prev.history.clone(),
    })
}

async fn apply_action(
    app: &AppHandle,
    state: &Arc<Mutex<RoomState>>,
    tx: &broadcast::Sender<String>,
    actor_id: &str,
    actor_peer_ip: Option<&str>,
    persist_meta: Option<(&str, &str)>,
    msg: ClientMsg,
) {
    let mut spin_to_spawn: Option<(SpinEvent, bool)> = None;
    let should_persist = !matches!(&msg, ClientMsg::SetStatus { .. } | ClientMsg::Spin);

    {
        let mut st = state.lock().await;
        match msg {
            ClientMsg::DirectMessage { .. } => return,
            ClientMsg::Join {
                user_id,
                name,
                color,
                bio,
                avatar,
                banner,
                status,
            } => {
                let clean = sanitize_text(&name, MAX_NAME_CHARS);
                let clean = if clean.is_empty() {
                    "Misafir".to_string()
                } else {
                    clean
                };
                let clean_bio = sanitize_text(&bio, MAX_BIO_CHARS);
                let clean_avatar = sanitize_image_data_url(&avatar, MAX_AVATAR_BYTES);
                let clean_banner = sanitize_image_data_url(&banner, MAX_BANNER_BYTES);
                let clean_peer_ip = actor_peer_ip.unwrap_or_default().trim().to_string();
                if let Some(u) = st.users.iter_mut().find(|u| u.id == user_id) {
                    u.name = clean;
                    u.color = color;
                    u.bio = clean_bio;
                    u.avatar = clean_avatar;
                    u.banner = clean_banner;
                    u.status = status;
                    if !clean_peer_ip.is_empty() {
                        u.peer_ip = clean_peer_ip;
                    }
                } else {
                    st.join(UserInfo {
                        id: user_id,
                        name: clean,
                        color,
                        is_host: false,
                        bio: clean_bio,
                        avatar: clean_avatar,
                        banner: clean_banner,
                        status,
                        peer_ip: clean_peer_ip,
                    });
                }
            }
            ClientMsg::SetStatus { status } => {
                if let Some(user) = st.users.iter_mut().find(|u| u.id == actor_id) {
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
                let clean = sanitize_text(&name, MAX_NAME_CHARS);
                if !clean.is_empty() {
                    let clean_bio = sanitize_text(&bio, MAX_BIO_CHARS);
                    let clean_avatar = sanitize_image_data_url(&avatar, MAX_AVATAR_BYTES);
                    let clean_banner = sanitize_image_data_url(&banner, MAX_BANNER_BYTES);
                    if let Some(u) = st.users.iter_mut().find(|u| u.id == actor_id) {
                        u.name = clean.clone();
                        u.color = color.clone();
                        u.bio = clean_bio;
                        u.avatar = clean_avatar;
                        u.banner = clean_banner;
                    }
                    for opt in st.options.iter_mut() {
                        if opt.author_id == actor_id {
                            opt.author_name = clean.clone();
                            opt.author_color = color.clone();
                        }
                    }
                }
            }
            ClientMsg::AddOption { text } => {
                if st.is_spinning || st.ready_mode {
                    return;
                }
                let clean = text.trim().to_string();
                if clean.is_empty() {
                    return;
                }
                let (author_name, author_color) = st
                    .users
                    .iter()
                    .find(|u| u.id == actor_id)
                    .map(|u| (u.name.clone(), u.color.clone()))
                    .unwrap_or_else(|| ("Oyuncu".to_string(), "#D96B27".to_string()));
                let color_index = next_color_index(&st.options);
                st.options.push(WheelOption {
                    id: Uuid::new_v4().to_string(),
                    text: clean,
                    author_id: actor_id.to_string(),
                    author_name,
                    author_color,
                    color_index,
                });
            }
            ClientMsg::EditOption { id, text } => {
                if st.is_spinning || st.ready_mode {
                    return;
                }
                let clean = text.trim().to_string();
                if clean.is_empty() {
                    return;
                }
                if let Some(opt) = st.options.iter_mut().find(|o| o.id == id) {
                    opt.text = clean;
                }
            }
            ClientMsg::DeleteOption { id } => {
                if st.is_spinning || st.ready_mode {
                    return;
                }
                st.options.retain(|o| o.id != id);
            }
            ClientMsg::ClearOptions => {
                if st.is_spinning || st.ready_mode {
                    return;
                }
                st.options.clear();
            }
            ClientMsg::LoadOptions { items, replace } => {
                if st.is_spinning || st.ready_mode {
                    return;
                }
                if replace {
                    st.options.clear();
                }
                let (author_name, author_color) = st
                    .users
                    .iter()
                    .find(|u| u.id == actor_id)
                    .map(|u| (u.name.clone(), u.color.clone()))
                    .unwrap_or_else(|| ("Oyuncu".to_string(), "#D96B27".to_string()));
                for item in items {
                    let clean = item.trim().to_string();
                    if clean.is_empty() {
                        continue;
                    }
                    let color_index = next_color_index(&st.options);
                    st.options.push(WheelOption {
                        id: Uuid::new_v4().to_string(),
                        text: clean,
                        author_id: actor_id.to_string(),
                        author_name: author_name.clone(),
                        author_color: author_color.clone(),
                        color_index,
                    });
                }
            }
            ClientMsg::SetEliminationMode { enabled } => {
                st.elimination_mode = enabled;
            }
            ClientMsg::SetReadyMode { enabled } => {
                if st.is_spinning {
                    return;
                }
                if enabled && st.options.len() < 2 {
                    let err = ServerMsg::Error {
                        message: "Hazır moda geçmek için en az 2 seçenek ekleyin.".to_string(),
                    };
                    let _ = app.emit("net_event", err);
                    return;
                }
                st.ready_mode = enabled;
            }
            ClientMsg::ClearHistory => {
                st.history.clear();
            }
            ClientMsg::Spin => {
                if st.is_spinning {
                    return;
                }
                if !st.ready_mode {
                    let err = ServerMsg::Error {
                        message: "Çarkı çevirmek için önce hazır moda geçin.".to_string(),
                    };
                    let _ = app.emit("net_event", err);
                    return;
                }
                if st.options.len() < 2 {
                    let err = ServerMsg::Error {
                        message: "Çarkı çevirmek için en az 2 seçenek ekleyin.".to_string(),
                    };
                    let _ = app.emit("net_event", err);
                    return;
                }
                let mut rng = StdRng::from_entropy();
                let target_index = rng.gen_range(0..st.options.len());
                let extra_turns = rng.gen_range(6..=8);
                let stop_offset = rng.gen_range(0.16..0.84);
                let target = st.options[target_index].clone();
                let spinner_name = st
                    .users
                    .iter()
                    .find(|u| u.id == actor_id)
                    .map(|u| u.name.clone())
                    .unwrap_or_else(|| "Oyuncu".to_string());
                let spin = SpinEvent {
                    spin_id: Uuid::new_v4().to_string(),
                    target_index,
                    target_option_id: target.id,
                    target_text: target.text,
                    author_name: target.author_name,
                    author_color: target.author_color,
                    spinner_name,
                    extra_turns,
                    duration_ms: 4800,
                    stop_offset,
                    total_options: st.options.len(),
                };
                st.is_spinning = true;
                spin_to_spawn = Some((spin, st.elimination_mode));
            }
        }

        let snapshot = st.clone();
        drop(st);
        if should_persist {
            if let Some((room_id, host_user_id)) = persist_meta {
                persist_host_state(room_id, host_user_id, &snapshot);
            }
        }
        emit_state(app, tx, snapshot);
    }

    if let Some((spin, elim_mode)) = spin_to_spawn {
        emit_server_msg(app, tx, ServerMsg::SpinStart { spin: spin.clone() });

        let done_app = app.clone();
        let done_state = state.clone();
        let done_tx = tx.clone();
        let done_persist = persist_meta.map(|(r, h)| (r.to_string(), h.to_string()));
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(spin.duration_ms + 80)).await;
            let entry = HistoryEntry {
                id: Uuid::new_v4().to_string(),
                text: spin.target_text.clone(),
                author_name: spin.author_name.clone(),
                author_color: spin.author_color.clone(),
                spinner_name: spin.spinner_name.clone(),
                timestamp: Local::now().format("%H:%M").to_string(),
            };
            let mut st = done_state.lock().await;
            st.is_spinning = false;
            st.history.insert(0, entry.clone());
            if st.history.len() > 60 {
                st.history.truncate(60);
            }
            let eliminated_id = if elim_mode {
                let before = st.options.len();
                st.options.retain(|o| o.id != spin.target_option_id);
                if st.options.len() < before {
                    if st.options.len() < 2 {
                        st.ready_mode = false;
                    }
                    Some(spin.target_option_id.clone())
                } else {
                    None
                }
            } else {
                None
            };
            let snapshot = st.clone();
            drop(st);

            if let Some((room_id, host_user_id)) = done_persist {
                persist_host_state(&room_id, &host_user_id, &snapshot);
            }

            emit_server_msg(
                &done_app,
                &done_tx,
                ServerMsg::SpinFinished {
                    spin_id: spin.spin_id,
                    entry,
                    eliminated_id,
                },
            );
            emit_state(&done_app, &done_tx, snapshot);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_routes_exclude_other_peers_and_reject_duplicate_ids() {
        let mut peers = Mailboxes::new();
        let (a, mut alice) = mpsc::channel(8);
        let (b, mut bob) = mpsc::channel(8);
        let (c, mut other) = mpsc::channel(8);
        assert!(register_peer(&mut peers, "h", "a", a));
        assert!(register_peer(&mut peers, "h", "b", b));
        assert!(!register_peer(&mut peers, "h", "a", c.clone()));
        assert!(!register_peer(&mut peers, "h", "h", c.clone()));
        assert!(register_peer(&mut peers, "h", "c", c));
        let send = |to: &str, text: &str| {
            route_message(&peers, "r", "h", "a", to.into(), text.into(), |_| panic!())
        };
        for (id, body) in [("b", " "), ("b", &"x".repeat(1001)), ("a", "hi"), ("gone", "hi")] {
            assert!(send(id, body).is_err());
        }
        send("b", " hi ").unwrap();
        for rx in [&mut alice, &mut bob] {
            assert!(matches!(rx.try_recv(), Ok(ServerMsg::DirectMessage { from, to, text, .. })
                if from == "a" && to == "b" && text == "hi"));
            assert!(rx.try_recv().is_err());
        }
        assert!(other.try_recv().is_err());
    }

    fn sample_room_state() -> RoomState {
        RoomState {
            room_id: "room-xyz".to_string(),
            room_name: "Cuma Akşamı".to_string(),
            host_id: "host-a".to_string(),
            port: 45454,
            elimination_mode: true,
            ready_mode: true,
            is_spinning: true,
            offline_users: Vec::new(),
            users: vec![
                UserInfo {
                    id: "host-a".to_string(),
                    name: "Kurucu".to_string(),
                    color: "#d96b27".to_string(),
                    is_host: true,
                    bio: String::new(),
                    avatar: String::new(),
                    banner: String::new(),
                    status: Default::default(),
                    peer_ip: "26.0.0.1".to_string(),
                },
                UserInfo {
                    id: "guest-b".to_string(),
                    name: "Burak".to_string(),
                    color: "#3f7d58".to_string(),
                    is_host: false,
                    bio: "Hazırım".to_string(),
                    avatar: String::new(),
                    banner: String::new(),
                    status: Default::default(),
                    peer_ip: "26.0.0.2".to_string(),
                },
                UserInfo {
                    id: "guest-c".to_string(),
                    name: "Cem".to_string(),
                    color: "#2b6cb0".to_string(),
                    is_host: false,
                    bio: String::new(),
                    avatar: String::new(),
                    banner: String::new(),
                    status: Default::default(),
                    peer_ip: "26.0.0.3".to_string(),
                },
            ],
            options: vec![
                WheelOption {
                    id: "opt-1".to_string(),
                    text: "Valorant".to_string(),
                    author_id: "host-a".to_string(),
                    author_name: "Kurucu".to_string(),
                    author_color: "#d96b27".to_string(),
                    color_index: 0,
                },
                WheelOption {
                    id: "opt-2".to_string(),
                    text: "CS2".to_string(),
                    author_id: "guest-b".to_string(),
                    author_name: "Burak".to_string(),
                    author_color: "#3f7d58".to_string(),
                    color_index: 1,
                },
            ],
            history: vec![HistoryEntry {
                id: "hist-1".to_string(),
                text: "Minecraft".to_string(),
                author_name: "Cem".to_string(),
                author_color: "#2b6cb0".to_string(),
                spinner_name: "Kurucu".to_string(),
                timestamp: "21:30".to_string(),
            }],
        }
    }

    #[test]
    fn disconnect_and_rejoin_keep_one_member_and_refresh_profile() {
        let mut state = sample_room_state();
        let mut guest = state.users[1].clone();
        state.disconnect(&guest.id, false);
        state.disconnect(&guest.id, false);
        assert_eq!(state.users.len(), 2);
        assert_eq!(state.offline_users.len(), 1);
        let offline = &state.offline_users[0];
        assert_eq!(offline.name, guest.name);
        assert_eq!(offline.status, crate::models::Presence::Offline);
        assert!(offline.peer_ip.is_empty());
        assert!(build_migrated_room_state(&state, &guest.id).is_err());
        guest.name = "Updated".into();
        state.join(guest.clone());
        assert!(state.offline_users.is_empty());
        assert_eq!(state.users.len(), 3);
        assert_eq!(state.users.last(), Some(&guest));
        state.disconnect(&guest.id, true);
        assert_eq!(state.users.len(), 2);
        assert!(state.offline_users.is_empty());
    }

    #[test]
    fn build_migrated_room_state_promotes_new_host_and_preserves_room() {
        let prev = sample_room_state();
        let migrated = build_migrated_room_state(&prev, "guest-b").expect("migrate to guest-b");

        assert_eq!(migrated.room_id, "room-xyz");
        assert_eq!(migrated.room_name, "Cuma Akşamı");
        assert_eq!(migrated.host_id, "guest-b");
        assert_eq!(migrated.port, 45454);
        assert!(migrated.elimination_mode);
        assert!(migrated.ready_mode);
        assert!(!migrated.is_spinning);
        assert_eq!(migrated.users.len(), 1);
        assert_eq!(migrated.users[0].id, "guest-b");
        assert!(migrated.users[0].is_host);
        assert_eq!(migrated.offline_users.len(), 2);
        assert!(migrated.offline_users.iter().all(|u| !u.is_host && u.id != "guest-b"));
        assert_eq!(migrated.options.len(), 2);
        assert_eq!(migrated.history.len(), 1);
    }

    #[test]
    fn build_migrated_room_state_guards_ready_mode_and_rejects_unknown_host() {
        let mut prev = sample_room_state();
        prev.options.truncate(1);
        let migrated = build_migrated_room_state(&prev, "guest-c").expect("migrate");
        assert!(!migrated.ready_mode);

        let err = build_migrated_room_state(&prev, "missing-user").unwrap_err();
        assert!(err.contains("bulunamadı"));

        let empty_err = build_migrated_room_state(&prev, "   ").unwrap_err();
        assert!(empty_err.contains("boş"));
    }

    #[test]
    fn room_state_deserializes_legacy_payload_without_room_id_or_peer_ip() {
        let json = r##"{
            "room_name": "Eski Oda",
            "host_id": "h1",
            "port": 45454,
            "elimination_mode": false,
            "is_spinning": false,
            "users": [{
                "id": "h1",
                "name": "Host",
                "color": "#d96b27",
                "is_host": true
            }],
            "options": [],
            "history": []
        }"##;
        let parsed: RoomState = serde_json::from_str(json).expect("deserialize legacy RoomState");
        assert_eq!(parsed.room_id, "");
        assert_eq!(parsed.users[0].peer_ip, "");
        assert!(parsed.offline_users.is_empty());
    }

    #[tokio::test]
    async fn host_close_triggers_clean_state_migration_for_remaining_clients() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind test host");
        let port = listener.local_addr().unwrap().port();
        let initial_state = sample_room_state();
        let mut host_state = initial_state.clone();
        host_state.port = port;
        host_state.users.truncate(1);
        let shared = Arc::new(Mutex::new(host_state));
        let (bcast_tx, _) = broadcast::channel::<String>(32);

        let accept_state = shared.clone();
        let accept_tx = bcast_tx.clone();
        let host_task = tokio::spawn(async move {
            while let Ok((stream, peer)) = listener.accept().await {
                let peer_ip = peer.ip().to_string();
                let Ok(ws) = tokio_tungstenite::accept_async(stream).await else {
                    continue;
                };
                let conn_state = accept_state.clone();
                let conn_tx = accept_tx.clone();
                let mut conn_rx = accept_tx.subscribe();
                tokio::spawn(async move {
                    let (mut write, mut read) = ws.split();
                    loop {
                        tokio::select! {
                            msg = read.next() => {
                                match msg {
                                    Some(Ok(Message::Text(text))) => {
                                        if let Ok(ClientMsg::Join { user_id, name, color, bio, avatar, banner, status }) = serde_json::from_str::<ClientMsg>(&text) {
                                            let mut st = conn_state.lock().await;
                                            if !st.users.iter().any(|u| u.id == user_id) {
                                                st.users.push(UserInfo {
                                                    id: user_id,
                                                    name,
                                                    color,
                                                    is_host: false,
                                                    bio,
                                                    avatar,
                                                    banner,
                                                    status,
                                                    peer_ip: peer_ip.clone(),
                                                });
                                            }
                                            let json = serde_json::to_string(&ServerMsg::State { state: st.clone() }).unwrap();
                                            drop(st);
                                            let _ = conn_tx.send(json);
                                        }
                                    }
                                    _ => break,
                                }
                            }
                            bcast = conn_rx.recv() => {
                                if let Ok(json) = bcast {
                                    if write.send(Message::Text(json.into())).await.is_err() {
                                        break;
                                    }
                                } else {
                                    break;
                                }
                            }
                        }
                    }
                });
            }
        });

        let url = format!("ws://127.0.0.1:{}", port);
        let (ws_b, _) = tokio_tungstenite::connect_async(&url).await.expect("connect B");
        let (mut b_write, mut b_read) = ws_b.split();
        let join_b = serde_json::to_string(&ClientMsg::Join {
            user_id: "guest-b".to_string(),
            name: "Burak".to_string(),
            color: "#3f7d58".to_string(),
            bio: String::new(),
            avatar: String::new(),
            banner: String::new(),
            status: Default::default(),
        })
        .unwrap();
        b_write.send(Message::Text(join_b.into())).await.unwrap();

        let (ws_c, _) = tokio_tungstenite::connect_async(&url).await.expect("connect C");
        let (mut c_write, c_read) = ws_c.split();
        let join_c = serde_json::to_string(&ClientMsg::Join {
            user_id: "guest-c".to_string(),
            name: "Cem".to_string(),
            color: "#2b6cb0".to_string(),
            bio: String::new(),
            avatar: String::new(),
            banner: String::new(),
            status: Default::default(),
        })
        .unwrap();
        c_write.send(Message::Text(join_c.into())).await.unwrap();

        // Wait until both B and C observe the full 3-user RoomState with peer_ip populated.
        let mut last_state_b: Option<RoomState> = None;
        for _ in 0..10 {
            if let Ok(Some(Ok(Message::Text(text)))) =
                tokio::time::timeout(Duration::from_secs(1), b_read.next()).await
            {
                if let Ok(ServerMsg::State { state }) = serde_json::from_str::<ServerMsg>(&text) {
                    let count = state.users.len();
                    last_state_b = Some(state);
                    if count == 3 {
                        break;
                    }
                }
            }
        }
        let seen_by_b = last_state_b.expect("B received RoomState");
        assert_eq!(seen_by_b.users.len(), 3);
        assert_eq!(seen_by_b.users[1].peer_ip, "127.0.0.1");
        assert_eq!(seen_by_b.users[2].peer_ip, "127.0.0.1");

        // Simulate host closing the app abruptly!
        host_task.abort();
        drop(b_write);
        drop(c_write);
        drop(c_read);

        // First remaining client (guest-b) migrates the room state to become the new host.
        let migrated_state = build_migrated_room_state(&seen_by_b, "guest-b")
            .expect("guest-b promotes itself to host");
        assert_eq!(migrated_state.host_id, "guest-b");
        assert_eq!(migrated_state.options.len(), 2);
        assert_eq!(migrated_state.history.len(), 1);
        assert_eq!(migrated_state.room_id, "room-xyz");
    }
}
