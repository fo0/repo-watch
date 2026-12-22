//! How soon the desktop worker refreshes again.
use super::LiveStore;
use crate::{
    github::Transport,
    models::{Connectivity, Permission},
    refresh_interval::worker_seconds,
};

impl<T: Transport> LiveStore<T> {
    /// Whether the panel shows an open run (queued, running, waiting; not stuck), or a started
    /// run is still being followed, so a refresh is due every 15 seconds
    /// (`refresh_interval::OPEN_RUN_SECONDS`). Matches `snapshot`: a denied repository's
    /// frozen open runs do not count.
    pub(super) fn has_open_run(&self) -> bool {
        let open = self.data.runs.iter().any(|run| {
            run.status.is_open()
                && !self
                    .data
                    .repos
                    .iter()
                    .any(|repo| repo.id == run.repo_id && repo.permission == Permission::Denied)
        });
        // A started run the history does not list yet, e.g. after its first follow-up read
        // failed, is followed at the open-run pace too, as long as a refresh still reads it.
        open || self.tracked.values().any(|tracker| {
            self.data.repos.iter().any(|repo| {
                repo.id == tracker.repo_id && repo.selected && repo.permission != Permission::Denied
            })
        })
    }
    /// Whether the next metadata read of a repository may bring a workflow file GitHub did not
    /// give yet. It fails no account, so `Health::retry` does not know of it.
    fn awaits_file(&self) -> bool {
        self.data.repos.iter().any(|repo| {
            self.schedule.metadata_partial(&repo.id)
                && repo.selected
                && repo.permission != Permission::Denied
                && self.health.connectivity(&repo.account_id) != Connectivity::Forbidden
        })
    }
    /// Seconds the desktop worker waits before its next refresh, read after every refresh and
    /// command; none when a repository just moved up into the selection. Coming back early
    /// reads only what is due: an idle repository keeps its interval.
    pub fn worker_wait(&self) -> u64 {
        if self.wake {
            return 0;
        }
        // An `unread` repository needs no case of its own: while a read of it fails, its
        // account does.
        worker_seconds(
            self.has_open_run(),
            self.health.retry() || self.awaits_file(),
            self.refresh_seconds,
        )
    }
}
