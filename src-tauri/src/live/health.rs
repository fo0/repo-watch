//! Freshness and catalog completeness per account, sent as `Snapshot.accountStates`.
use crate::models::{Account, AccountState, Connectivity};
use std::collections::{BTreeMap, BTreeSet};

/// What the last refresh left for each account. Session-only like the timers: after a
/// restart every account is stale until its first refresh, which lists its catalog again.
#[derive(Clone, Debug, Default)]
pub(super) struct Health {
    /// Accounts showing their last known data, with what keeps them from refreshing.
    failing: BTreeMap<String, Connectivity>,
    /// Accounts whose last repository listing was cut at the page budget.
    truncated: BTreeSet<String>,
    /// When each account last refreshed without a failure (RFC 3339).
    updated: BTreeMap<String, String>,
}
impl Health {
    /// An account loaded from the cache: its data is from `updated_at` and not checked yet.
    pub(super) fn cached(&mut self, account: &str, updated_at: &str) {
        self.fail(account, false);
        self.updated
            .insert(account.to_owned(), updated_at.to_owned());
    }
    /// Settles a refresh: only the accounts with a failing scope in it stay stale, each
    /// failure given as its account and whether it was unauthorized; the others are current
    /// as of `at`.
    pub(super) fn settle<'a>(
        &mut self,
        accounts: &[Account],
        failures: impl Iterator<Item = (&'a str, bool)>,
        at: &str,
    ) {
        self.failing.clear();
        for (account, unauthorized) in failures {
            self.fail(account, unauthorized);
        }
        for account in accounts {
            if !self.failing.contains_key(&account.id) {
                self.updated.insert(account.id.clone(), at.to_owned());
            }
        }
    }
    /// A scope of the account failed; an unauthorized answer outweighs every other failure.
    pub(super) fn fail(&mut self, account: &str, unauthorized: bool) {
        let state = self
            .failing
            .entry(account.to_owned())
            .or_insert(Connectivity::Offline);
        if unauthorized {
            *state = Connectivity::Forbidden;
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
    /// A removed account leaves nothing behind.
    pub(super) fn forget(&mut self, account: &str) {
        self.failing.remove(account);
        self.truncated.remove(account);
        self.updated.remove(account);
    }
    pub(super) fn stale(&self, account: &str) -> bool {
        self.failing.contains_key(account)
    }
    /// One entry per connected account, in account order.
    pub(super) fn states(&self, accounts: &[Account]) -> Vec<AccountState> {
        accounts
            .iter()
            .map(|account| {
                let failing = self.failing.get(&account.id);
                AccountState {
                    account_id: account.id.clone(),
                    stale: failing.is_some(),
                    connectivity: failing.copied().unwrap_or(Connectivity::Online),
                    updated_at: self.updated.get(&account.id).cloned(),
                    repos_truncated: self.truncated.contains(&account.id),
                }
            })
            .collect()
    }
}
