//! Freshness and catalog completeness per account, sent as `Snapshot.accountStates`, and
//! their summary over all accounts in the snapshot.
use super::{
    browser_setup_notice, connect::Leftover, empty_snapshot, refresh::more_count, unchecked_notice,
    with_notice, LiveStore,
};
use crate::{
    browser_auth,
    github::Transport,
    models::{Account, AccountState, Connectivity, Repo},
    run_history::{Cause, ScopeError},
    trf,
};
use std::collections::{BTreeMap, BTreeSet};

/// One failing scope of a refresh, named for the panel.
#[derive(Clone, Debug)]
pub(super) struct Failure {
    pub(super) account_id: String,
    pub(super) login: String,
    /// `owner/name` when the scope is a repository.
    pub(super) repo: Option<String>,
    pub(super) error: ScopeError,
}
impl Failure {
    pub(super) fn describe(&self) -> String {
        self.error.describe(&self.login, self.repo.as_deref())
    }
    fn unauthorized(&self) -> bool {
        matches!(self.error, ScopeError::Unauthorized(_))
    }
    /// The vault answered and holds no access of the account.
    fn without_access(&self) -> bool {
        matches!(
            self.error,
            ScopeError::Unauthorized(Cause::MissingCredential)
        )
    }
    /// Whether a read of this repository failed, whatever that says about its account
    /// (`ScopeError::account_wide`).
    pub(super) fn met_at(&self, repo: &Repo) -> bool {
        self.account_id == repo.account_id
            && self.repo.as_deref().and_then(|name| name.split_once('/'))
                == Some((&repo.owner, &repo.name))
    }
    /// Whether the same request may succeed a minute later; a listing past the page budget
    /// stays too long. A throttled account counts: until its backoff ends the request queue
    /// sends nothing for it.
    pub(super) fn may_pass(&self) -> bool {
        matches!(&self.error, ScopeError::Transient(cause) if *cause != Cause::Truncated)
    }
}

/// What the last refresh left for each account. Session-only like the timers: after a
/// restart every account is stale until its first refresh, which lists its catalog again.
#[derive(Clone, Debug, Default)]
pub(super) struct Health {
    /// Accounts showing their last known data, with the failures that keep them from
    /// refreshing; none for one no answer settled yet: loaded from the cache and not checked, or
    /// left by its only failing repository before GitHub ever answered it.
    failing: BTreeMap<String, Vec<Failure>>,
    /// Accounts whose last repository listing was cut at the page budget.
    truncated: BTreeSet<String>,
    /// When each account last refreshed without a failure (RFC 3339, UTC).
    updated: BTreeMap<String, String>,
    /// When GitHub last answered each account, whatever else failed (RFC 3339, UTC).
    answered: BTreeMap<String, String>,
    /// Accounts with an access a cancelled sign-in left in the vault.
    leftovers: BTreeMap<String, Leftover>,
}
impl Health {
    /// An account loaded from the cache: its data is from `updated_at` (empty: it was never
    /// read without a failure) and not checked yet.
    pub(super) fn cached(&mut self, account: &str, updated_at: &str) {
        self.unchecked(account);
        if !updated_at.is_empty() {
            self.updated
                .insert(account.to_owned(), updated_at.to_owned());
        }
    }
    /// An account nothing is known of yet: its cached snapshot does not read, or its cancelled
    /// sign-in left only its access.
    pub(super) fn unchecked(&mut self, account: &str) {
        self.failing.insert(account.to_owned(), vec![]);
    }
    /// Settles a refresh per account: a failing scope makes it stale; otherwise an answer
    /// (`answered`: a success, or a repository denied for good) makes it current as of `at`.
    /// An account the refresh sent nothing for keeps its state and its time. One the vault holds
    /// no access of has nothing left there to name either.
    pub(super) fn settle(
        &mut self,
        accounts: &[Account],
        failures: Vec<Failure>,
        answered: &BTreeSet<String>,
        at: &str,
    ) {
        let mut failing: BTreeMap<_, Vec<_>> = BTreeMap::new();
        for failure in failures {
            let account = failure.account_id.clone();
            failing.entry(account).or_default().push(failure);
        }
        for account in accounts {
            if answered.contains(&account.id) {
                self.answered.insert(account.id.clone(), at.to_owned());
            }
            if let Some(failures) = failing.remove(&account.id) {
                if failures.iter().any(Failure::without_access) {
                    self.settle_leftover(&account.id);
                }
                self.failing.insert(account.id.clone(), failures);
            } else if answered.contains(&account.id) {
                self.failing.remove(&account.id);
                self.updated.insert(account.id.clone(), at.to_owned());
            }
        }
    }
    /// Settles a changed selection: a repository that left it keeps its account stale no
    /// longer, unless what it met concerns the whole account. Without another failure the
    /// account is current as of GitHub's last answer; one not checked yet stays so. Returns the
    /// accounts left stale although no failed read of theirs is tried again: another request
    /// has to settle them.
    pub(super) fn selection_changed(&mut self, repos: &[Repo]) -> Vec<String> {
        let (answered, updated) = (&self.answered, &mut self.updated);
        let mut unsettled = vec![];
        let left = |failure: &Failure| {
            repos
                .iter()
                .any(|repo| !repo.selected && failure.met_at(repo))
        };
        self.failing.retain(|account, failures| {
            if !failures.iter().any(left) {
                return true;
            }
            failures.retain(|failure| failure.error.account_wide() || !left(failure));
            let at = answered.get(account).filter(|_| failures.is_empty());
            if let Some(at) = at {
                updated.insert(account.clone(), at.clone());
            } else if failures.iter().all(left) {
                unsettled.push(account.clone());
            }
            at.is_none()
        });
        unsettled
    }
    /// What keeps the given accounts from being current, in account order.
    pub(super) fn failures<'a>(
        &'a self,
        accounts: &'a [Account],
    ) -> impl Iterator<Item = &'a Failure> {
        accounts
            .iter()
            .filter_map(|account| self.failing.get(&account.id))
            .flatten()
    }
    /// Whether trying again soon may make an account current, also one nothing settled yet; an
    /// unauthorized one waits out its hold.
    pub(super) fn retry(&self) -> bool {
        self.failing.values().any(|failures| {
            failures.is_empty()
                || failures.iter().any(Failure::may_pass)
                    && !failures.iter().any(Failure::unauthorized)
        })
    }
    /// When the account last refreshed without a failure.
    pub(super) fn updated_at(&self, account: &str) -> Option<&str> {
        self.updated.get(account).map(String::as_str)
    }
    pub(super) fn connectivity(&self, account: &str) -> Connectivity {
        match self.failing.get(account) {
            None => Connectivity::Online,
            // An unauthorized answer outweighs every other failure.
            Some(failures) if failures.iter().any(Failure::unauthorized) => Connectivity::Forbidden,
            Some(_) => Connectivity::Offline,
        }
    }
    /// The account's repository listing was read; a failed listing keeps the last answer.
    pub(super) fn listed(&mut self, account: &str, truncated: bool) {
        if truncated {
            self.truncated.insert(account.to_owned());
        } else {
            self.truncated.remove(account);
        }
    }
    /// The account carries a notice until it is connected again or removed, or the vault turns
    /// out to hold no access of it, at most for this session.
    pub(super) fn left_over(&mut self, account: &str, leftover: Leftover) {
        self.leftovers.insert(account.to_owned(), leftover);
    }
    /// The access in the vault is the wanted one, as the account is connected again, or gone.
    pub(super) fn settle_leftover(&mut self, account: &str) {
        self.leftovers.remove(account);
    }
    /// A removed account leaves nothing behind.
    pub(super) fn forget(&mut self, account: &str) {
        self.leftovers.remove(account);
        self.failing.remove(account);
        self.truncated.remove(account);
        self.updated.remove(account);
        self.answered.remove(account);
    }
    pub(super) fn stale(&self, account: &str) -> bool {
        self.failing.contains_key(account)
    }
    /// One entry per connected account, in account order.
    pub(super) fn states(&self, accounts: &[Account]) -> Vec<AccountState> {
        accounts
            .iter()
            .map(|account| AccountState {
                account_id: account.id.clone(),
                stale: self.stale(&account.id),
                connectivity: self.connectivity(&account.id),
                updated_at: self.updated.get(&account.id).cloned(),
                repos_truncated: self.truncated.contains(&account.id),
            })
            .collect()
    }
}

impl<T: Transport> LiveStore<T> {
    /// Sums the account states up in the snapshot: stale while any account is, with the most
    /// serious connection state and a message naming what fails, then every access a cancelled
    /// sign-in left behind. Its time is the oldest account's, so it never claims a refresh some
    /// account did not get: it is empty while one was never current. Without an account nothing
    /// remains.
    pub(super) fn summarize(&mut self) {
        if self.data.accounts.is_empty() {
            self.data = empty_snapshot();
            self.health = Health::default();
            return;
        }
        let accounts = &self.data.accounts;
        let failures: Vec<_> = self.health.failures(accounts).collect();
        // An account that needs reconnecting is the most actionable headline.
        let unauthorized = failures.iter().find(|failure| failure.unauthorized());
        let headline = unauthorized.or(failures.first());
        let stale = accounts
            .iter()
            .any(|account| self.health.stale(&account.id));
        let connectivity = match unauthorized {
            Some(_) => Connectivity::Forbidden,
            None if stale => Connectivity::Offline,
            None => Connectivity::Online,
        };
        // A state loaded from the cache is only named as such; its denials are not checked yet.
        let unchecked = stale && failures.is_empty();
        let denied = (!unchecked).then(|| self.denied_notice()).flatten();
        let message = match headline {
            Some(failure) => {
                let more = match failures.len() - 1 {
                    0 => String::new(),
                    count => more_count(count),
                };
                Some(trf!(
                    "Letzter Stand · {}{more}",
                    "Last state · {}{more}",
                    failure.describe()
                ))
            }
            None if unchecked => Some(unchecked_notice().to_owned()),
            None => (self.data.repos.is_empty()
                && accounts
                    .iter()
                    .any(|account| browser_auth::is_browser_account(&account.id)))
            .then(|| browser_setup_notice().to_owned()),
        };
        let message = match (message, denied) {
            (Some(message), Some(denied)) => Some(with_notice(Some(message), &denied)),
            (message, denied) => message.or(denied),
        };
        // Whatever else fails, an access the user cancelled is named while it is stored.
        let message = accounts
            .iter()
            .filter_map(|account| {
                let leftover = self.health.leftovers.get(&account.id)?;
                Some(leftover.notice(&account.login))
            })
            .fold(message, |message, notice| {
                Some(with_notice(message, &notice))
            });
        let oldest = accounts
            .iter()
            .map(|account| self.health.updated_at(&account.id))
            .min()
            .flatten()
            .unwrap_or_default()
            .to_owned();
        self.data.stale = stale;
        self.data.connectivity = connectivity;
        self.data.message = message;
        self.data.updated_at = oldest;
    }
}
