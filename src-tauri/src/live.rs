//! Native authenticated GitHub access. Secrets never enter Snapshot or the metadata cache.
//!
//! `LiveStore` is the native engine; its behavior is split by concern:
//! `transport` (HTTPS and vault-backed bearer tokens), `connect` (adding and removing
//! accounts), `refresh` (catalog, metadata and run orchestration), `schedule` (per-scope
//! refresh timers), `catalog` (repository and ref listings), `last_run` (the latest run of
//! workflows without known runs), `workflow_file` (what a workflow's file declares),
//! `browse` (repositories opened from the panel search),
//! `dispatch` (claimed, exactly-once workflow starts), `cancel` (run cancellation),
//! `hidden` (repositories the user hid from the panel lists), `owners` (the repository
//! owners each account watches) and `restore` (the cached state at startup).
use crate::{
    auth::NativeKeyring,
    cache::{AppSettings, Cache, CacheError},
    github::{ApiClient, ApiError, ApiUrl, Transport},
    i18n::tr,
    models::*,
    workflow::validate_non_secret_inputs,
};
use serde_json::Value;
use std::{
    cell::Cell,
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
};

mod auto_update;
mod browse;
mod cancel;
mod catalog;
mod connect;
mod dispatch;
mod health;
mod hidden;
mod last_run;
mod owners;
mod pace;
mod refresh;
mod restore;
mod schedule;
mod transport;
mod workflow_file;

use browse::Browsed;
use health::Health;
use schedule::Schedule;
pub use transport::HttpTransport;
use workflow_file::FileLog;

pub fn now() -> u64 {
    chrono::Utc::now().timestamp().max(0) as u64
}
pub(crate) fn url(path: &[&str], query: &[(&str, &str)]) -> Result<ApiUrl, String> {
    let mut value =
        reqwest::Url::parse("https://api.github.com").map_err(|_| invalid_api_address())?;
    value
        .path_segments_mut()
        .map_err(|_| invalid_api_address())?
        .extend(path);
    if !query.is_empty() {
        value.query_pairs_mut().extend_pairs(query.iter().copied());
    }
    ApiUrl::parse(value.as_str()).map_err(|_| invalid_api_address().into())
}
fn invalid_api_address() -> &'static str {
    tr("API-Adresse ungültig.", "Invalid API address.")
}
fn text<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value[key].as_str().ok_or_else(|| {
        tr(
            "GitHub-Metadaten unvollständig.",
            "GitHub metadata incomplete.",
        )
        .into()
    })
}
fn number(value: &Value, key: &str) -> Result<u64, String> {
    value[key]
        .as_u64()
        .filter(|v| *v > 0)
        .ok_or_else(|| tr("GitHub-ID ungültig.", "Invalid GitHub ID.").into())
}
pub fn empty_snapshot() -> Snapshot {
    Snapshot {
        accounts: vec![],
        repos: vec![],
        workflows: vec![],
        runs: vec![],
        pins: vec![],
        mode: Mode::Live,
        connectivity: Connectivity::Online,
        updated_at: chrono::Utc::now().to_rfc3339(),
        stale: false,
        message: Some(
            tr(
                "Verbinde dein GitHub-Konto in den Einstellungen.",
                "Connect your GitHub account in the settings.",
            )
            .into(),
        ),
        uncertain_starts: vec![],
        hidden_repos: vec![],
        owner_filters: vec![],
        account_states: vec![],
        revision: None,
    }
}
/// Every account shows its cached data until its first refresh.
fn unchecked_notice() -> &'static str {
    tr(
        "Letzter gespeicherter Stand · Verbindung wird geprüft.",
        "Last saved state · checking the connection.",
    )
}
fn cache_notice() -> &'static str {
    tr(
        "Lokaler Zwischenspeicher konnte nicht aktualisiert werden.",
        "Local cache could not be updated.",
    )
}
/// Any preference of the app settings row (`update_app_settings`).
fn settings_save_failed() -> &'static str {
    tr(
        "Einstellung konnte nicht gespeichert werden.",
        "Setting could not be saved.",
    )
}
fn account_save_failed() -> &'static str {
    tr(
        "Konto konnte nicht lokal gespeichert werden. Es wurde nichts verbunden; versuche es erneut.",
        "Account could not be saved locally. Nothing was connected; try again.",
    )
}
/// The controls it names sit at the end of the Repositories page (`ReposPage.svelte`).
fn browser_setup_notice() -> &'static str {
    tr(
        "Keine Repositories freigegeben – unter Repositories die Freigabe auf GitHub ändern.",
        "No repositories shared – change the access on GitHub under Repositories.",
    )
}

fn pin_credential_refused() -> &'static str {
    tr(
        "Namen oder Werte, die wie Zugangsdaten aussehen, werden nicht gespeichert.",
        "Names or values that look like credentials are not saved.",
    )
}
fn pin_too_large() -> &'static str {
    tr(
        "Favorit ist zu groß zum Speichern – kürze seine Eingaben.",
        "Favorite is too large to save – shorten its inputs.",
    )
}
fn pin_save_failed() -> &'static str {
    tr(
        "Favorit konnte nicht lokal gespeichert werden. Versuche es erneut.",
        "Favorite could not be saved locally. Try again.",
    )
}
fn pin_delete_failed() -> &'static str {
    tr(
        "Favorit konnte nicht lokal entfernt werden. Versuche es erneut.",
        "Favorite could not be removed locally. Try again.",
    )
}

/// The panel text for a favorite the cache refused. `CacheError` text is internal English;
/// after the store's own checks (input limits included), a refused value can only be a
/// credential-looking string, and an oversized entry is named as such.
fn pin_save_error(error: CacheError) -> String {
    match error {
        CacheError::Invalid(_) => pin_credential_refused(),
        CacheError::TooLarge => pin_too_large(),
        CacheError::Database(_) | CacheError::Serialization(_) => pin_save_failed(),
    }
    .into()
}

/// Appends a notice to a panel message, once.
fn with_notice(message: Option<String>, notice: &str) -> String {
    match message {
        Some(message) if message.contains(notice) => message,
        Some(message) => format!("{message} · {notice}"),
        None => notice.into(),
    }
}

/// The native engine. `T` is the GitHub transport; tests drive it through a synthetic one.
pub struct LiveStore<T: Transport = HttpTransport> {
    data: Snapshot,
    client: ApiClient<T>,
    keyring: Arc<dyn NativeKeyring>,
    cache: Cache,
    schedule: Schedule,
    poll_at: BTreeMap<String, u64>,
    history_since: BTreeMap<String, u64>,
    /// Repositories opened from the panel search this session; never persisted.
    browsed: Browsed,
    tracked: BTreeMap<u64, crate::github::RunTracker>,
    outcomes: RecentOutcomes<String, (String, DispatchOutcome)>,
    /// Mirrors the persisted dispatch claims; kept outside `data` so no reset can hide one.
    claims: Vec<UncertainStart>,
    /// UNIX seconds for refresh timers and backoff; tests step it forward.
    clock: fn() -> u64,
    /// The user's refresh interval (`refresh_interval`), read once and kept in step on save.
    refresh_seconds: u64,
    /// The worker refreshes at its next tick: a repository moved up into the selection, or a
    /// cancelled sign-in left an access behind that the panel has not heard of.
    wake: bool,
    /// Repositories the user hid (`AppSettings::hidden_repos`), kept in step on save.
    hidden: Vec<HiddenRepo>,
    /// The owners each account watches (`AppSettings::owner_filters`), kept in step on save.
    owner_filters: Vec<OwnerFilter>,
    /// The failing scopes last written to the log, so a lasting failure is logged once.
    failure_log: crate::app_log::FailureLog,
    /// The unusable workflow files last written to the log.
    file_log: FileLog,
    /// Freshness and catalog completeness per account; `data.stale` sums it up.
    health: Health,
    /// `Snapshot::revision` of the last snapshot handed out.
    revision: Cell<u64>,
}
impl LiveStore<HttpTransport> {
    pub fn new(cache: Cache, keyring: Arc<dyn NativeKeyring>) -> Result<Self, String> {
        let client = ApiClient::new(HttpTransport::new(keyring.clone())?);
        Self::with_client(cache, keyring, client)
    }
}
impl<T: Transport> LiveStore<T> {
    fn with_client(
        cache: Cache,
        keyring: Arc<dyn NativeKeyring>,
        client: ApiClient<T>,
    ) -> Result<Self, String> {
        let (data, health) = restore::restore(&cache)?;
        let claims = cache.uncertain_starts().map_err(|_| {
            tr(
                "Startsperren konnten nicht geladen werden.",
                "Start locks could not be loaded.",
            )
        })?;
        // An unreadable preference keeps the default interval and hides or filters nothing.
        let settings = cache.load_app_settings().unwrap_or_default();
        let refresh_seconds = settings.refresh_interval();
        crate::app_log::set_level(settings.log_level.unwrap_or_default());
        let hidden = settings.hidden_repos;
        let owner_filters = settings.owner_filters;
        let mut store = Self {
            client,
            data,
            keyring,
            cache,
            schedule: Schedule::new(refresh_seconds),
            poll_at: BTreeMap::new(),
            history_since: BTreeMap::new(),
            browsed: Browsed::default(),
            tracked: BTreeMap::new(),
            outcomes: RecentOutcomes::new(MAX_RECORDED_OUTCOMES),
            claims,
            clock: now,
            refresh_seconds,
            wake: false,
            hidden,
            owner_filters,
            failure_log: crate::app_log::FailureLog::default(),
            file_log: FileLog::default(),
            health,
            revision: Cell::new(0),
        };
        store.summarize();
        Ok(store)
    }
    /// A denied repository's open runs are frozen at their last known state; they leave the
    /// panel instead of looking current. Completed runs stay as history. Nothing of it loads,
    /// so its `unread` mark shows only once access returns. Every caller holds the engine, so
    /// the raised `revision` orders the snapshots by the state they show.
    pub fn snapshot(&self) -> Snapshot {
        let mut snapshot = self.data.clone();
        self.revision.set(self.revision.get() + 1);
        snapshot.revision = Some(self.revision.get());
        snapshot.uncertain_starts = self.claims.clone();
        snapshot.hidden_repos = self.hidden_of_accounts();
        snapshot.owner_filters = self.owner_filters_of_accounts();
        snapshot.account_states = self.health.states(&snapshot.accounts);
        let denied: BTreeSet<_> = snapshot
            .repos
            .iter()
            .filter(|repo| repo.permission == Permission::Denied)
            .map(|repo| repo.id.clone())
            .collect();
        snapshot
            .runs
            .retain(|run| run.status == RunStatus::Completed || !denied.contains(&run.repo_id));
        for repo in &mut snapshot.repos {
            repo.unread &= !denied.contains(&repo.id);
        }
        snapshot
    }
    /// An unreadable preference keeps the default: notifications off.
    pub fn notifications_enabled(&self) -> bool {
        self.cache
            .load_app_settings()
            .is_ok_and(|settings| settings.notifications)
    }
    pub fn set_notifications_enabled(&mut self, enabled: bool) -> Result<(), String> {
        self.update_app_settings(|settings| settings.notifications = enabled)?;
        Ok(())
    }
    /// Changes preferences of the settings row and writes it, keeping the others; an
    /// unreadable row starts from the defaults. Returns the row as written.
    fn update_app_settings(
        &self,
        change: impl FnOnce(&mut AppSettings),
    ) -> Result<AppSettings, String> {
        let mut settings = self.cache.load_app_settings().unwrap_or_default();
        change(&mut settings);
        self.cache
            .save_app_settings(&settings)
            .map_err(|_| settings_save_failed())?;
        Ok(settings)
    }
    /// Seconds between idle refreshes; an open run is still followed every 15 seconds.
    pub fn refresh_interval(&self) -> u64 {
        self.refresh_seconds
    }
    /// Validates, stores and applies a new interval; a shorter one also brings each healthy
    /// account's next catalog read forward to within the new interval.
    pub fn set_refresh_interval(&mut self, seconds: u64) -> Result<u64, String> {
        let seconds = crate::refresh_interval::validate(seconds)?;
        self.update_app_settings(|settings| settings.refresh_seconds = Some(seconds))?;
        self.refresh_seconds = seconds;
        self.schedule.set_refresh(seconds, (self.clock)());
        Ok(seconds)
    }
    /// The stored log level; an unreadable preference keeps the default: info.
    pub fn log_level(&self) -> crate::app_log::Level {
        let settings = self.cache.load_app_settings().unwrap_or_default();
        settings.log_level.unwrap_or_default()
    }
    /// Stores the log level and applies it at once.
    pub fn set_log_level(
        &mut self,
        level: crate::app_log::Level,
    ) -> Result<crate::app_log::Level, String> {
        self.update_app_settings(|settings| settings.log_level = Some(level))?;
        crate::app_log::set_level(level);
        crate::app_log::info(&format!("settings: log level={}", level.label()));
        Ok(level)
    }
    fn pages(
        &self,
        account: &str,
        path: &[&str],
        query: &[(&str, &str)],
    ) -> Result<Vec<Value>, ApiError> {
        let url = url(path, query).map_err(|_| ApiError::Policy(invalid_api_address()))?;
        self.client
            .get_pages(account, url, (self.clock)())?
            .iter()
            .map(|body| serde_json::from_slice(body).map_err(|_| ApiError::InvalidResponse))
            .collect()
    }
    fn one(&self, account: &str, path: &[&str], query: &[(&str, &str)]) -> Result<Value, ApiError> {
        self.pages(account, path, query)?
            .into_iter()
            .next()
            .ok_or(ApiError::InvalidResponse)
    }
    /// Writes the public metadata cache, each account's row with the time of its own last
    /// refresh, or none before its first one. A failed write never marks data stale: what is
    /// in memory is still what GitHub returned, so the failure only becomes a notice.
    fn persist(&mut self) {
        let mut failed = false;
        let summary = self.data.updated_at.clone();
        for account in &self.data.accounts {
            let own = self.health.updated_at(&account.id).unwrap_or_default();
            self.data.updated_at = own.to_owned();
            failed |= self.cache.save_snapshot(&account.id, &self.data).is_err();
        }
        self.data.updated_at = summary;
        if failed {
            self.data.message = Some(with_notice(self.data.message.take(), cache_notice()));
        }
    }
    /// Pins have their own cache table: saving or deleting one rewrites the snapshot only when
    /// that changes the selection.
    pub fn save_pin(&mut self, pin: Pin) -> Result<Snapshot, String> {
        validate_pin_fields(&pin)?;
        check_pin_room(&self.data.pins, &pin.id)?;
        validate_non_secret_inputs(&pin.inputs).map_err(|e| e.to_string())?;
        if !self
            .data
            .repos
            .iter()
            .any(|r| r.id == pin.repo_id && r.account_id == pin.account_id)
            || !self
                .data
                .workflows
                .iter()
                .any(|w| w.id == pin.workflow_id && w.repo_id == pin.repo_id)
        {
            return Err(tr(
                "Favorit passt nicht zum Konto oder Repository.",
                "Favorite does not match the account or repository.",
            )
            .into());
        }
        if self
            .data
            .pins
            .iter()
            .any(|p| p.id == pin.id && p.account_id != pin.account_id)
        {
            return Err(tr(
                "Ein Favorit kann nicht in ein anderes Konto verschoben werden.",
                "A favorite cannot be moved to another account.",
            )
            .into());
        }
        self.cache
            .save_pin(&pin.account_id, &pin)
            .map_err(pin_save_error)?;
        let mut repos = self.data.repos.iter();
        let shown = repos.any(|r| r.id == pin.repo_id && r.selected);
        // An edited favorite keeps its place, as its cache row does.
        match self.data.pins.iter_mut().find(|p| p.id == pin.id) {
            Some(known) => *known = pin,
            None => self.data.pins.push(pin),
        }
        // A favorite always shows its repository. One restored by „Rückgängig“ may have lost
        // it to a listing that came in between: it is selected and loads again at once.
        if !shown {
            self.reselect();
        }
        Ok(self.snapshot())
    }
    /// A repository only this favorite kept leaves the selection at once, and what failed for
    /// it goes along. Its workflows stay known, which „Rückgängig“ (`save_pin`) needs.
    pub fn delete_pin(&mut self, id: String) -> Result<Snapshot, String> {
        let Some(index) = self.data.pins.iter().position(|p| p.id == id) else {
            return Ok(self.snapshot());
        };
        self.cache
            .delete_pin(&self.data.pins[index].account_id, &id)
            .map_err(|_| pin_delete_failed())?;
        let removed = self.data.pins.remove(index);
        if !self.data.pins.iter().any(|p| p.repo_id == removed.repo_id) {
            self.reselect();
        }
        Ok(self.snapshot())
    }
}

#[cfg(test)]
mod tests;
