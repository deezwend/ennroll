use futures_util::StreamExt;
use reqwest::header::{ACCEPT, USER_AGENT};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::Duration;
use std::sync::OnceLock;
use tokio::io::AsyncWriteExt;

static LAST_UPDATE_CHECK: OnceLock<std::sync::Mutex<Option<UpdateCheckResult>>> = OnceLock::new();

pub fn record_checked_update(result: &UpdateCheckResult) {
    if let Ok(mut slot) = LAST_UPDATE_CHECK.get_or_init(|| std::sync::Mutex::new(None)).lock() {
        *slot = Some(result.clone());
    }
}

pub fn get_checked_update() -> Option<UpdateCheckResult> {
    LAST_UPDATE_CHECK
        .get_or_init(|| std::sync::Mutex::new(None))
        .lock()
        .ok()
        .and_then(|slot| slot.clone())
}

pub const DEFAULT_RELEASE_API_URL: &str =
    "https://api.github.com/repos/deezwend/ennroll/releases/latest";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_name: Option<String>,
    pub release_notes: String,
    pub published_at: Option<String>,
    pub html_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadResult {
    pub file_path: String,
    pub bytes_written: u64,
    pub sha256: String,
    pub verified: bool,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    published_at: Option<String>,
    html_url: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    size: Option<u64>,
    digest: Option<String>,
}

pub fn current_app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

// Keep the SemVer tag for comparison, but show numeric Windows revisions as a fourth part.
pub fn display_version(version: &str) -> String {
    if let Some((base, revision)) = version.split_once('+') {
        if !revision.is_empty() && revision.bytes().all(|b| b.is_ascii_digit()) {
            return format!("{base}.{revision}");
        }
    }
    version.to_string()
}

pub fn parse_version(raw: &str) -> Option<Version> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    Version::parse(stripped).ok()
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_version(current), parse_version(candidate)) {
        (Some(cur), Some(cand)) => cand > cur,
        _ => false,
    }
}

pub fn normalize_sha256_digest(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let hex_part = trimmed
        .strip_prefix("sha256:")
        .or_else(|| trimmed.strip_prefix("SHA256:"))
        .unwrap_or(trimmed);
    if hex_part.len() == 64 && hex_part.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(hex_part.to_ascii_lowercase())
    } else {
        None
    }
}

fn bytes_to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

fn pick_installer_asset(assets: &[GithubAsset]) -> Option<&GithubAsset> {
    let eligible: Vec<&GithubAsset> = assets
        .iter()
        .filter(|a| {
            let lower = a.name.to_ascii_lowercase();
            !lower.ends_with(".sig") && !lower.ends_with(".sha256")
        })
        .collect();

    if let Some(a) = eligible.iter().find(|a| {
        let lower = a.name.to_ascii_lowercase();
        lower.ends_with(".exe") && lower.contains("setup")
    }) {
        return Some(a);
    }

    if let Some(a) = eligible
        .iter()
        .find(|a| a.name.to_ascii_lowercase().ends_with(".exe"))
    {
        return Some(a);
    }

    eligible
        .iter()
        .find(|a| a.name.to_ascii_lowercase().ends_with(".msi"))
        .copied()
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP istemcisi oluşturulamadı: {}", e))
}

pub fn validate_release_download_url(raw: &str) -> Result<(), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.chars().any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
        return Err("Geçersiz güncelleme indirme bağlantısı".to_string());
    }
    let rest = trimmed
        .strip_prefix("https://")
        .ok_or_else(|| "Güncelleme indirme bağlantısı HTTPS olmalıdır".to_string())?;
    let (authority, path_and_more) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => return Err("Geçersiz güncelleme indirme yolu".to_string()),
    };
    if authority.contains('@') || authority.is_empty() {
        return Err("Geçersiz güncelleme sunucu adresi".to_string());
    }
    let host = match authority.split_once(':') {
        Some((h, "443")) => h,
        Some(_) => return Err("Güncelleme bağlantısı yalnızca standart HTTPS portunu kullanabilir".to_string()),
        None => authority,
    };
    let host_lower = host.to_ascii_lowercase();
    let path = path_and_more.split(['?', '#']).next().unwrap_or("");
    let allowed = host_lower == "github.com"
        && path.starts_with("/deezwend/ennroll/releases/download/")
        && !path.contains("..");
    if !allowed {
        return Err("Güncelleme bağlantısı resmi GitHub sürüm adresinden gelmiyor".to_string());
    }
    Ok(())
}

pub fn is_supported_installer_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    lower.ends_with(".exe") || lower.ends_with(".msi")
}

fn build_download_client(strict_https: bool) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder().timeout(Duration::from_secs(300));
    if strict_https {
        builder = builder.redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 10 {
                return attempt.error("Çok fazla yönlendirme");
            }
            let url = attempt.url();
            if url.scheme() != "https" {
                return attempt.error("Güvenli olmayan yönlendirme engellendi");
            }
            let Some(host) = url.host_str().map(|h| h.to_ascii_lowercase()) else {
                return attempt.error("Geçersiz yönlendirme adresi");
            };
            let allowed = if host == "github.com" {
                url.path().starts_with("/deezwend/ennroll/releases/")
            } else {
                host == "objects.githubusercontent.com"
                    || host == "release-assets.githubusercontent.com"
            };
            if !allowed {
                return attempt.error("İzin verilmeyen yönlendirme sunucusu");
            }
            attempt.follow()
        }));
    }
    builder
        .build()
        .map_err(|e| format!("İndirme istemcisi oluşturulamadı: {}", e))
}

pub async fn check_for_updates_from(
    api_url: &str,
    current_version: &str,
) -> Result<UpdateCheckResult, String> {
    let client = build_http_client()?;
    let resp = client
        .get(api_url)
        .header(ACCEPT, "application/vnd.github+json")
        .header(USER_AGENT, format!("Ennroll/{}", current_version))
        .send()
        .await
        .map_err(|e| format!("Güncelleme sunucusuna bağlanılamadı: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Güncelleme kontrolü başarısız (HTTP {})",
            resp.status().as_u16()
        ));
    }

    let release: GithubRelease = resp
        .json()
        .await
        .map_err(|e| format!("Güncelleme bilgisi okunamadı: {}", e))?;

    if release.draft || release.prerelease {
        return Ok(UpdateCheckResult {
            current_version: display_version(current_version),
            latest_version: display_version(current_version),
            has_update: false,
            release_name: None,
            release_notes: String::new(),
            published_at: None,
            html_url: release.html_url,
            download_url: None,
            asset_name: None,
            asset_size: None,
            sha256: None,
        });
    }

    let latest_clean = parse_version(&release.tag_name)
        .map(|v| v.to_string())
        .unwrap_or_else(|| release.tag_name.trim_start_matches(['v', 'V']).to_string());
    let has_update = is_newer_version(current_version, &release.tag_name);

    let asset = pick_installer_asset(&release.assets);
    let sha256 = asset
        .and_then(|a| a.digest.as_deref())
        .and_then(normalize_sha256_digest);

    Ok(UpdateCheckResult {
        current_version: display_version(current_version),
        latest_version: display_version(&latest_clean),
        has_update,
        release_name: release.name,
        release_notes: release.body.unwrap_or_default().trim().to_string(),
        published_at: release.published_at,
        html_url: release.html_url,
        download_url: asset.map(|a| a.browser_download_url.clone()),
        asset_name: asset.map(|a| a.name.clone()),
        asset_size: asset.and_then(|a| a.size),
        sha256,
    })
}

pub fn sanitize_filename(name: &str) -> String {
    let base = Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Ennroll-setup.exe");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "Ennroll-setup.exe".to_string()
    } else {
        cleaned
    }
}

pub async fn download_update_to_dir<F>(
    download_url: &str,
    asset_name: &str,
    expected_sha256: Option<&str>,
    dest_dir: &Path,
    mut on_progress: F,
) -> Result<DownloadResult, String>
where
    F: FnMut(UpdateProgress),
{
    let strict_https = download_url.trim().starts_with("https://");
    let normalized_expected = match expected_sha256 {
        Some(raw) => Some(
            normalize_sha256_digest(raw)
                .ok_or_else(|| "Geçersiz SHA-256 özeti formatı".to_string())?,
        ),
        None => None,
    };

    let client = build_download_client(strict_https)?;
    let resp = client
        .get(download_url)
        .header(USER_AGENT, format!("Ennroll/{}", current_app_version()))
        .send()
        .await
        .map_err(|e| format!("Güncelleme indirilemedi: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Güncelleme indirme hatası (HTTP {})",
            resp.status().as_u16()
        ));
    }

    tokio::fs::create_dir_all(dest_dir)
        .await
        .map_err(|e| format!("Geçici klasör oluşturulamadı: {}", e))?;

    let safe_name = sanitize_filename(asset_name);
    let file_path: PathBuf = dest_dir.join(format!("ennroll-update-{}-{}", uuid::Uuid::new_v4(), safe_name));
    let total = resp.content_length();

    let mut file = tokio::fs::File::create(&file_path)
        .await
        .map_err(|e| format!("Güncelleme dosyası oluşturulamadı: {}", e))?;

    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_percent_int: i32 = -1;
    let mut stream = resp.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&file_path).await;
                return Err(format!("İndirme sırasında hata oluştu: {}", e));
            }
        };

        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&file_path).await;
            return Err(format!("Dosya yazılamadı: {}", e));
        }

        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        let percent = total
            .filter(|t| *t > 0)
            .map(|t| ((downloaded as f64 / t as f64) * 100.0).min(100.0))
            .unwrap_or(0.0);
        let pct_int = percent.floor() as i32;
        if pct_int != last_percent_int || total == Some(downloaded) {
            last_percent_int = pct_int;
            on_progress(UpdateProgress {
                downloaded,
                total,
                percent,
            });
        }
    }

    if let Err(e) = file.flush().await {
        drop(file);
        let _ = tokio::fs::remove_file(&file_path).await;
        return Err(format!("Dosya tamamlanamadı: {}", e));
    }
    drop(file);

    let actual_sha256 = bytes_to_hex(&hasher.finalize());
    let verified = if let Some(expected) = normalized_expected {
        if actual_sha256 != expected {
            let _ = tokio::fs::remove_file(&file_path).await;
            return Err(format!(
                "İndirilen dosyanın SHA-256 doğrulaması başarısız (beklenen {}, gelen {})",
                expected, actual_sha256
            ));
        }
        true
    } else {
        false
    };

    Ok(DownloadResult {
        file_path: file_path.to_string_lossy().to_string(),
        bytes_written: downloaded,
        sha256: actual_sha256,
        verified,
    })
}

pub fn launch_installer(installer_path: &Path) -> Result<(), String> {
    if !installer_path.exists() {
        return Err("Kurulum dosyası bulunamadı".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        let is_msi = installer_path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("msi"));
        let mut cmd = if is_msi {
            let mut c = std::process::Command::new("msiexec");
            c.arg("/i").arg(installer_path);
            c
        } else {
            std::process::Command::new(installer_path)
        };
        cmd.spawn()
            .map_err(|e| format!("Kurulum başlatılamadı: {}", e))?;
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = installer_path;
        Err("Otomatik kurulum şu an yalnızca Windows'ta destekleniyor".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn spawn_one_shot_server(
        status_line: &'static str,
        content_type: &'static str,
        body: Vec<u8>,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            if let Ok((mut socket, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let _ = socket.read(&mut buf).await;
                let header = format!(
                    "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    status_line,
                    content_type,
                    body.len()
                );
                let _ = socket.write_all(header.as_bytes()).await;
                let _ = socket.write_all(&body).await;
                let _ = socket.flush().await;
            }
        });
        format!("http://{}", addr)
    }

    #[test]
    fn test_version_parsing_and_comparison() {
        assert_eq!(display_version("1.7.1+1"), "1.7.1.1");
        assert_eq!(display_version("1.7.2"), "1.7.2");
        assert!(!is_newer_version("1.7.1", "v1.7.1.1"));
        assert!(is_newer_version("1.7.1", "v1.7.1+1"));
        assert!(!is_newer_version("1.7.1+1", "v1.7.1+1"));
        assert!(is_newer_version("1.7.1+1", "v1.7.2"));
        assert!(is_newer_version("1.0.0", "1.0.1"));
        assert!(is_newer_version("1.0.0", "v1.2.0"));
        assert!(is_newer_version("1.0.0", "V2.0.0"));
        assert!(is_newer_version("1.0.0-alpha.1", "1.0.0"));

        assert!(!is_newer_version("1.0.0", "1.0.0"));
        assert!(!is_newer_version("1.2.0", "v1.1.9"));
        assert!(!is_newer_version("1.0.0", "invalid"));
    }

    #[test]
    fn test_normalize_sha256_digest() {
        let hash = "a".repeat(64);
        assert_eq!(
            normalize_sha256_digest(&format!("sha256:{}", hash.to_uppercase())),
            Some(hash.clone())
        );
        assert_eq!(normalize_sha256_digest(&hash), Some(hash));
        assert_eq!(normalize_sha256_digest("sha256:short"), None);
        assert_eq!(normalize_sha256_digest(&"z".repeat(64)), None);
    }

    #[test]
    fn test_sanitize_filename_prevents_path_traversal() {
        assert_eq!(
            sanitize_filename("../../evil/Ennroll Setup 1.1.exe"),
            "Ennroll_Setup_1.1.exe"
        );
    }

    #[tokio::test]
    async fn test_check_for_updates_detects_newer_release_and_picks_setup_exe() {
        let sha = "b".repeat(64);
        let payload = serde_json::json!({
            "tag_name": "v1.3.0",
            "name": "Ennroll 1.3.0",
            "body": "- Çark yazıları düzeltildi\n- Otomatik güncelleme eklendi",
            "published_at": "2026-12-19T00:00:00Z",
            "html_url": "https://github.com/deezwend/ennroll/releases/tag/v1.3.0",
            "draft": false,
            "prerelease": false,
            "assets": [
                {
                    "name": "Ennroll_1.3.0_x64-setup.exe.sig",
                    "browser_download_url": "http://example.invalid/app.sig",
                    "size": 120
                },
                {
                    "name": "Ennroll_1.3.0_x64.msi",
                    "browser_download_url": "http://example.invalid/app.msi",
                    "size": 4000
                },
                {
                    "name": "Ennroll_1.3.0_x64-setup.exe",
                    "browser_download_url": "http://example.invalid/setup.exe",
                    "size": 5000,
                    "digest": format!("sha256:{}", sha)
                }
            ]
        });

        let url = spawn_one_shot_server(
            "200 OK",
            "application/json",
            serde_json::to_vec(&payload).unwrap(),
        )
        .await;

        let res = check_for_updates_from(&url, "1.0.0").await.unwrap();
        assert!(res.has_update);
        assert_eq!(res.current_version, "1.0.0");
        assert_eq!(res.latest_version, "1.3.0");
        assert_eq!(res.asset_name.as_deref(), Some("Ennroll_1.3.0_x64-setup.exe"));
        assert_eq!(
            res.download_url.as_deref(),
            Some("http://example.invalid/setup.exe")
        );
        assert_eq!(res.asset_size, Some(5000));
        assert_eq!(res.sha256.as_deref(), Some(sha.as_str()));
    }

    #[tokio::test]
    async fn test_check_for_updates_same_version_returns_no_update() {
        let payload = serde_json::json!({
            "tag_name": "v1.0.0",
            "name": "Ennroll 1.0.0",
            "body": "Initial release",
            "html_url": "https://github.com/deezwend/ennroll/releases/tag/v1.0.0",
            "assets": []
        });

        let url = spawn_one_shot_server(
            "200 OK",
            "application/json",
            serde_json::to_vec(&payload).unwrap(),
        )
        .await;

        let res = check_for_updates_from(&url, "1.0.0").await.unwrap();
        assert!(!res.has_update);
        assert_eq!(res.latest_version, "1.0.0");
    }

    #[tokio::test]
    async fn test_check_for_updates_http_error_returns_err() {
        let url = spawn_one_shot_server("404 Not Found", "application/json", b"{}".to_vec()).await;
        let err = check_for_updates_from(&url, "1.0.0").await.unwrap_err();
        assert!(err.contains("404"));
    }

    #[tokio::test]
    async fn test_download_update_verifies_sha256_and_reports_progress() {
        let content = b"fake-ennroll-installer-binary-payload-123456".to_vec();
        let mut hasher = Sha256::new();
        hasher.update(&content);
        let expected_hash = bytes_to_hex(&hasher.finalize());

        let url =
            spawn_one_shot_server("200 OK", "application/octet-stream", content.clone()).await;

        let temp_dir = std::env::temp_dir().join(format!("ennroll-test-{}", uuid::Uuid::new_v4()));
        let mut progress_events = Vec::new();

        let res = download_update_to_dir(
            &url,
            "Ennroll_1.3.0_x64-setup.exe",
            Some(&format!("sha256:{}", expected_hash)),
            &temp_dir,
            |p| progress_events.push(p),
        )
        .await
        .unwrap();

        assert!(res.verified);
        assert_eq!(res.sha256, expected_hash);
        assert_eq!(res.bytes_written, content.len() as u64);
        assert!(!progress_events.is_empty());
        assert_eq!(progress_events.last().unwrap().percent, 100.0);

        let written = std::fs::read(&res.file_path).unwrap();
        assert_eq!(written, content);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn test_download_update_rejects_mismatched_sha256_and_cleans_up() {
        let content = b"corrupted-installer-bytes".to_vec();
        let wrong_hash = "0".repeat(64);
        let url = spawn_one_shot_server("200 OK", "application/octet-stream", content).await;

        let temp_dir = std::env::temp_dir().join(format!("ennroll-test-{}", uuid::Uuid::new_v4()));
        let res = download_update_to_dir(
            &url,
            "Ennroll_1.3.0_x64-setup.exe",
            Some(&wrong_hash),
            &temp_dir,
            |_| {},
        )
        .await;

        assert!(res.is_err());
        assert!(res.unwrap_err().contains("SHA-256"));
        let remaining: Vec<_> = std::fs::read_dir(&temp_dir)
            .unwrap()
            .flatten()
            .collect();
        assert!(remaining.is_empty());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_validate_release_download_url_and_installer_name() {
        assert!(validate_release_download_url(
            "https://github.com/deezwend/ennroll/releases/download/v2.2.1/Ennroll_2.2.1_x64-setup.exe"
        )
        .is_ok());
        assert!(validate_release_download_url(
            "https://objects.githubusercontent.com/github-production-release-asset/123"
        )
        .is_err());
        assert!(validate_release_download_url("http://github.com/deezwend/ennroll/releases/download/v1/a.exe").is_err());
        assert!(validate_release_download_url("https://evil.example/setup.exe").is_err());
        assert!(validate_release_download_url("https://github.com/other/repo/releases/download/v1/a.exe").is_err());
        assert!(validate_release_download_url("https://user@github.com/deezwend/ennroll/releases/download/v1/a.exe").is_err());
        assert!(validate_release_download_url("https://github.com/deezwend/ennroll/releases/download/../evil.exe").is_err());
        assert!(is_supported_installer_name("Ennroll_setup.exe"));
        assert!(is_supported_installer_name("Ennroll_setup.MSI"));
        assert!(!is_supported_installer_name("Ennroll.bat"));
    }
}
