use crate::engine::{sanitize_profile, Outcome, Room};
use crate::models::{
    ClientMsg, DiscoveredRoom, IpItem, NetworkInfo, PersistedClientSession, PersistedHostSession,
    PersistedSession, RoomState, ServerMsg, SpinEvent, UserInfo, Vault,
};
use crate::storage;
use crate::media;
pub mod transfer;
use transfer::Remote;
use futures_util::{SinkExt, StreamExt};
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

/// Everything needed to change a hosted room and tell its members.
/// Lock order is always `peers`, then `room`.
#[derive(Clone)]
struct Hub {
    app: AppHandle,
    room: Arc<Mutex<Room>>,
    peers: Arc<Mutex<Mailboxes>>,
    tokens: Arc<Mutex<HashMap<String,String>>>,
    transfers: Arc<tokio::sync::Semaphore>,
    tx: broadcast::Sender<String>,
    room_id: String,
    host_id: String,
}

impl Hub {
    async fn act(&self, actor: &str, ip: Option<&str>, msg: ClientMsg) -> Result<(), String> {
        if let ClientMsg::Music { action } = &msg {
            if action["op"] == "add" {
                if let Some(id) = action["track"]["id"]
                    .as_str()
                    .map(str::trim)
                    .filter(|id| media::valid_id(id))
                    .map(str::to_owned)
                {
                    let room_id = self.room_id.clone();
                    if actor == self.host_id {
                        tokio::task::spawn_blocking(move || media::share(&room_id, &id))
                            .await
                            .map_err(|e| e.to_string())??;
                    } else {
                        let is_shared = tokio::task::spawn_blocking(move || media::shared(&room_id, &id))
                            .await
                            .map_err(|e| e.to_string())?;
                        if !is_shared {
                            return Err("Parça henüz odaya yüklenmedi.".into());
                        }
                    }
                }
            }
        }
        let peers = self.peers.lock().await;
        let mut room = self.room.lock().await;
        if room.closed {
            return Ok(());
        }
        let out = room.apply(actor, ip, msg, now_ms())?;
        self.publish(&peers, &room, out);
        Ok(())
    }

    async fn disconnect(&self, user_id: &str, explicit_leave: bool) {
        let mut peers = self.peers.lock().await;
        peers.remove(user_id);
        let mut room = self.room.lock().await;
        if room.closed {
            return;
        }
        let out = room.disconnect(user_id, explicit_leave, now_ms());
        self.publish(&peers, &room, out);
    }

    fn persist(&self, room: &Room) {
        if let Some(mut persisted) =
            storage::host_session_from_room_state(&self.room_id, &self.host_id, &room.state)
        {
            persisted.vault = room.vault.clone();
            spawn_persist_host_session(persisted);
        }
    }

    // Each member's hidden data goes only to that member.
    fn send_private(&self, peers: &Mailboxes, room: &Room) {
        if room.state.decision.is_none() {
            return;
        }
        let _ = self.app.emit("net_event", room.private_view(&self.host_id));
        for (id, mailbox) in peers {
            let _ = mailbox.try_send(room.private_view(id));
        }
    }

    fn publish(&self, peers: &Mailboxes, room: &Room, out: Outcome) {
        if out.persist {
            self.persist(room);
        }
        emit_state(&self.app, &self.tx, room.state.clone());
        self.send_private(peers, room);
        if let Some(spin) = out.spin {
            emit_server_msg(&self.app, &self.tx, ServerMsg::SpinStart { spin: spin.clone() });
            self.finish_later(spin);
        }
        if let Some((token, delay_ms)) = out.countdown {
            self.spin_later(token, delay_ms);
        }
    }

    fn spin_later(&self, token: u64, delay_ms: u64) {
        let hub = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
            let peers = hub.peers.lock().await;
            let mut room = hub.room.lock().await;
            if let Some(out) = room.countdown_elapsed(token, now_ms()) {
                hub.publish(&peers, &room, out);
            }
        });
    }

    fn finish_later(&self, spin: SpinEvent) {
        let hub = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(spin.duration_ms + 80)).await;
            let peers = hub.peers.lock().await;
            let mut room = hub.room.lock().await;
            if room.closed {
                return;
            }
            let (entry, eliminated_id) = room.finish_spin(&spin, now_ms());
            hub.persist(&room);
            emit_server_msg(
                &hub.app,
                &hub.tx,
                ServerMsg::SpinFinished {
                    spin_id: spin.spin_id,
                    entry,
                    eliminated_id,
                },
            );
            emit_state(&hub.app, &hub.tx, room.state.clone());
            hub.send_private(&peers, &room);
        });
    }
}

pub(crate) struct HostRuntime {
    hub: Hub,
    tasks: Vec<JoinHandle<()>>,
}

type Receipts = Arc<Mutex<HashMap<String, tokio::sync::oneshot::Sender<Result<(), String>>>>>;

pub(crate) struct ClientRuntime {
    receipts: Receipts,
    remote: Arc<Mutex<Option<Remote>>>,
    tx: mpsc::UnboundedSender<Message>,
    tasks: Vec<JoinHandle<()>>,
}

pub enum ActiveSession {
    None,
    Host(HostRuntime),
    Client(ClientRuntime),
}

type ProbeTarget = Arc<Mutex<Option<(String, Arc<Mutex<Room>>)>>>;

pub struct AppNetState {
    pub session: Mutex<ActiveSession>,
    session_op: Mutex<()>,
    probe_target: ProbeTarget,
    pub discovered: Arc<Mutex<HashMap<String, DiscoveredRoom>>>,
    discovery_started: Mutex<bool>,
    client_keys: Mutex<HashMap<String, String>>,
}

impl AppNetState {
    pub fn new() -> Self {
        Self {
            session: Mutex::new(ActiveSession::None),
            session_op: Mutex::new(()),
            probe_target: Arc::new(Mutex::new(None)),
            discovered: Arc::new(Mutex::new(HashMap::new())),
            discovery_started: Mutex::new(false),
            client_keys: Mutex::new(HashMap::new()),
        }
    }

    pub async fn ensure_discovery_listener(&self, app: AppHandle) {
        let mut started = self.discovery_started.lock().await;
        if *started {
            return;
        }
        let sock = match bind_reusable_udp(DISCOVERY_PORT) {
            Ok(s) => s,
            Err(_) => return,
        };
        *started = true;
        drop(started);

        let discovered = self.discovered.clone();
        let probe_target = self.probe_target.clone();
        tokio::spawn(async move {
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
                                continue;
                            }
                        }
                        if let Ok(probe) = serde_json::from_str::<UdpProbe>(text) {
                            if probe.kind == "ennroll_discover" {
                                let target = probe_target.lock().await.clone();
                                if let Some((probe_room_id, probe_state)) = target {
                                    let net = detect_network_ips();
                                    let ip = net
                                        .radmin_ip
                                        .or_else(|| net.all_ips.first().map(|i| i.ip.clone()))
                                        .unwrap_or_default();
                                    let room = probe_state.lock().await;
                                    if !room.closed {
                                        let st = &room.state;
                                        let host_name = st
                                            .users
                                            .iter()
                                            .find(|u| u.is_host)
                                            .map(|u| u.name.clone())
                                            .unwrap_or_else(|| "Host".to_string());
                                        let beacon = UdpBeacon {
                                            kind: "ennroll_beacon".to_string(),
                                            room_id: probe_room_id,
                                            room_name: st.room_name.clone(),
                                            host_name,
                                            ip,
                                            port: st.port,
                                            user_count: st.users.len(),
                                            option_count: st.options.len(),
                                        };
                                        drop(room);
                                        if let Ok(json) = serde_json::to_string(&beacon) {
                                            let reply_addr = SocketAddr::from((src.ip(), DISCOVERY_PORT));
                                            let _ = sock.send_to(json.as_bytes(), reply_addr).await;
                                        }
                                    }
                                }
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
        *self.probe_target.lock().await = None;
        let mut session = self.session.lock().await;
        match std::mem::replace(&mut *session, ActiveSession::None) {
            ActiveSession::Host(host) => {
                // Late timers must not revive or persist a closed room.
                host.hub.room.lock().await.closed = true;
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
        let _op = self.session_op.lock().await;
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

        let [name, bio, avatar, banner] =
            sanitize_profile(&user_name, &user_bio, &user_avatar, &user_banner);
        let user_color = crate::engine::sanitize_color(&user_color);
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
                name,
                color: user_color,
                is_host: true,
                bio,
                avatar,
                banner,
                status: user_status,
                peer_ip: String::new(),
            }],
            options: Vec::new(),
            history: Vec::new(),
            permissions: Default::default(),
            rules: Default::default(),
            wheel: Vec::new(),
            repeat_relaxed: false,
            undo: None,
            music: Default::default(),
            decision: None,
        };

        self.start_host_with_state(app, room_id, host_user_id, initial_state, Vault::default())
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
        self.start_host_with_state(app, room_id, new_host_id, migrated, Vault::default())
            .await
    }

    pub async fn restore_host_session(
        &self,
        app: AppHandle,
        saved: PersistedHostSession,
    ) -> Result<(RoomState, String), String> {
        let mut initial_state = storage::room_state_from_host_session(&saved);
        initial_state.music.restore(now_ms());
        self.start_host_with_state(
            app,
            saved.room_id,
            saved.host_user_id,
            initial_state,
            saved.vault,
        )
        .await
    }

    async fn start_host_with_state(
        &self,
        app: AppHandle,
        room_id: String,
        host_user_id: String,
        initial_state: RoomState,
        vault: Vault,
    ) -> Result<(RoomState, String), String> {
        let _op = self.session_op.lock().await;
        self.stop_session(false).await;
        self.ensure_discovery_listener(app.clone()).await;

        let port = initial_state.port;
        let listen_addr = format!("0.0.0.0:{}", port);
        let listener = TcpListener::bind(&listen_addr)
            .await
            .map_err(|e| format!("Port {} açılamadı: {}", port, e))?;

        let room = Room::new(initial_state, vault, now_ms());
        let initial_state = room.state.clone();
        let first_vault = room.vault.clone();
        let (tx, _rx) = broadcast::channel::<String>(128);
        let mut tasks = Vec::new();

        // Broadcast server task
        let hub = Hub {
            app: app.clone(),
            room: Arc::new(Mutex::new(room)),
            peers: Arc::new(Mutex::new(Mailboxes::new())),
            tokens: Default::default(),
            transfers: Arc::new(tokio::sync::Semaphore::new(4)),
            tx,
            room_id: room_id.clone(),
            host_id: host_user_id.clone(),
        };
        let timer = hub.clone();
        tasks.push(tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_millis(125));
            loop {
                interval.tick().await;
                let mut room = timer.room.lock().await;
                if room.closed { break; }
                if room.state.music.tick(now_ms()) {
                    timer.persist(&room);
                    emit_state(&timer.app,&timer.tx,room.state.clone());
                }
            }
        }));
        let accept_hub = hub.clone();
        tasks.push(tokio::spawn(async move {
            let mut connections = tokio::task::JoinSet::new();
            loop {
                let (stream, peer) = match listener.accept().await {
                    Ok(accepted) => accepted,
                    Err(_) => {
                        if accept_hub.room.lock().await.closed {
                            break;
                        }
                        tokio::time::sleep(Duration::from_millis(50)).await;
                        continue;
                    }
                };
                let peer_ip = peer.ip().to_string();
                let hub = accept_hub.clone();
                while connections.try_join_next().is_some() {}
                connections.spawn(async move {
                    use tokio_tungstenite::tungstenite::handshake::server::{Request,Response};
                    let mut media_socket = false;
                    let handshake = tokio_tungstenite::accept_hdr_async(stream, |req:&Request,res:Response| {
                        media_socket = req.uri().path() == "/media";
                        Ok(res)
                    });
                    let Ok(Ok(ws_stream)) = tokio::time::timeout(Duration::from_secs(6),handshake).await else { return };
                    if media_socket {
                        let _ = tokio::time::timeout(Duration::from_secs(90),transfer::serve(&hub,ws_stream)).await;
                        return;
                    }
                    let mut conn_rx: Option<broadcast::Receiver<String>> = None;
                    let token = Uuid::new_v4().to_string();
                    let (mailbox, mut inbox) = mpsc::channel(128);
                    let (mut write, mut read) = ws_stream.split();
                    let mut user_id: Option<String> = None;
                    let mut explicit_leave = false;
                    let join_deadline = tokio::time::Instant::now() + Duration::from_secs(10);

                    loop {
                        tokio::select! {
                            _ = tokio::time::sleep_until(join_deadline), if user_id.is_none() => {
                                break;
                            }
                            msg = read.next() => {
                                match msg {
                                    Some(Ok(Message::Text(text))) => {
                                        if let Ok(client_msg) = serde_json::from_str::<ClientMsg>(&text) {
                                            if let ClientMsg::Join { user_id: uid, key, .. } = &client_msg {
                                                if user_id.is_some() {
                                                    break;
                                                }
                                                let mut peers = hub.peers.lock().await;
                                                if !hub.room.lock().await.authorize(uid, key)
                                                    || !register_peer(&mut peers, &hub.host_id, uid, mailbox.clone())
                                                {
                                                    break;
                                                }
                                                user_id = Some(uid.clone());
                                                conn_rx = Some(hub.tx.subscribe());
                                                hub.tokens.lock().await.insert(token.clone(),uid.clone());
                                                let _ = mailbox.try_send(ServerMsg::MediaSession { token:token.clone(), room:hub.room_id.clone() });
                                            }
                                            let Some(actor) = user_id.as_deref() else { break };
                                            let request = match &client_msg {
                                                ClientMsg::Music {action} => action["request"].as_str().filter(|s| s.len() == 36).map(str::to_owned),
                                                _ => None,
                                            };
                                            let result = if let ClientMsg::DirectMessage { to, text } = client_msg {
                                                route_message(&*hub.peers.lock().await, &hub.room_id, &hub.host_id, actor, to, text,
                                                    |msg| { let _ = hub.app.emit("net_event", msg); })
                                            } else {
                                                hub.act(actor, Some(peer_ip.as_str()), client_msg).await
                                            };
                                            if let Some(request) = request {
                                                let _ = mailbox.try_send(ServerMsg::MusicResult {request,error:result.err()});
                                            } else if let Err(message) = result {
                                                let _ = mailbox.try_send(ServerMsg::Error { message });
                                            }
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
                            bcast = async { conn_rx.as_mut().unwrap().recv().await }, if conn_rx.is_some() => {
                                match bcast {
                                    Ok(json) => {
                                        if write.send(Message::Text(json.into())).await.is_err() {
                                            break;
                                        }
                                    }
                                    Err(broadcast::error::RecvError::Lagged(_)) => {
                                        let st = {
                                            let room = hub.room.lock().await;
                                            conn_rx = Some(hub.tx.subscribe());
                                            room.state.clone()
                                        };
                                        if let Ok(json) = serde_json::to_string(&ServerMsg::State { state: st }) {
                                            if write.send(Message::Text(json.into())).await.is_err() {
                                                break;
                                            }
                                        }
                                    }
                                    Err(_) => break,
                                }
                            }
                        }
                    }

                    if let Some(uid) = user_id {
                        hub.tokens.lock().await.remove(&token);
                        hub.disconnect(&uid, explicit_leave).await;
                    }
                });
            }
        }));

        // UDP Beacon broadcaster & probe responder
        let beacon_state = hub.room.clone();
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
                let room = beacon_state.lock().await;
                let st = &room.state;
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
                drop(room);
                if let Ok(json) = serde_json::to_string(&beacon) {
                    for t in &targets {
                        let _ = sock.send_to(json.as_bytes(), t).await;
                    }
                }
                tokio::time::sleep(Duration::from_millis(1600)).await;
            }
        }));

        // Register active room for the shared discovery listener's probe replies
        *self.probe_target.lock().await = Some((room_id.clone(), hub.room.clone()));

        persist_host_state(&room_id, &host_user_id, &initial_state, &first_vault);

        *self.session.lock().await = ActiveSession::Host(HostRuntime { hub, tasks });
        let _ = app.emit(
            "net_event",
            ServerMsg::State {
                state: initial_state.clone(),
            },
        );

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
        let _op = self.session_op.lock().await;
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
        let saved_session = storage::load_session();
        let user_id = existing_user_id
            .filter(|s| !s.trim().is_empty())
            .or_else(|| match &saved_session {
                Some(PersistedSession::Client(saved))
                    if saved.host_ip.trim() == clean_ip
                        && saved.port == port
                        && !saved.user_id.trim().is_empty() =>
                {
                    Some(saved.user_id.clone())
                }
                _ => None,
            })
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        // Proves on rejoin that this is the same member, so hidden data stays private.
        let key = self
            .client_keys
            .lock()
            .await
            .entry(user_id.clone())
            .or_insert_with(|| match &saved_session {
                Some(PersistedSession::Client(saved))
                    if saved.user_id == user_id && !saved.key.is_empty() =>
                {
                    saved.key.clone()
                }
                _ => Uuid::new_v4().to_string(),
            })
            .clone();
        let [name, bio, avatar, banner] =
            sanitize_profile(&user_name, &user_bio, &user_avatar, &user_banner);
        let user_color = crate::engine::sanitize_color(&user_color);
        let join_msg = ClientMsg::Join {
            user_id: user_id.clone(),
            name,
            color: user_color,
            bio,
            avatar,
            banner,
            status: user_status,
            key: key.clone(),
        };
        let join_json = serde_json::to_string(&join_msg).map_err(|e| e.to_string())?;
        write
            .send(Message::Text(join_json.into()))
            .await
            .map_err(|e| e.to_string())?;

        let mut tasks = Vec::new();
        let read_app = app.clone();
        let remote = Arc::new(Mutex::new(None));
        let session_remote = remote.clone();
        let receipts = Receipts::default();
        let pending = receipts.clone();
        tasks.push(tokio::spawn(async move {
            loop {
                tokio::select! {
                    incoming = read.next() => {
                        match incoming {
                            Some(Ok(Message::Text(text))) => {
                                if let Ok(server_msg) = serde_json::from_str::<ServerMsg>(&text) {
                                    if let ServerMsg::MediaSession { token, room } = server_msg {
                                        *session_remote.lock().await = Some(Remote { url:format!("{url}/media"), token,room });
                                    } else if let ServerMsg::MusicResult { request,error } = server_msg {
                                        if let Some(reply) = pending.lock().await.remove(&request) {
                                            let _ = reply.send(error.map_or(Ok(()),Err));
                                        }
                                    } else {
                                        let _ = read_app.emit("net_event", server_msg);
                                    }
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
            key,
        }));

        let mut session = self.session.lock().await;
        *session = ActiveSession::Client(ClientRuntime { tx: out_tx, tasks, remote, receipts });

        Ok(user_id)
    }

    pub async fn send_action(&self, app: AppHandle, msg: ClientMsg) -> Result<(), String> {
        let session = self.session.lock().await;
        match &*session {
            ActiveSession::Host(host) => {
                let hub = host.hub.clone();
                drop(session);
                if let ClientMsg::DirectMessage { to, text } = msg {
                    return route_message(
                        &*hub.peers.lock().await,
                        &hub.room_id,
                        &hub.host_id,
                        &hub.host_id,
                        to,
                        text,
                        |msg| {
                            let _ = app.emit("net_event", msg);
                        },
                    );
                }
                hub.act(&hub.host_id, None, msg).await
            }
            ActiveSession::Client(client) => {
                // The library must only report success after the host accepts a change.
                if let ClientMsg::Music { mut action } = msg {
                    let tx = client.tx.clone();
                    let receipts = client.receipts.clone();
                    drop(session);
                    if !action.is_object() { return Err("Geçersiz müzik işlemi.".into()); }
                    let request = Uuid::new_v4().to_string();
                    action["request"] = request.clone().into();
                    let json = serde_json::to_string(&ClientMsg::Music {action}).map_err(|e| e.to_string())?;
                    let (sender, receiver) = tokio::sync::oneshot::channel();
                    receipts.lock().await.insert(request.clone(), sender);
                    if tx.send(Message::Text(json.into())).is_ok() {
                        if let Ok(Ok(response)) = tokio::time::timeout(Duration::from_secs(8), receiver).await {
                            return response;
                        }
                    }
                    receipts.lock().await.remove(&request);
                    return Err("Oda sahibinden müzik onayı alınamadı.".into());
                }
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

fn spawn_persist_host_session(persisted: PersistedHostSession) {
    let gen = storage::next_session_gen();
    tokio::task::spawn_blocking(move || {
        let _ = storage::save_session_if_current(&PersistedSession::Host(persisted), gen);
    });
}

fn persist_host_state(room_id: &str, host_user_id: &str, state: &RoomState, vault: &Vault) {
    if let Some(mut persisted) =
        storage::host_session_from_room_state(room_id, host_user_id, state)
    {
        persisted.vault = vault.clone();
        spawn_persist_host_session(persisted);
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

    // Both the initial event and command response must include the new host's
    // channel membership. A separate join can race the initial state snapshot.
    let mut music = prev.music.clone();
    let joined = music.channels.iter().position(|ch| ch.members.iter().any(|id| id == clean_id));
    let now = now_ms();
    for channel in &mut music.channels {
        if channel.playing {
            channel.position_ms = channel.position_ms
                .saturating_add(now.saturating_sub(channel.updated_ms)).min(43_200_000);
        }
    }
    music.restore(now);
    if let Some(index) = joined {
        music.channels[index].members.push(clean_id.to_owned());
    }
    Ok(RoomState {
        room_id,
        music,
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
        permissions: prev.permissions,
        rules: prev.rules,
        wheel: prev.wheel.clone(),
        repeat_relaxed: prev.repeat_relaxed,
        undo: None,
        // Secrets stayed on the old host, so tell members what was lost.
        decision: prev.decision.clone().map(|mut decision| {
            use crate::models::Phase;
            if decision.phase == Phase::Suggest && decision.suggestion_count > 0 {
                decision.notice = "Kurucu değişti; gizli öneriler sıfırlandı.".into();
            } else if matches!(decision.phase, Phase::Veto | Phase::Countdown) {
                decision.notice = "Kurucu değişti; vetolar sıfırlandı.".into();
            }
            decision
        }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{HistoryEntry, WheelOption};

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
                    ..Default::default()
                },
                WheelOption {
                    id: "opt-2".to_string(),
                    text: "CS2".to_string(),
                    author_id: "guest-b".to_string(),
                    author_name: "Burak".to_string(),
                    author_color: "#3f7d58".to_string(),
                    color_index: 1,
                    ..Default::default()
                },
            ],
            permissions: Default::default(),
            rules: Default::default(),
            wheel: Vec::new(),
            repeat_relaxed: false,
            undo: None,
            music: Default::default(),
            decision: None,
            history: vec![HistoryEntry {
                at_ms: 0,
                outcome: Default::default(),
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
    fn rejoin_with_new_id_and_same_name_replaces_offline_entry() {
        let mut state = sample_room_state();
        let guest = state.users[1].clone();
        state.disconnect(&guest.id, false);
        assert_eq!(state.offline_users.len(), 1);

        let mut rejoined = guest.clone();
        rejoined.id = "guest-b-new".into();
        rejoined.name = format!("  {}  ", guest.name.to_uppercase());
        state.join(rejoined.clone());
        assert!(state.offline_users.is_empty());
        assert_eq!(state.users.len(), 3);
        assert_eq!(state.users.last(), Some(&rejoined));

        state.disconnect(&rejoined.id, false);
        assert_eq!(state.offline_users.len(), 1);
        assert_eq!(state.offline_users[0].id, "guest-b-new");
    }

    #[test]
    fn dedupe_offline_users_and_offline_except_remove_duplicates() {
        let mut state = sample_room_state();
        let mut dup_online_name = state.users[1].clone();
        dup_online_name.id = "guest-b-old".into();
        dup_online_name.name = "  burak ".into();
        dup_online_name.status = crate::models::Presence::Offline;

        let mut dup_offline_a = state.users[2].clone();
        dup_offline_a.id = "guest-c-old-1".into();
        dup_offline_a.status = crate::models::Presence::Offline;
        let mut dup_offline_b = dup_offline_a.clone();
        dup_offline_b.id = "guest-c-old-2".into();
        dup_offline_b.name = "CEM".into();

        state.users.remove(2); // Cem is only offline now
        state.offline_users = vec![dup_online_name, dup_offline_a.clone(), dup_offline_b];
        state.dedupe_offline_users();
        assert_eq!(state.offline_users.len(), 1);
        assert_eq!(state.offline_users[0].id, "guest-c-old-1");

        // Also test offline_except deduplicates when users and offline_users overlap.
        let mut overlap = state.users[1].clone();
        overlap.id = "guest-b-stale".into();
        state.offline_users.push(overlap);
        let excepted = state.offline_except("host-a");
        assert_eq!(excepted.len(), 2);
        assert_eq!(excepted[0].id, "guest-b");
        assert_eq!(excepted[1].id, "guest-c-old-1");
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
    fn migration_preserves_only_the_promoted_listeners_channel() {
        let mut prev = sample_room_state();
        let channel = &mut prev.music.channels[0];
        channel.members = vec![prev.host_id.clone(), "guest-b".into()];
        channel.queue = vec!["yt:M7lc1UVf-VE".into()];
        channel.playing = true;
        channel.position_ms = 300;
        channel.updated_ms = now_ms() - 2_000;
        let next = build_migrated_room_state(&prev, "guest-b").unwrap();
        let restored = &next.music.channels[0];
        assert_eq!(restored.members, ["guest-b"]);
        assert!(!restored.playing);
        assert!(restored.position_ms >= 2300);
        assert_eq!(restored.queue, prev.music.channels[0].queue);
        let outside = build_migrated_room_state(&prev, "guest-c").unwrap();
        assert!(outside.music.channels[0].members.is_empty());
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
                                        if let Ok(ClientMsg::Join { user_id, name, color, bio, avatar, banner, status, .. }) = serde_json::from_str::<ClientMsg>(&text) {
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
            key: String::new(),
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
            key: String::new(),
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
