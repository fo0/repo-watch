//! Per-scope refresh timers and the hold on unauthorized accounts.
use crate::{models::Repo, refresh_interval, run_history::ScopeError};
use std::collections::{BTreeMap, BTreeSet};

/// How often each repository's metadata is read again, and how long an unauthorized account
/// is held. The account catalog follows the user's refresh interval (`refresh_interval`).
pub(super) const METADATA_SECONDS: u64 = 600;
/// A transiently failed catalog or metadata read retries after this delay, when the desktop
/// worker comes back as well (`refresh_interval::worker_seconds`).
pub(super) use crate::refresh_interval::RETRY_SECONDS;

/// When each scope next reads its metadata (UNIX seconds; a missing entry means now). Every
/// account catalog and every repository's branches, tags and workflows keep their own timer,
/// so a failing scope never makes the healthy ones refetch early. An unauthorized account
/// sits out every request for the full interval, until it reconnects, or until the explicit
/// repository-access refresh.
#[derive(Clone, Debug)]
pub(super) struct Schedule {
    catalog: BTreeMap<String, u64>,
    /// Why the last listing of an account failed for now, until one succeeds.
    unlisted: BTreeMap<String, ScopeError>,
    metadata: BTreeMap<String, u64>,
    /// Why the last metadata read of a repository failed, until one succeeds.
    failed: BTreeMap<String, ScopeError>,
    /// Repositories whose last metadata read brought all but a workflow file.
    partial: BTreeSet<String>,
    /// The turn of the last failed metadata read of a repository, until one succeeds.
    unread: BTreeMap<String, u64>,
    /// The same for the lookups of its workflows' last runs, when one got no answer.
    unanswered: BTreeMap<String, u64>,
    /// The same for its run polls.
    unpolled: BTreeMap<String, u64>,
    /// Counts the failures of all. Not the time: that ties within a pass, and a clock set
    /// back would put the latest failure first.
    turn: u64,
    held: BTreeMap<String, (u64, ScopeError)>,
    /// Seconds between catalog reads of a healthy account.
    catalog_seconds: u64,
}
impl Default for Schedule {
    fn default() -> Self {
        Self::new(refresh_interval::DEFAULT_SECONDS)
    }
}
impl Schedule {
    pub(super) fn new(refresh_seconds: u64) -> Self {
        Self {
            catalog: BTreeMap::new(),
            unlisted: BTreeMap::new(),
            metadata: BTreeMap::new(),
            failed: BTreeMap::new(),
            partial: BTreeSet::new(),
            unread: BTreeMap::new(),
            unanswered: BTreeMap::new(),
            unpolled: BTreeMap::new(),
            turn: 0,
            held: BTreeMap::new(),
            catalog_seconds: refresh_interval::catalog_seconds(refresh_seconds),
        }
    }
    /// A changed refresh interval applies at once: a healthy account's next catalog read moves
    /// no later than one new interval from `now`. A held account keeps its hold.
    pub(super) fn set_refresh(&mut self, refresh_seconds: u64, now: u64) {
        self.catalog_seconds = refresh_interval::catalog_seconds(refresh_seconds);
        let latest = now.saturating_add(self.catalog_seconds);
        for (account, at) in &mut self.catalog {
            if !self.held.contains_key(account) {
                *at = (*at).min(latest);
            }
        }
    }
    /// The longest delay a catalog deadline gets: the catalog interval, or a hold.
    fn catalog_longest(&self) -> u64 {
        self.catalog_seconds.max(METADATA_SECONDS)
    }
    pub(super) fn catalog_due(&self, account: &str, now: u64) -> bool {
        self.catalog
            .get(account)
            .is_none_or(|at| reached(*at, now, self.catalog_longest()))
    }
    pub(super) fn metadata_due(&self, repo: &str, now: u64) -> bool {
        self.metadata
            .get(repo)
            .is_none_or(|at| reached(*at, now, METADATA_SECONDS))
    }
    /// A successful listing proves the account authorized again, so any hold left on it goes.
    pub(super) fn catalog_read(&mut self, account: &str, failure: Option<&ScopeError>, now: u64) {
        self.unlisted.remove(account);
        let delay = match failure {
            None => {
                self.held.remove(account);
                self.catalog_seconds
            }
            Some(error @ ScopeError::Transient(_)) => {
                self.unlisted.insert(account.to_owned(), error.clone());
                RETRY_SECONDS
            }
            // An unauthorized account waits as long as its hold.
            _ => METADATA_SECONDS,
        };
        self.catalog
            .insert(account.to_owned(), now.saturating_add(delay));
    }
    /// The account's listing is due on the next refresh.
    pub(super) fn catalog_now(&mut self, account: &str) {
        self.catalog.remove(account);
    }
    /// What keeps the account's repositories from being current while the next listing waits.
    pub(super) fn catalog_failed(&self, account: &str) -> Option<&ScopeError> {
        self.unlisted.get(account)
    }
    /// A denied repository is skipped until a catalog listing grants access again and then
    /// reads its metadata at once.
    pub(super) fn metadata_read(&mut self, repo: &str, failure: Option<&ScopeError>, now: u64) {
        self.failed.remove(repo);
        self.partial.remove(repo);
        self.unread.remove(repo);
        let delay = match failure {
            Some(ScopeError::Denied(_)) => {
                self.metadata.remove(repo);
                return;
            }
            Some(ScopeError::Transient(_)) => RETRY_SECONDS,
            _ => METADATA_SECONDS,
        };
        if let Some(error) = failure {
            self.failed.insert(repo.to_owned(), error.clone());
            self.turn += 1;
            self.unread.insert(repo.to_owned(), self.turn);
        }
        self.metadata
            .insert(repo.to_owned(), now.saturating_add(delay));
    }
    /// The repository's last-run lookups were sent. One left out of a pass keeps its turn.
    pub(super) fn lookups_sent(&mut self, repo: &str, answered: bool) {
        if answered {
            self.unanswered.remove(repo);
        } else {
            self.turn += 1;
            self.unanswered.insert(repo.to_owned(), self.turn);
        }
    }
    /// What keeps the repository's metadata from being current while its retry waits; an
    /// unauthorized account reports its hold instead.
    pub(super) fn metadata_failed(&self, repo: &str) -> Option<&ScopeError> {
        self.failed
            .get(repo)
            .filter(|error| matches!(error, ScopeError::Transient(_)))
    }
    /// Orders metadata reads: a repository whose last read or lookup failed comes after the
    /// others, the latest failure last. One that never answers ends a pass (`RefreshIssues`),
    /// or its lookups, so it must not stand before those it would keep from being read.
    pub(super) fn metadata_turn(&self, repo: &str) -> Option<u64> {
        let turn = |of: &BTreeMap<String, u64>| of.get(repo).copied();
        turn(&self.unread).max(turn(&self.unanswered))
    }
    /// Orders run polls by the same rule.
    pub(super) fn runs_turn(&self, repo: &str) -> Option<u64> {
        self.unpolled.get(repo).copied()
    }
    pub(super) fn runs_polled(&mut self, repo: &str, failed: bool) {
        if failed {
            self.turn += 1;
            self.unpolled.insert(repo.to_owned(), self.turn);
        } else {
            self.unpolled.remove(repo);
        }
    }
    /// Whether the repository's metadata was read since it was selected.
    pub(super) fn metadata_known(&self, repo: &str) -> bool {
        self.metadata.contains_key(repo) && !self.failed.contains_key(repo)
    }
    /// Failed listings and metadata reads, also partly failed ones, are due again now.
    pub(super) fn retry_failed(&mut self) {
        for account in self.unlisted.keys() {
            self.catalog.remove(account);
        }
        for repo in self.failed.keys().chain(&self.partial) {
            self.metadata.remove(repo);
        }
    }
    /// The repository's metadata was read except for a part GitHub did not give this time.
    pub(super) fn metadata_soon(&mut self, repo: &str, now: u64) {
        self.partial.insert(repo.to_owned());
        self.metadata
            .insert(repo.to_owned(), now.saturating_add(RETRY_SECONDS));
    }
    pub(super) fn metadata_partial(&self, repo: &str) -> bool {
        self.partial.contains(repo)
    }
    /// The repository reads its metadata on the next refresh, as if for the first time.
    pub(super) fn metadata_now(&mut self, repo: &str) {
        self.metadata.remove(repo);
        self.failed.remove(repo);
        self.partial.remove(repo);
        self.unread.remove(repo);
        self.unanswered.remove(repo);
        self.unpolled.remove(repo);
    }
    pub(super) fn hold(&mut self, account: &str, error: ScopeError, now: u64) {
        let until = now.saturating_add(METADATA_SECONDS);
        self.held.insert(account.to_owned(), (until, error));
        self.catalog.insert(account.to_owned(), until);
    }
    /// The error an account is held for. A hold that has ended, also by a backward clock jump,
    /// is dropped, so it never applies again once the clock catches up with its old deadline.
    pub(super) fn held(&mut self, account: &str, now: u64) -> Option<&ScopeError> {
        if self
            .held
            .get(account)
            .is_some_and(|(until, _)| reached(*until, now, METADATA_SECONDS))
        {
            self.held.remove(account);
        }
        self.held.get(account).map(|(_, error)| error)
    }
    /// A new, reconnected or removed account starts its timers over.
    pub(super) fn forget_account(&mut self, account: &str, repos: &[Repo]) {
        self.catalog.remove(account);
        self.unlisted.remove(account);
        self.held.remove(account);
        for repo in repos.iter().filter(|repo| repo.account_id == account) {
            self.metadata_now(&repo.id);
        }
    }
}
/// Deadlines are wall-clock times. One further ahead than the longest delay its map gives was
/// set before the clock went back, so it counts as reached: a backward clock jump never
/// stalls a read or extends a hold beyond that map's own longest delay.
fn reached(at: u64, now: u64, longest: u64) -> bool {
    now >= at || at > now.saturating_add(longest)
}
