//! Repositories the user hid from the panel lists (ADR-0008). They live in the app settings
//! row (`AppSettings::hidden_repos`); a hidden repository gives up its automatic place, and
//! only a favorite keeps it selected.
use super::LiveStore;
use crate::i18n::tr;
use crate::{auto_repos::auto_select, github::Transport, models::*};
use std::collections::BTreeMap;

/// Hidden repositories kept at most; far below the settings row's size limit.
pub(super) const MAX_HIDDEN_REPOS: usize = 1000;
/// Longest account or repository ID a request may name.
const MAX_ID_CHARS: usize = 200;
pub(super) fn hidden_too_many() -> &'static str {
    tr(
        "Zu viele ausgeblendete Repositories.",
        "Too many hidden repositories.",
    )
}
pub(super) fn hidden_unknown() -> &'static str {
    tr("Repository nicht gefunden.", "Repository not found.")
}

fn valid_id(value: &str) -> bool {
    !value.trim().is_empty()
        && value.chars().count() <= MAX_ID_CHARS
        && !value.chars().any(char::is_control)
}

impl<T: Transport> LiveStore<T> {
    /// Hides a repository of a connected account from the panel lists, or shows it again,
    /// and re-applies the automatic selection to the known catalog at once; the next refresh
    /// loads a repository that moved up. Hiding needs a known repository; showing one that is
    /// no longer hidden changes nothing.
    pub fn set_repo_hidden(
        &mut self,
        account_id: String,
        repo_id: String,
        hidden: bool,
    ) -> Result<Snapshot, String> {
        if !valid_id(&account_id) || !valid_id(&repo_id) {
            return Err(hidden_unknown().into());
        }
        let known = self
            .hidden
            .iter()
            .position(|entry| entry.matches(&account_id, &repo_id));
        let mut next = self.hidden.clone();
        match (hidden, known) {
            (true, Some(_)) | (false, None) => return Ok(self.snapshot()),
            (true, None) => {
                let repo = self
                    .data
                    .repos
                    .iter()
                    .find(|repo| repo.id == repo_id && repo.account_id == account_id)
                    .filter(|repo| self.data.accounts.iter().any(|a| a.id == repo.account_id))
                    .ok_or(hidden_unknown())?;
                if next.len() >= MAX_HIDDEN_REPOS {
                    return Err(hidden_too_many().into());
                }
                next.push(HiddenRepo {
                    account_id,
                    repo_id: repo_id.clone(),
                    owner: repo.owner.clone(),
                    name: repo.name.clone(),
                });
            }
            (false, Some(index)) => {
                next.remove(index);
            }
        }
        self.save_hidden(next)?;
        // The repository hidden now also loses the session's „opened from the search“ hold;
        // a hidden one opened from the search later keeps its own.
        if hidden {
            self.browsed.retain(|id| id != repo_id);
        }
        self.reselect();
        Ok(self.snapshot())
    }

    /// Hidden repositories of connected accounts; an entry left by an account whose removal
    /// could not be saved never shows.
    pub(super) fn hidden_of_accounts(&self) -> Vec<HiddenRepo> {
        self.hidden
            .iter()
            .filter(|entry| self.data.accounts.iter().any(|a| a.id == entry.account_id))
            .cloned()
            .collect()
    }

    /// Drops a disconnected account's entries. Best effort: the account is gone either way,
    /// and an entry the row still holds stays out of the snapshot (`hidden_of_accounts`).
    pub(super) fn forget_hidden(&mut self, account_id: &str) {
        if !self
            .hidden
            .iter()
            .any(|entry| entry.account_id == account_id)
        {
            return;
        }
        let kept: Vec<_> = self
            .hidden
            .iter()
            .filter(|entry| entry.account_id != account_id)
            .cloned()
            .collect();
        if self.save_hidden(kept.clone()).is_err() {
            self.hidden = kept;
        }
    }

    /// Writes the list into the settings row, keeping its other preferences.
    fn save_hidden(&mut self, hidden: Vec<HiddenRepo>) -> Result<(), String> {
        let settings = self.update_app_settings(|settings| settings.hidden_repos = hidden)?;
        self.hidden = settings.hidden_repos;
        Ok(())
    }

    /// The selected repositories by ID, each with its `unread` mark, for `selection_changed`.
    pub(super) fn selection(&self) -> BTreeMap<String, bool> {
        let selected = self.data.repos.iter().filter(|repo| repo.selected);
        selected
            .map(|repo| (repo.id.clone(), repo.unread))
            .collect()
    }

    /// Settles a changed selection; `before` is the earlier one. A newly selected repository's
    /// runs left the snapshot when it was deselected, so the next refresh loads its metadata
    /// and its initial history instead of following its old timers; until both were read it is
    /// `unread`. Returns whether there is one.
    pub(super) fn selection_changed(&mut self, before: &BTreeMap<String, bool>) -> bool {
        let mut added = false;
        for repo in &mut self.data.repos {
            let known = before.get(&repo.id).copied();
            if repo.selected && known.is_none() {
                added = true;
                self.schedule.metadata_now(&repo.id);
                self.history_since.remove(&repo.id);
                self.poll_at.remove(&repo.id);
            }
            repo.unread =
                repo.selected && repo.permission != Permission::Denied && known.unwrap_or(true);
        }
        added
    }

    /// The automatic selection over the known catalog, as the next listing would make it
    /// (hidden repositories and owner filters included), keeping the repositories opened from
    /// the search. A newly selected repository wakes the desktop worker, whose refresh loads
    /// it (`selection_changed`); a deselected one's runs leave the snapshot, as a refresh
    /// would drop them, and so do its failures. An account whose failed read went with them is
    /// settled by its listing instead.
    pub(super) fn reselect(&mut self) {
        let before = self.selection();
        auto_select(
            &mut self.data.repos,
            &self.data.pins,
            &self.hidden,
            &self.owner_filters,
        );
        self.keep_browsed();
        self.wake |= self.selection_changed(&before);
        let selected = self.selection();
        self.data
            .runs
            .retain(|run| selected.contains_key(&run.repo_id));
        for account in self.health.selection_changed(&self.data.repos) {
            self.schedule.catalog_now(&account);
        }
        self.summarize();
        self.persist();
    }
}
