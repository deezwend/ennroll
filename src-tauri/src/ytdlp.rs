//! Fetches YouTube audio with yt-dlp into the local media cache.
//! Each listener downloads for itself; these files are never sent to room members.
use crate::media;
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{Mutex, Semaphore};

const RELEASES: &str = "https://github.com/yt-dlp/yt-dlp/releases";
const DENO_URL: &str =
    "https://github.com/denoland/deno/releases/download/v2.9.9/deno-x86_64-pc-windows-msvc.zip";
const DENO_SHA256: &str = "efdeb5d780faba02b4af2dddaaae6b360c188f97f0e43774df56e0240b7aeade";
const DENO_EXE: &str = "deno-2.9.9.exe";
const MAX_TOOL_BYTES: u64 = 120 * 1024 * 1024;
const UPDATE_EVERY: Duration = Duration::from_secs(24 * 60 * 60);
const FORCE_EVERY: Duration = Duration::from_secs(10 * 60);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(8 * 60);
const SETUP_ERROR: &str =
    "YouTube için gereken araçlar indirilemedi. İnternet bağlantını kontrol et.";

static TOOLS: Mutex<()> = Mutex::const_new(());
static SLOTS: Semaphore = Semaphore::const_new(3);
static ACTIVE: OnceLock<StdMutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();

/// Returns the video id of a `yt:` track, only in the exact form YouTube uses.
pub fn video_id(track: &str) -> Option<&str> {
    track.strip_prefix("yt:").filter(|v| {
        v.len() == 11
            && v.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    })
}

#[tauri::command]
pub async fn youtube_info(id: String) -> Result<Value, String> {
    let video = video_id(&id).ok_or("Geçersiz YouTube kimliği.")?;
    let url = format!(
        "https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v={video}"
    );
    let info: Value = http()?
        .get(url)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "Video bilgisi alınamadı.")?
        .json()
        .await
        .map_err(|_| "Video bilgisi okunamadı.")?;
    let author = info["author_name"].as_str().unwrap_or_default();
    Ok(json!({
        "title": info["title"].as_str().unwrap_or_default(),
        "artist": author.strip_suffix(" - Topic").unwrap_or(author),
    }))
}

struct ActiveGuard {
    video: String,
    lock: Option<Arc<Mutex<()>>>,
}

impl ActiveGuard {
    fn acquire(video: &str) -> Result<Self, String> {
        let lock = lock_for(video)?;
        Ok(Self {
            video: video.to_string(),
            lock: Some(lock),
        })
    }

    fn lock(&self) -> Arc<Mutex<()>> {
        self.lock.as_ref().expect("active guard holds lock").clone()
    }
}

impl Drop for ActiveGuard {
    fn drop(&mut self) {
        if let Some(lock) = self.lock.take() {
            release_lock(&self.video, lock);
        }
    }
}

/// Cached audio of a video; downloads it once when it is missing.
pub async fn audio(app: &AppHandle, track: &str, host: bool) -> Result<Vec<u8>, String> {
    let video = video_id(track)
        .ok_or("Geçersiz YouTube kimliği.")?
        .to_string();
    if let Some(data) = cached(&video).await {
        return Ok(data);
    }
    let guard = ActiveGuard::acquire(&video)?;
    let mutex = guard.lock();
    let result = {
        let _single = mutex.lock().await;
        match cached(&video).await {
            Some(data) => Ok(data),
            None => fetch(app, track, &video, host, false)
                .await
                .and_then(|opt| opt.ok_or_else(|| Failure::TooLarge.message().to_string())),
        }
    };
    drop(mutex);
    drop(guard);
    progress(app, track, "done", 0);
    result
}

/// Ensures a video is in the local cache without returning its bytes.
/// Returns `false` when `early` skips a video longer than 15 minutes.
pub async fn prepare(
    app: &AppHandle,
    track: &str,
    host: bool,
    early: bool,
) -> Result<bool, String> {
    let video = video_id(track)
        .ok_or("Geçersiz YouTube kimliği.")?
        .to_string();
    if is_cached(&video).await {
        return Ok(true);
    }
    let guard = ActiveGuard::acquire(&video)?;
    let mutex = guard.lock();
    let result = {
        let _single = mutex.lock().await;
        if is_cached(&video).await {
            Ok(true)
        } else {
            fetch(app, track, &video, host, early)
                .await
                .map(|opt| opt.is_some())
        }
    };
    drop(mutex);
    drop(guard);
    progress(app, track, "done", 0);
    result
}

/// Installs or updates yt-dlp and Deno ahead of playback.
pub async fn prepare_tools(app: &AppHandle) -> Result<(), String> {
    tools(app, "", false).await.map(|_| ())
}

fn lock_for(video: &str) -> Result<Arc<Mutex<()>>, String> {
    Ok(ACTIVE
        .get_or_init(Default::default)
        .lock()
        .map_err(|e| e.to_string())?
        .entry(video.to_string())
        .or_default()
        .clone())
}

fn release_lock(video: &str, lock: Arc<Mutex<()>>) {
    if let Ok(mut active) = ACTIVE.get_or_init(Default::default).lock() {
        // The map and this call hold the last two references.
        if Arc::strong_count(&lock) <= 2 {
            active.remove(video);
        }
    }
}

async fn is_cached(video: &str) -> bool {
    let video = video.to_string();
    tokio::task::spawn_blocking(move || media::has_youtube(&video))
        .await
        .unwrap_or(false)
}

async fn cached(video: &str) -> Option<Vec<u8>> {
    let video = video.to_string();
    tokio::task::spawn_blocking(move || media::read_youtube(&video))
        .await
        .ok()?
}

fn progress(app: &AppHandle, track: &str, phase: &str, percent: u64) {
    let _ = app.emit(
        "youtube_progress",
        json!({ "id": track, "phase": phase, "percent": percent }),
    );
}

async fn fetch(
    app: &AppHandle,
    track: &str,
    video: &str,
    host: bool,
    early: bool,
) -> Result<Option<Vec<u8>>, String> {
    let _slot = SLOTS.acquire().await.map_err(|e| e.to_string())?;
    let mut tools = tools(app, track, false).await?;
    let mut result = run(app, track, video, &tools, early).await;
    if matches!(result, Err(Failure::Extractor)) {
        // YouTube changes often break old extractors, so retry once if a newer one exists.
        let newer = self::tools(app, track, true).await?;
        if newer.ytdlp != tools.ytdlp {
            tools = newer;
            result = run(app, track, video, &tools, early).await;
        }
    }
    let data = match result {
        Ok(data) => data,
        Err(Failure::Skipped) => return Ok(None),
        Err(e) => return Err(e.message().to_string()),
    };
    let video = video.to_string();
    tokio::task::spawn_blocking(move || {
        media::put_youtube(&video, &data, host)?;
        Ok(Some(data))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn match_filter(early: bool) -> &'static str {
    if early {
        "!is_live & duration<=900"
    } else {
        "!is_live"
    }
}

fn missing_output_failure(early: bool, output: &str) -> Failure {
    let lower = output.to_lowercase();
    if lower.contains("live event will begin")
        || lower.contains("premieres in")
        || lower.contains("is live")
        || (lower.contains("is_live") && (!early || !lower.contains("duration")))
    {
        return Failure::Live;
    }
    if lower.contains("max-filesize") {
        return Failure::TooLarge;
    }
    if early {
        Failure::Skipped
    } else {
        Failure::TooLarge
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Failure {
    Private,
    Age,
    Bot,
    Region,
    Live,
    Gone,
    TooLarge,
    Skipped,
    Network,
    Timeout,
    Extractor,
}

impl Failure {
    fn message(self) -> &'static str {
        match self {
            Self::Private => "Bu video özel veya üyelere açık, indirilemiyor.",
            Self::Age => "Yaş sınırı olan videolar açılamıyor.",
            Self::Bot => {
                "YouTube bu bağlantıdan indirmeyi geçici olarak engelledi. Daha sonra dene."
            }
            Self::Region => "Bu video bulunduğun ülkede açılmıyor.",
            Self::Live => "Canlı yayınlar çalınamıyor.",
            Self::Gone => "Bu YouTube videosu kaldırılmış veya kullanılamıyor.",
            Self::TooLarge => "Bu videonun sesi 100 MiB sınırını aşıyor.",
            Self::Skipped => "Bu video ön indirme için çok uzun.",
            Self::Network => "YouTube'a bağlanılamadı. İnternet bağlantını kontrol et.",
            Self::Timeout => "YouTube indirmesi çok uzun sürdü.",
            Self::Extractor => "YouTube sesi alınamadı.",
        }
    }
}

fn classify(stderr: &str) -> Failure {
    let text = stderr.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| text.contains(w));
    if has(&[
        "confirm your age",
        "age-restricted",
        "inappropriate for some users",
    ]) {
        Failure::Age
    } else if has(&["not a bot", "http error 429", "rate-limited"]) {
        Failure::Bot
    } else if has(&[
        "private video",
        "members-only",
        "join this channel",
        "requires payment",
    ]) {
        Failure::Private
    } else if has(&["in your country", "geo restriction", "geo-restricted"]) {
        Failure::Region
    } else if has(&["live event will begin", "premieres in", "is live"]) {
        Failure::Live
    } else if has(&[
        "getaddrinfo",
        "timed out",
        "connection refused",
        "connection reset",
        "unreachable",
    ]) {
        Failure::Network
    } else if has(&[
        "video unavailable",
        "has been removed",
        "been terminated",
        "no longer available",
    ]) {
        Failure::Gone
    } else {
        Failure::Extractor
    }
}

/// Parses a `P:<done>:<total>` progress line.
fn parse_progress(line: &str) -> Option<u64> {
    let (done, total) = line.trim().strip_prefix("P:")?.split_once(':')?;
    let done: f64 = done.parse().ok()?;
    let total: f64 = total.parse().ok()?;
    (total > 0.0).then(|| (done / total * 100.0).clamp(0.0, 100.0) as u64)
}

async fn run(
    app: &AppHandle,
    track: &str,
    video: &str,
    tools: &Tools,
    early: bool,
) -> Result<Vec<u8>, Failure> {
    let dir = tools.dir.join(format!("tmp-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|_| Failure::Extractor)?;
    let result = run_in(app, track, video, tools, &dir, early).await;
    // Windows keeps files busy for a moment after their process ends.
    for _ in 0..20 {
        if tokio::fs::remove_dir_all(&dir).await.is_ok() || !dir.exists() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    result
}

async fn run_in(
    app: &AppHandle,
    track: &str,
    video: &str,
    tools: &Tools,
    dir: &Path,
    early: bool,
) -> Result<Vec<u8>, Failure> {
    progress(app, track, "prepare", 0);
    let mut command = Command::new(&tools.ytdlp);
    command
        .args([
            "--ignore-config",
            "--no-plugin-dirs",
            "--no-playlist",
            "--encoding",
            "utf-8",
        ])
        .arg("--no-js-runtimes")
        .arg("--js-runtimes")
        .arg(format!("deno:{}", tools.deno.display()))
        .arg("--cache-dir")
        .arg(tools.dir.join("cache"))
        .args(["--match-filters", match_filter(early), "--max-filesize", "100M"])
        // Plain audio files that WebView2 plays as they are, so FFmpeg is not needed.
        .args([
            "-f",
            "ba[ext=m4a][protocol^=http]/ba[ext=webm][protocol^=http]",
        ])
        .args(["--fixup", "never", "--no-mtime", "--no-part"])
        .args(["--socket-timeout", "20", "--retries", "3"])
        .args(["--quiet", "--progress", "--newline", "--progress-template"])
        .arg("download:P:%(progress.downloaded_bytes)s:%(progress.total_bytes)s")
        .arg("-o")
        .arg(dir.join("audio.%(ext)s"))
        .arg("--")
        .arg(format!("https://www.youtube.com/watch?v={video}"))
        .current_dir(&tools.dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

    let mut child = command.spawn().map_err(|_| Failure::Extractor)?;
    #[cfg(windows)]
    let _job = job::Job::holding(&child);
    let stdout = child.stdout.take().ok_or(Failure::Extractor)?;
    let mut stderr = child.stderr.take().ok_or(Failure::Extractor)?;
    let report = async {
        let mut lines = BufReader::new(stdout).lines();
        let mut last = None;
        let mut notes = String::new();
        while let Ok(Some(line)) = lines.next_line().await {
            let percent = parse_progress(&line);
            if percent.is_some() {
                if percent != last {
                    last = percent;
                    progress(app, track, "download", percent.unwrap_or(0));
                }
            } else if notes.len() < 4096 {
                notes.push_str(&line);
                notes.push('\n');
            }
        }
        notes
    };
    let errors = async {
        let mut bytes = Vec::new();
        let _ = stderr.read_to_end(&mut bytes).await;
        String::from_utf8_lossy(&bytes).into_owned()
    };
    let (stdout_notes, errors, status) = tokio::time::timeout(DOWNLOAD_TIMEOUT, async {
        tokio::join!(report, errors, child.wait())
    })
    .await
    .map_err(|_| Failure::Timeout)?;
    if !status.map(|s| s.success()).unwrap_or(false) {
        eprintln!("yt-dlp {video}: {}", errors.trim());
        return Err(classify(&errors));
    }
    for name in ["audio.m4a", "audio.webm"] {
        if let Ok(data) = tokio::fs::read(dir.join(name)).await {
            return Ok(data);
        }
    }
    // Filters end with success and no file.
    let combined = format!("{stdout_notes}\n{errors}");
    Err(missing_output_failure(early, &combined))
}

struct Tools {
    dir: PathBuf,
    ytdlp: PathBuf,
    deno: PathBuf,
}

fn http() -> Result<Client, String> {
    Client::builder()
        .user_agent("Ennroll")
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())
}

fn age(path: &Path) -> Duration {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .unwrap_or(Duration::MAX)
}

fn parse_version_parts(path_or_ver: &str) -> Option<Vec<u64>> {
    let raw = path_or_ver
        .strip_prefix("yt-dlp-")
        .and_then(|s| s.strip_suffix(".exe"))
        .unwrap_or(path_or_ver);
    if !valid_version(raw) {
        return None;
    }
    raw.split('.').map(|part| part.parse::<u64>().ok()).collect()
}

fn path_version(path: &Path) -> Option<Vec<u64>> {
    let name = path.file_name()?.to_str()?;
    if !name.starts_with("yt-dlp-") || !name.ends_with(".exe") {
        return None;
    }
    parse_version_parts(name)
}

/// Newest installed yt-dlp, compared numerically so 4-part hotfix releases sort above 3-part ones.
fn installed(dir: &Path) -> Option<PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter_map(|p| path_version(&p).map(|v| (v, p)))
        .max_by(|(a, _), (b, _)| a.cmp(b))
        .map(|(_, p)| p)
}

/// Removes downloads that a crash or a forced exit left behind.
fn remove_stale(dir: &Path) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if entry.file_name().to_string_lossy().starts_with("tmp-")
            && age(&path) > DOWNLOAD_TIMEOUT * 2
        {
            let _ = std::fs::remove_dir_all(path);
        }
    }
}

fn valid_version(v: &str) -> bool {
    (8..=20).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_digit() || b == b'.')
}

fn checksum_for(list: &str, name: &str) -> Option<String> {
    list.lines().find_map(|line| {
        let (hash, file) = line.split_once(char::is_whitespace)?;
        (file.trim().trim_start_matches('*') == name && media::valid_id(hash))
            .then(|| hash.to_string())
    })
}

async fn tools(app: &AppHandle, track: &str, force: bool) -> Result<Tools, String> {
    let _guard = TOOLS.lock().await;
    let dir = media::tools_dir()?;
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|_| SETUP_ERROR)?;

    remove_stale(&dir);

    let deno = dir.join(DENO_EXE);
    if !deno.is_file() {
        install_deno(app, track, &dir, &deno).await.map_err(|e| {
            eprintln!("deno setup: {e}");
            SETUP_ERROR
        })?;
    }

    let checked = dir.join("checked");
    let current = installed(&dir);
    let due = age(&checked) > if force { FORCE_EVERY } else { UPDATE_EVERY };
    if current.is_none() || due {
        match update_ytdlp(app, track, &dir, current.as_deref()).await {
            Ok(()) => {
                let _ = tokio::fs::write(&checked, b"").await;
            }
            // An older copy still works in most cases, for example when GitHub is down.
            Err(e) => {
                eprintln!("yt-dlp update: {e}");
                if current.is_none() {
                    return Err(SETUP_ERROR.into());
                }
            }
        }
    }
    let ytdlp = installed(&dir).ok_or(SETUP_ERROR)?;
    Ok(Tools { dir, ytdlp, deno })
}

async fn update_ytdlp(
    app: &AppHandle,
    track: &str,
    dir: &Path,
    current: Option<&Path>,
) -> Result<(), String> {
    let client = http()?;
    let latest = client
        .get(format!("{RELEASES}/latest"))
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?;
    let version = latest
        .url()
        .path_segments()
        .and_then(|mut s| s.next_back())
        .filter(|v| valid_version(v))
        .ok_or("unexpected release address")?
        .to_string();
    let target = dir.join(format!("yt-dlp-{version}.exe"));
    let target_ver = parse_version_parts(&version);
    if let (Some(cur_ver), Some(tgt_ver)) = (current.and_then(path_version), target_ver.as_ref()) {
        if &cur_ver >= tgt_ver {
            return Ok(());
        }
    }
    let base = format!("{RELEASES}/download/{version}");
    let sums = client
        .get(format!("{base}/SHA2-256SUMS"))
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    let hash = checksum_for(&sums, "yt-dlp.exe").ok_or("checksum missing")?;
    let part = dir.join("yt-dlp.part");
    download_tool(
        app,
        track,
        &client,
        &format!("{base}/yt-dlp.exe"),
        &hash,
        &part,
    )
    .await?;
    if let Err(e) = tokio::fs::rename(&part, &target).await {
        let _ = tokio::fs::remove_file(&part).await;
        return Err(e.to_string());
    }
    if let Some(old) = current {
        // Fails harmlessly while another download still runs the old copy.
        let _ = tokio::fs::remove_file(old).await;
    }
    Ok(())
}

async fn install_deno(
    app: &AppHandle,
    track: &str,
    dir: &Path,
    target: &Path,
) -> Result<(), String> {
    let zip = dir.join("deno.part");
    download_tool(app, track, &http()?, DENO_URL, DENO_SHA256, &zip).await?;
    let out = dir.join("deno-unpack");
    let extract = async {
        tokio::fs::create_dir_all(&out)
            .await
            .map_err(|e| e.to_string())?;
        // Windows ships bsdtar, which reads zip archives.
        let root = std::env::var_os("SystemRoot").ok_or("SystemRoot is not set")?;
        let mut command = Command::new(PathBuf::from(root).join("System32").join("tar.exe"));
        command
            .arg("-xf")
            .arg(&zip)
            .arg("-C")
            .arg(&out)
            .arg("deno.exe")
            .stdin(Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000);
        let done = tokio::time::timeout(Duration::from_secs(90), command.output())
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        if !done.status.success() {
            return Err(String::from_utf8_lossy(&done.stderr).into_owned());
        }
        tokio::fs::rename(out.join("deno.exe"), target)
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    .await;
    let _ = tokio::fs::remove_dir_all(&out).await;
    let _ = tokio::fs::remove_file(&zip).await;
    extract
}

/// Streams a tool to disk and keeps it only if its SHA-256 matches.
async fn download_tool(
    app: &AppHandle,
    track: &str,
    client: &Client,
    url: &str,
    hash: &str,
    target: &Path,
) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    progress(app, track, "setup", 0);
    let download = async {
        let mut response = client
            .get(url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| e.to_string())?;
        let total = response.content_length().unwrap_or(0);
        let mut file = tokio::fs::File::create(target)
            .await
            .map_err(|e| e.to_string())?;
        let mut digest = Sha256::new();
        let (mut size, mut last) = (0u64, 0);
        while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
            size += chunk.len() as u64;
            if size > MAX_TOOL_BYTES {
                return Err("tool is too large".into());
            }
            digest.update(&chunk);
            file.write_all(&chunk).await.map_err(|e| e.to_string())?;
            let percent = (size * 100).checked_div(total).unwrap_or(0);
            if percent != last {
                last = percent;
                progress(app, track, "setup", percent);
            }
        }
        file.sync_all().await.map_err(|e| e.to_string())?;
        drop(file);
        let actual: String = digest
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if actual != hash {
            return Err("checksum mismatch".into());
        }
        Ok(())
    }
    .await;
    if download.is_err() {
        let _ = tokio::fs::remove_file(target).await;
    }
    download
}

/// yt-dlp.exe unpacks itself into a second process. A job object makes sure both
/// end on a timeout and when Ennroll closes.
#[cfg(windows)]
mod job {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    pub struct Job(HANDLE);
    // A job handle may be used and closed from any thread.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        pub fn holding(child: &tokio::process::Child) -> Option<Self> {
            let process = child.raw_handle()?;
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return None;
                }
                let job = Self(handle);
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    std::ptr::from_ref(&info).cast(),
                    std::mem::size_of_val(&info) as u32,
                ) != 0
                    && AssignProcessToJobObject(handle, process as HANDLE) != 0;
                ok.then_some(job)
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.0) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_exact_video_ids() {
        assert_eq!(video_id("yt:dQw4w9WgXcQ"), Some("dQw4w9WgXcQ"));
        assert_eq!(video_id("yt:-_w4w9WgXcQ"), Some("-_w4w9WgXcQ"));
        for bad in [
            "dQw4w9WgXcQ",
            "yt:short",
            "yt:dQw4w9WgXcQx",
            "yt:../../../ab",
            "yt:dQw4w9WgX&Q",
        ] {
            assert_eq!(video_id(bad), None, "{bad}");
        }
    }

    #[test]
    fn reads_progress_lines() {
        assert_eq!(parse_progress("P:50:200"), Some(25));
        assert_eq!(parse_progress("P:200:200\r"), Some(100));
        assert_eq!(parse_progress("P:200:NA"), None);
        assert_eq!(parse_progress("P:0:0"), None);
        assert_eq!(parse_progress("[download] 5%"), None);
    }

    #[test]
    fn finds_the_exact_checksum_entry() {
        let a = "a".repeat(64);
        let b = "b".repeat(64);
        let list = format!("{a}  yt-dlp\n{b}  yt-dlp.exe\n{a}  yt-dlp_x86.exe\n");
        assert_eq!(checksum_for(&list, "yt-dlp.exe"), Some(b));
        assert_eq!(checksum_for("bad  yt-dlp.exe", "yt-dlp.exe"), None);
    }

    #[test]
    fn rejects_unsafe_versions() {
        assert!(valid_version("2026.12.12"));
        assert!(valid_version("2026.12.12.1234"));
        for bad in ["latest", "../../2026", "2026", ""] {
            assert!(!valid_version(bad), "{bad}");
        }
    }

    #[test]
    fn uses_duration_filter_only_for_early_prepare() {
        assert_eq!(match_filter(false), "!is_live");
        assert_eq!(match_filter(true), "!is_live & duration<=900");
        assert_eq!(missing_output_failure(false, ""), Failure::TooLarge);
        assert_eq!(missing_output_failure(true, ""), Failure::Skipped);
        assert_eq!(
            missing_output_failure(false, "[info] x: does not pass filter (!is_live), skipping"),
            Failure::Live
        );
        assert_eq!(
            missing_output_failure(true, "[info] x: does not pass filter (!is_live), skipping"),
            Failure::Live
        );
    }

    #[test]
    fn compares_four_part_versions_numerically() {
        let dir = std::env::temp_dir().join(format!("ennroll-ytdlp-ver-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let old = dir.join("yt-dlp-2026.12.12.exe");
        let hotfix = dir.join("yt-dlp-2026.12.12.1.exe");
        std::fs::write(&old, b"").unwrap();
        std::fs::write(&hotfix, b"").unwrap();
        assert_eq!(installed(&dir), Some(hotfix.clone()));
        assert!(parse_version_parts("2026.12.12.1") > parse_version_parts("2026.12.12"));
        assert!(parse_version_parts("2026.12.13") > parse_version_parts("2026.12.12.999"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn active_guard_removes_entry_on_drop() {
        let key = format!("test-{}", uuid::Uuid::new_v4());
        let guard = ActiveGuard::acquire(&key).unwrap();
        let mutex = guard.lock();
        assert!(ACTIVE.get().unwrap().lock().unwrap().contains_key(&key));
        drop(mutex);
        drop(guard);
        assert!(!ACTIVE.get().unwrap().lock().unwrap().contains_key(&key));
    }

    #[test]
    fn explains_common_failures() {
        for (text, want) in [
            (
                "ERROR: [youtube] x: Private video. Sign in",
                Failure::Private,
            ),
            ("Sign in to confirm your age", Failure::Age),
            ("Sign in to confirm you’re not a bot", Failure::Bot),
            ("Video unavailable", Failure::Gone),
            (
                "The uploader has not made this video available in your country",
                Failure::Region,
            ),
            ("[Errno 11001] getaddrinfo failed", Failure::Network),
            ("Requested format is not available", Failure::Extractor),
        ] {
            assert_eq!(classify(text), want, "{text}");
        }
    }
}
