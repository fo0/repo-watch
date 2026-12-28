//! In-app updates independent of GitHub account selection. Standard unsigned builds install
//! the release's NSIS EXE after verifying its published size and SHA-256; builds with a
//! compiled-in updater key install Tauri-signed packages instead. Either way one
//! `install_update` call downloads, verifies and starts the installer, then RepoWatch exits.
//! An automatic install (ADR-0011) takes the same path, silently, and only while the panel is
//! not on screen; the panel decides when, the commands here guard it once more.
use repowatch_core::i18n::tr;
use repowatch_core::updates::{self, check_failed, installer, AutoUpdate, Installer, UpdateInfo};
use serde::Serialize;
use std::{
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The update on offer (`check_update`); `install_update` installs only this.
#[derive(Clone)]
enum Candidate {
    Signed(Box<Update>),
    Release(Installer),
}
impl Candidate {
    fn version(&self) -> String {
        match self {
            Self::Signed(update) => update.version.clone(),
            Self::Release(installer) => installer.version.clone(),
        }
    }
}

#[derive(Default)]
pub struct UpdateState {
    pending: Mutex<Option<Candidate>>,
    busy: AtomicBool,
}

struct Busy<'a>(&'a AtomicBool);
impl UpdateState {
    fn begin(&self) -> Result<Busy<'_>, String> {
        self.busy
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| {
                tr(
                    "Eine Update-Aufgabe läuft bereits.",
                    "An update task is already running.",
                )
            })?;
        Ok(Busy(&self.busy))
    }
    fn offered(&self) -> Result<Option<String>, String> {
        let pending = self.pending.lock().map_err(|_| service_unavailable())?;
        Ok(pending.as_ref().map(Candidate::version))
    }
    fn set(&self, candidate: Option<Candidate>) -> Result<(), String> {
        *self.pending.lock().map_err(|_| service_unavailable())? = candidate;
        Ok(())
    }
}
impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    downloaded: u64,
    total: Option<u64>,
    stage: &'static str,
}
impl DownloadProgress {
    fn stage(stage: &'static str) -> Self {
        Self {
            downloaded: 0,
            total: None,
            stage,
        }
    }
}

fn service_unavailable() -> &'static str {
    tr(
        "Update-Dienst nicht verfügbar.",
        "Update service unavailable.",
    )
}
fn start_failed() -> &'static str {
    tr(
        "Installation konnte nicht gestartet werden.",
        "Installation could not be started.",
    )
}

fn invalid_address() -> &'static str {
    tr("Update-Adresse ungültig.", "Invalid update address.")
}

fn supported() -> Result<(), String> {
    if cfg!(all(windows, target_arch = "x86_64")) {
        Ok(())
    } else {
        Err(tr(
            "App-Updates stehen für die Windows-x64-Version bereit.",
            "App updates are available for the Windows x64 version.",
        )
        .into())
    }
}

/// Reads the latest release. With `keep_offer` (a background check while the panel offers an
/// update) the offered installer stays installable unless the answer is at least as new.
#[tauri::command]
pub async fn check_update(
    app: tauri::AppHandle,
    keep_offer: bool,
) -> Result<Option<UpdateInfo>, String> {
    supported()?;
    let state = app.state::<UpdateState>();
    let _busy = state.begin()?;
    let offered = if keep_offer {
        state.offered()?
    } else {
        // A failed check never leaves an older candidate installable.
        state.set(None)?;
        None
    };
    let (info, candidate) = match updater_key() {
        Some(key) => check_signed(&app, key).await?,
        None => {
            let release = tauri::async_runtime::spawn_blocking(|| {
                updates::fetch_latest_release(env!("CARGO_PKG_VERSION"))
            })
            .await
            .map_err(|_| check_failed().to_string())??;
            match release {
                Some(release) => (
                    Some(release.info),
                    Some(Candidate::Release(release.installer)),
                ),
                None => (None, None),
            }
        }
    };
    let found = info.as_ref().map(|info| info.version.as_str());
    if offered.is_none_or(|offered| updates::replaces_offer(&offered, found)) {
        state.set(candidate)?;
    }
    Ok(info)
}

fn updater_key() -> Option<&'static str> {
    option_env!("REPOWATCH_UPDATER_PUBLIC_KEY").filter(|key| !key.trim().is_empty())
}

/// Signed feed of builds with a compiled-in updater key.
async fn check_signed(
    app: &tauri::AppHandle,
    key: &str,
) -> Result<(Option<UpdateInfo>, Option<Candidate>), String> {
    let updater = app
        .updater_builder()
        .pubkey(key)
        .endpoints(vec![updates::ENDPOINT
            .parse()
            .map_err(|_| invalid_address())?])
        .map_err(|_| invalid_address())?
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| service_unavailable())?;
    let update = updater.check().await.map_err(|error| match error {
        // A missing manifest (404) is a publishing gap, not a connection problem.
        tauri_plugin_updater::Error::ReleaseNotFound => updates::no_signed_feed().to_string(),
        _ => check_failed().to_string(),
    })?;
    let Some(mut update) = update else {
        return Ok((None, None));
    };
    updates::validate_update(
        update.download_url.as_str(),
        &update.version,
        env!("CARGO_PKG_VERSION"),
    )?;
    if update.signature.trim().is_empty() {
        return Err(tr(
            "Signatur fehlt – Update wird nicht installiert.",
            "Signature missing – the update is not installed.",
        )
        .into());
    }
    update.timeout = Some(Duration::from_secs(300));
    let info = UpdateInfo {
        version: update.version.clone(),
        notes: update.body.clone().unwrap_or_default(),
        date: update
            .date
            .and_then(|date| updates::format_date(date.unix_timestamp())),
    };
    Ok((Some(info), Some(Candidate::Signed(Box::new(update)))))
}

/// The automatic-update setting and the version an automatic install last tried.
#[tauri::command]
pub async fn auto_update(app: tauri::AppHandle) -> Result<AutoUpdate, String> {
    crate::desktop::work(app, |engine| Ok(engine.auto_update())).await
}

/// Stores the automatic-update setting; resolves with the setting as saved.
#[tauri::command]
pub async fn set_auto_update(app: tauri::AppHandle, enabled: bool) -> Result<AutoUpdate, String> {
    crate::desktop::work(app, move |engine| engine.set_auto_update(enabled)).await
}

/// Whether the panel may be on screen; an automatic update waits while it is.
#[tauri::command]
pub fn panel_shown(app: tauri::AppHandle) -> bool {
    crate::tray_popup::maybe_shown(&app)
}

/// Downloads and verifies the checked update, starts its installer and exits RepoWatch so
/// the installer can replace the EXE; the installer relaunches the app. Resolves `false`
/// when an automatic install (`automatic`) does not start: the setting is off, the version
/// was tried automatically before, or the panel was opened before the installer would start.
#[tauri::command]
pub async fn install_update(
    app: tauri::AppHandle,
    on_progress: Channel<DownloadProgress>,
    automatic: bool,
) -> Result<bool, String> {
    supported()?;
    let state = app.state::<UpdateState>();
    let _busy = state.begin()?;
    let candidate = state
        .pending
        .lock()
        .map_err(|_| service_unavailable())?
        .clone()
        .ok_or(tr("Prüfe zuerst auf Updates.", "Check for updates first."))?;
    let opened = crate::tray_popup::openings(&app);
    if automatic {
        if !crate::tray_popup::closed_since(&app, opened) {
            return Ok(false);
        }
        let auto = crate::desktop::work(app.clone(), |engine| Ok(engine.auto_update())).await?;
        if !auto.allows(&candidate.version()) {
            return Ok(false);
        }
    }
    let start = Start { automatic, opened };
    match candidate {
        Candidate::Release(asset) => install_release(&app, asset, on_progress, start).await,
        Candidate::Signed(update) => install_signed(&app, *update, on_progress, start).await,
    }
}

/// Who asked for an install, and how often the panel had been opened by then.
#[derive(Clone, Copy)]
struct Start {
    automatic: bool,
    opened: Option<u64>,
}

/// The last step before an installer starts. A manual install always goes ahead. An
/// automatic one gives way once the panel was opened during the download, also when it is
/// hidden again: a dialog may be open in it, and the panel decides anew at its next check
/// (`isIdle`). It re-reads the setting and the loop guard (the user may have turned it off
/// meanwhile) and records its version first, so a failed update is never retried
/// automatically; a failed write stops it.
async fn may_start(app: &tauri::AppHandle, start: Start, version: String) -> Result<bool, String> {
    if !start.automatic {
        return Ok(true);
    }
    if !crate::tray_popup::closed_since(app, start.opened) {
        return Ok(false);
    }
    let popup = app.clone();
    crate::desktop::work(app.clone(), move |engine| {
        // A refresh may have held the engine for a while.
        if crate::tray_popup::openings(&popup) != start.opened {
            return Ok(false);
        }
        engine.claim_auto_update(&version)
    })
    .await
}

async fn install_release(
    app: &tauri::AppHandle,
    asset: Installer,
    on_progress: Channel<DownloadProgress>,
    start: Start,
) -> Result<bool, String> {
    let total = asset.size;
    let version = asset.version.clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        let bytes = installer::download(&asset, |downloaded| {
            let _ = on_progress.send(DownloadProgress {
                downloaded,
                total: Some(total),
                stage: "downloading",
            });
            // The last chunk is in; size and SHA-256 are compared next.
            if downloaded == total {
                let _ = on_progress.send(DownloadProgress::stage("verifying"));
            }
        })?;
        // Only verified bytes reach the disk.
        let _ = on_progress.send(DownloadProgress::stage("installing"));
        installer::stage(&std::env::temp_dir(), &asset, &bytes)
    })
    .await
    .map_err(|_| start_failed().to_string())??;
    if !may_start(app, start, version).await? {
        return Ok(false);
    }
    // Per-user NSIS install (`installMode: currentUser`): no elevation needed. An automatic
    // install runs silently and relaunches into the tray (`installer::nsis_args`).
    Command::new(path)
        .args(installer::nsis_args(start.automatic))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| start_failed().to_string())?;
    // Nothing prevents `ExitRequested`, so this ends the process and frees the EXE; the
    // installer would otherwise close the running app itself.
    app.exit(0);
    Ok(true)
}

/// The signed path keeps the plugin's configured passive mode, automatic or not.
async fn install_signed(
    app: &tauri::AppHandle,
    update: Update,
    on_progress: Channel<DownloadProgress>,
    start: Start,
) -> Result<bool, String> {
    let mut downloaded = 0;
    let mut last_event = Instant::now();
    let verify_channel = on_progress.clone();
    let bytes = update
        .download(
            |length, total| {
                downloaded += length as u64;
                if last_event.elapsed() >= Duration::from_millis(100) || total == Some(downloaded) {
                    let _ = on_progress.send(DownloadProgress {
                        downloaded,
                        total,
                        stage: "downloading",
                    });
                    last_event = Instant::now();
                }
            },
            || {
                let _ = verify_channel.send(DownloadProgress::stage("verifying"));
            },
        )
        .await
        .map_err(|_| {
            tr(
                "Download oder Signaturprüfung fehlgeschlagen – nichts installiert.",
                "Download or signature check failed – nothing installed.",
            )
            .to_string()
        })?;
    // download() verifies the complete package before returning installable bytes.
    let _ = on_progress.send(DownloadProgress::stage("installing"));
    if !may_start(app, start, update.version.clone()).await? {
        return Ok(false);
    }
    // On Windows the plugin starts the installer and exits the process itself.
    tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|_| start_failed())?
        .map_err(|_| start_failed().to_string())?;
    Ok(true)
}
