//! The refresh orchestration: account catalogs, repository metadata and runs, each scope
//! on its own timer, settled into one snapshot and notice.
use super::{
    catalog::{
        account_repos, list_all, list_values, merge_catalog, offered_refs, RefListing, REF_PAGES,
    },
    health::Failure,
    number, text,
    transport::OAuthClient,
    workflow_file::Declared,
    LiveStore, Schedule,
};
use crate::{
    browser_auth,
    github::Transport,
    models::*,
    run_history::{self, Cause, ScopeError},
    trf,
};
use std::collections::{BTreeMap, BTreeSet};

/// No answer in time. It may be the network or this one request, so it holds no account.
pub(super) const UNREACHABLE: ScopeError = ScopeError::Transient(Cause::Unreachable);

/// The suffix naming how many further items a notice leaves out.
pub(super) fn more_count(count: usize) -> String {
    trf!(" (+{count} weitere)", " (+{count} more)")
}

impl<T: Transport> LiveStore<T> {
    /// Lists every account whose catalog is due, each on its own timer. A failing account
    /// keeps its last known repositories: a transient failure retries after a minute and is
    /// reported until then, an unauthorized account waits out its hold. A listing that fails
    /// alone takes no other read of its account along. Healthy accounts are not refetched
    /// early. A listed account selects its repositories automatically (`merge_catalog`).
    fn catalog(&mut self, issues: &mut RefreshIssues, now: u64) {
        let mut listings = BTreeMap::new();
        for account in &self.data.accounts {
            if issues.blocked.contains(&account.id) {
                continue;
            }
            if !self.schedule.catalog_due(&account.id, now) {
                // Runs GitHub answers meanwhile do not make up for a listing not read yet.
                if let Some(error) = self.schedule.catalog_failed(&account.id) {
                    issues.report(account, error.clone());
                }
                continue;
            }
            match account_repos(&self.client, account, now) {
                Ok(listing) => {
                    self.schedule.catalog_read(&account.id, None, now);
                    self.health.listed(&account.id, listing.truncated);
                    listings.insert(account.id.clone(), listing);
                }
                Err(error) => {
                    let error = error.for_account();
                    self.schedule.catalog_read(&account.id, Some(&error), now);
                    if matches!(error, ScopeError::Unauthorized(_)) {
                        self.schedule.hold(&account.id, error.clone(), now);
                    }
                    if error.account_wide() && error != UNREACHABLE {
                        issues.block(account, error);
                    } else {
                        // Without a network the first other read ends the pass; if only the
                        // listing got no answer, the runs still do.
                        if error == UNREACHABLE {
                            issues.unreachable.insert(account.id.clone());
                        }
                        issues.report(account, error);
                    }
                }
            }
        }
        if listings.is_empty() {
            return;
        }
        let before = self.selection();
        self.data.repos = merge_catalog(
            &self.data.repos,
            &self.data.accounts,
            listings,
            &self.data.pins,
            &self.hidden,
            &self.owner_filters,
        );
        // First, so a repository opened from the search keeps its history.
        self.keep_browsed();
        // This refresh loads the newly selected ones.
        self.selection_changed(&before);
    }
    /// A repository's branches, tags and workflows. Its listings are the scope: one that fails
    /// is the error. A single file that could not be read this time keeps what is known of
    /// its workflow (not startable if nothing is) and only asks for an early retry.
    /// `lookups_paused` leaves out the last runs of its workflows (`fill_last_runs`).
    fn repo_metadata(
        &self,
        repo: &Repo,
        lookups_paused: bool,
        now: u64,
    ) -> Result<Metadata, ScopeError> {
        let base = ["repos", repo.owner.as_str(), repo.name.as_str()];
        let mut listing = RefListing::default();
        for (kind, names) in [
            ("branches", &mut listing.branches),
            ("tags", &mut listing.tags),
        ] {
            let path = [base.as_slice(), &[kind]].concat();
            let (values, truncated) =
                list_values(&self.client, &repo.account_id, &path, None, REF_PAGES, now)?;
            listing.truncated |= truncated;
            for value in values {
                names.push(text(&value, "name")?.to_string());
            }
        }
        let mut workflows = vec![];
        let mut unusable = BTreeMap::new();
        let mut incomplete = false;
        let values = list_all(
            &self.client,
            &repo.account_id,
            &[base.as_slice(), &["actions", "workflows"]].concat(),
            Some("workflows"),
            now,
        )?;
        for value in values {
            let path = text(&value, "path")?;
            let id = number(&value, "id")?;
            let (dispatch, inputs) = match self.declared(repo, path, &mut unusable, now)? {
                Declared::Usable(parsed) => (parsed.dispatch, parsed.inputs),
                Declared::Unusable => (false, vec![]),
                Declared::Unread => {
                    incomplete = true;
                    let mut known = self.data.workflows.iter();
                    known
                        .find(|w| w.id == id && w.repo_id == repo.id)
                        .map_or((false, vec![]), |w| (w.dispatch, w.inputs.clone()))
                }
            };
            workflows.push(Workflow {
                id,
                repo_id: repo.id.clone(),
                name: text(&value, "name")?.into(),
                path: path.into(),
                dispatch: value["state"] == "active" && dispatch,
                inputs,
                refs: vec![],
                last_run_at: None,
            });
        }
        let pinned: Vec<_> = self
            .data
            .pins
            .iter()
            .filter(|pin| pin.repo_id == repo.id)
            .map(|pin| (pin.workflow_id, pin.git_ref.as_str()))
            .collect();
        let startable: Vec<_> = workflows
            .iter()
            .filter(|w| w.dispatch)
            .map(|w| w.id)
            .collect();
        let mut offered = offered_refs(&repo.default_branch, &listing, &startable, &pinned);
        for workflow in &mut workflows {
            // Only startable workflows offer a ref choice; the others show the default branch.
            workflow.refs = offered
                .remove(&workflow.id)
                .unwrap_or_else(|| vec![repo.default_branch.clone()]);
        }
        let unanswered = self.fill_last_runs(repo, &mut workflows, lookups_paused, now);
        Ok(Metadata {
            workflows,
            unusable,
            incomplete,
            unanswered,
        })
    }
    /// Every account and repository refreshes on its own: a failing scope keeps its last
    /// known data while the others update, and each keeps its own metadata timer. A denied
    /// repository is marked on the repository itself and named in a notice; any other failure
    /// marks its account stale (`Health`), and the snapshot's `stale` sums the accounts up.
    pub fn refresh(&mut self) -> Snapshot {
        self.wake = false;
        if self.data.accounts.is_empty() {
            self.summarize();
            return self.snapshot();
        }
        let now = (self.clock)();
        // From here on only this refresh's answers count (`settle`).
        self.client.take_answered();
        let mut issues = RefreshIssues::default();
        let mut oauth = OAuthClient::default();
        for account in &self.data.accounts {
            // An unauthorized account waits for its hold to end or for a reconnect.
            if let Some(error) = self.schedule.held(&account.id, now) {
                issues.block(account, error.clone());
                continue;
            }
            if !browser_auth::is_browser_account(&account.id) {
                continue;
            }
            let usable = match oauth.prepare(&account.id) {
                Ok(oauth) => {
                    browser_auth::access_token(self.keyring.as_ref(), &account.id, oauth, now)
                        .map(drop)
                        .map_err(ScopeError::from)
                }
                Err(error) => Err(ScopeError::Transient(Cause::Text(error))),
            };
            if let Err(error) = usable {
                if matches!(error, ScopeError::Unauthorized(_)) {
                    self.schedule.hold(&account.id, error.clone(), now);
                }
                issues.block(account, error);
            }
        }
        self.catalog(&mut issues, now);
        let mut selected: Vec<_> = self
            .data
            .repos
            .iter()
            .filter(|r| r.selected)
            .cloned()
            .collect();
        selected.sort_by_key(|repo| self.schedule.metadata_turn(&repo.id));
        let mut eligible = vec![];
        for repo in &selected {
            if issues.blocked.contains(&repo.account_id) || repo.permission == Permission::Denied {
                continue;
            }
            // Each request without an answer waits out its time limit while the app stands
            // still: after the first one the account's metadata waits for the next pass.
            if self.schedule.metadata_due(&repo.id, now)
                && !issues.unreachable.contains(&repo.account_id)
            {
                let lookups_paused = issues.lookups_paused.contains(&repo.account_id);
                match self.repo_metadata(repo, lookups_paused, now) {
                    Ok(read) => {
                        for line in self.file_log.lines(repo, read.unusable) {
                            crate::app_log::info(&line);
                        }
                        self.schedule.metadata_read(&repo.id, None, now);
                        if read.incomplete {
                            self.schedule.metadata_soon(&repo.id, now);
                        }
                        // The same for the lookups alone: the account's other repositories do
                        // without theirs in this pass and come first in the next one.
                        if !lookups_paused {
                            self.schedule.lookups_sent(&repo.id, !read.unanswered);
                            if read.unanswered {
                                issues.lookups_paused.insert(repo.account_id.clone());
                            }
                        }
                        self.data.workflows.retain(|w| w.repo_id != repo.id);
                        self.data.workflows.extend(read.workflows);
                    }
                    Err(error) => {
                        self.schedule.metadata_read(&repo.id, Some(&error), now);
                        let transient = matches!(error, ScopeError::Transient(_));
                        if error == UNREACHABLE {
                            issues.unreachable.insert(repo.account_id.clone());
                        }
                        self.scope_failed(&mut issues, repo, error, now);
                        // Metadata that failed only for now stays known; the runs stay live.
                        if !transient {
                            continue;
                        }
                    }
                }
            } else if let Some(error) = self.schedule.metadata_failed(&repo.id).cloned() {
                // Runs GitHub answers meanwhile do not make up for metadata not read yet.
                self.scope_failed(&mut issues, repo, error, now);
            }
            eligible.push(repo.clone());
        }
        eligible.sort_by_key(|repo| self.schedule.runs_turn(&repo.id));
        let run_history::RunsRefresh {
            mut runs,
            polled,
            failures,
        } = run_history::refresh_selected(
            &self.client,
            &eligible,
            &self.data.runs,
            &self.poll_at,
            &self.history_since,
            &mut issues.blocked,
            run_history::Pace {
                now,
                idle_seconds: self.refresh_seconds,
            },
        );
        // Held repositories (account unusable, access denied) keep their runs.
        let eligible_ids: BTreeSet<_> = eligible.iter().map(|r| r.id.as_str()).collect();
        runs.extend(
            self.data
                .runs
                .iter()
                .filter(|run| {
                    !eligible_ids.contains(run.repo_id.as_str())
                        && selected.iter().any(|repo| repo.id == run.repo_id)
                })
                .cloned(),
        );
        for (repo, error) in failures {
            // Due until it is read, also if the interval grows or the clock goes back.
            self.poll_at.remove(&repo.id);
            self.schedule.runs_polled(&repo.id, true);
            self.scope_failed(&mut issues, &repo, error, now);
        }
        let active: BTreeSet<_> = self
            .data
            .repos
            .iter()
            .filter(|r| {
                eligible_ids.contains(r.id.as_str())
                    && r.permission != Permission::Denied
                    && !issues.blocked.contains(&r.account_id)
            })
            .map(|r| r.id.clone())
            .collect();
        run_history::follow_dispatched(&self.client, &mut self.tracked, &active, &mut runs, now);
        self.data.runs = runs;
        for (repo_id, polled_at) in polled {
            self.schedule.runs_polled(&repo_id, false);
            self.poll_at.insert(repo_id.clone(), polled_at);
            self.history_since.insert(repo_id, polled_at);
        }
        // Read since its selection only with its workflows and its runs.
        for repo in &mut self.data.repos {
            if self.schedule.metadata_known(&repo.id) && self.history_since.contains_key(&repo.id) {
                repo.unread = false;
            }
        }
        self.settle(issues);
        self.snapshot()
    }
    pub(super) fn login(&self, account_id: &str) -> String {
        self.data
            .accounts
            .iter()
            .find(|account| account.id == account_id)
            .map_or_else(|| account_id.to_owned(), |account| account.login.clone())
    }
    fn known_repo(&mut self, id: &str, change: impl FnOnce(&mut Repo)) {
        if let Some(repo) = self.data.repos.iter_mut().find(|repo| repo.id == id) {
            change(repo);
        }
    }
    /// A repository-level denial marks only that repository (shown as having no access),
    /// which also blocks dispatch to it; the next catalog listing re-reads its permission
    /// and retries it. It is GitHub's answer for the account, and what failed for the
    /// repository before no longer matters. An unauthorized answer holds the whole account.
    /// Every other failure is reported for the repository's account.
    fn scope_failed(
        &mut self,
        issues: &mut RefreshIssues,
        repo: &Repo,
        error: ScopeError,
        now: u64,
    ) {
        if let ScopeError::Denied(_) = error {
            self.known_repo(&repo.id, |known| known.permission = Permission::Denied);
            issues.failures.retain(|failure| !failure.met_at(repo));
            issues.answered.insert(repo.account_id.clone());
            return;
        }
        if let ScopeError::Unauthorized(_) = error {
            issues.blocked.insert(repo.account_id.clone());
            self.schedule.hold(&repo.account_id, error.clone(), now);
        }
        // A repository that fails just as the listing of its account did, e.g. while GitHub is
        // down, adds nothing: the account is named once.
        if issues.failures.iter().any(|failure| {
            failure.account_id == repo.account_id
                && failure.repo.is_none()
                && failure.error == error
        }) {
            return;
        }
        let name = Some(format!("{}/{}", repo.owner, repo.name));
        // Metadata and runs may fail alike in one refresh: the repository is named once, by the
        // failure that may pass, so the other never keeps it from being tried again soon, and
        // rather by one of the whole account, which outlasts the repository's selection.
        let mut failures = issues.failures.iter_mut();
        if let Some(known) = failures.find(|failure| failure.met_at(repo)) {
            if matches!(error, ScopeError::Transient(_)) {
                if !known.may_pass() || !known.error.account_wide() && error.account_wide() {
                    known.error = error;
                }
                return;
            }
        }
        issues.failures.push(Failure {
            account_id: repo.account_id.clone(),
            login: self.login(&repo.account_id),
            repo: name,
            error,
        });
    }
    /// Selected repositories whose Actions GitHub refused; their runs are not current.
    pub(super) fn denied_notice(&self) -> Option<String> {
        let mut denied = self
            .data
            .repos
            .iter()
            .filter(|repo| repo.selected && repo.permission == Permission::Denied);
        let first = denied.next()?;
        let more = match denied.count() {
            0 => String::new(),
            count => more_count(count),
        };
        Some(trf!(
            "Kein Zugriff auf Workflows: {}/{}{more} – prüfe Token-Rechte oder SSO-Freigabe.",
            "No access to workflows: {}/{}{more} – check token permissions or SSO approval.",
            first.owner,
            first.name
        ))
    }
    fn settle(&mut self, issues: RefreshIssues) {
        let mut answered = self.client.take_answered();
        answered.extend(issues.answered);
        self.health.settle(
            &self.data.accounts,
            issues.failures,
            &answered,
            &chrono::Utc::now().to_rfc3339(),
        );
        let failing = self.health.failures(&self.data.accounts).map(|failure| {
            let scope = failure.repo.as_deref().unwrap_or("account");
            (
                format!("scope={scope} account={}", failure.login),
                failure.describe(),
            )
        });
        for line in self.failure_log.lines(failing.collect()) {
            crate::app_log::info(&line);
        }
        self.summarize();
        // Healthy scopes were updated even when another one failed; keep them. A failed cache
        // write only adds a notice and never marks fresh data stale.
        self.persist();
    }
    /// The explicit refresh (F5, the refresh button): every repository polls its runs now,
    /// also an idle one inside its refresh interval, and a repository listing, metadata or a
    /// workflow file that could not be read is read again. Everything else keeps its timers.
    pub fn refresh_now(&mut self) -> Snapshot {
        self.poll_at.clear();
        self.schedule.retry_failed();
        self.refresh()
    }
    /// The explicit "refresh repository access" action: every scope, including a held
    /// account, reads its catalog and metadata again now.
    pub fn refresh_repositories(&mut self) -> Snapshot {
        self.schedule = Schedule::new(self.refresh_seconds);
        self.refresh_now()
    }
}

/// What a metadata read of one repository brought.
struct Metadata {
    workflows: Vec<Workflow>,
    /// Why the files that give no inputs do not, by path.
    unusable: BTreeMap<String, String>,
    /// A file or the environments could not be read this time.
    incomplete: bool,
    /// The lookup of a workflow's last run got no answer in time.
    unanswered: bool,
}

/// Per-refresh bookkeeping: failing scopes, the accounts that sit this refresh out and those
/// GitHub answered with a definite denial of one repository.
#[derive(Default)]
struct RefreshIssues {
    blocked: BTreeSet<String>,
    /// Accounts with a request that got no answer: no further metadata in this refresh.
    unreachable: BTreeSet<String>,
    /// Accounts where the lookup of a last run got no answer: no further one in this refresh.
    lookups_paused: BTreeSet<String>,
    failures: Vec<Failure>,
    answered: BTreeSet<String>,
}
impl RefreshIssues {
    /// The account sits out the rest of this refresh.
    fn block(&mut self, account: &Account, error: ScopeError) {
        self.blocked.insert(account.id.clone());
        self.report(account, error);
    }
    /// The account's own failure; its repositories are still read.
    fn report(&mut self, account: &Account, error: ScopeError) {
        self.failures.push(Failure {
            account_id: account.id.clone(),
            login: account.login.clone(),
            repo: None,
            error,
        });
    }
}
