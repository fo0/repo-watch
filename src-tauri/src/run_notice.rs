//! Which completed runs the desktop shell reports, what the notification says, and what the
//! tray icon shows.

use crate::models::{Conclusion, Connectivity, Permission, Repo, Run, RunStatus, Snapshot};
use crate::{i18n::tr, refresh_interval::MAX_SECONDS};
use std::collections::{HashMap, HashSet};

/// How far this device's clock may run ahead of GitHub's before a run that ended right after
/// its repository came into view counts as older history.
const CLOCK_SKEW_SECONDS: i64 = 120;

/// The longest time between two reads of a repository that is no gap: the longest refresh
/// interval and some time to retry. After a longer one (sleep, no network) a run no snapshot
/// showed open is reported only if it ended this recently; the panel lists the rest.
const NEWS_SECONDS: i64 = MAX_SECONDS as i64 + 600;

/// What one worker cycle changes outside the panel.
#[derive(Debug, PartialEq)]
pub struct Cycle<'a> {
    /// The runs to report, each at most once per end.
    pub ended: Vec<&'a Run>,
    /// A shown repository has an open run.
    pub active: bool,
    /// The run that ended last failed, for a workflow of a shown repository.
    pub failed: bool,
}

/// Follows the worker's snapshots for one app session. Runs are known by their GitHub ID
/// alone, which is unique across accounts: a run that several accounts see ends once.
#[derive(Debug, Default)]
pub struct RunNotices {
    /// Runs the last snapshot showed open. A copy older than the run's known end does not
    /// count: an account that cannot refresh keeps showing its last known, open state.
    open: HashSet<u64>,
    /// The latest end seen of every completed run. Kept for the session, a few bytes per run,
    /// so a run that leaves the history and returns is not new.
    ended: HashMap<u64, End>,
    /// The GitHub repositories (`owner/name`) any account watches without a break.
    watched: HashMap<String, Watch>,
}

/// How a repository is watched, in UNIX seconds.
#[derive(Clone, Copy, Debug)]
struct Watch {
    /// An end from here on is new. By GitHub's clock where the repository's runs were read as
    /// the watch started, so this device's clock does not decide.
    since: i64,
    /// The last cycle in which an account that sees it was current, by the device's clock.
    current: i64,
}
impl Watch {
    /// From when on an end counts as new. After a gap the device's clock decides: one that
    /// runs far ahead of GitHub's then drops runs that ended in the gap.
    fn news_from(self, now: i64) -> i64 {
        if now - self.current > NEWS_SECONDS {
            self.since.max(now - NEWS_SECONDS)
        } else {
            self.since
        }
    }
}

/// A completed run as last seen: when it ended (UNIX seconds), its result and the start of the
/// attempt that ended.
#[derive(Debug)]
struct End {
    at: i64,
    conclusion: Option<Conclusion>,
    started: i64,
}
impl End {
    fn of(run: &Run) -> Self {
        Self {
            at: changed_at(run),
            conclusion: run.conclusion,
            started: seconds(run.started()),
        }
    }
}

impl RunNotices {
    /// Starts from the cached state: a run it shows open is reported when it ended while the
    /// app was closed, every other run of the first cycle is history.
    pub fn new(baseline: &Snapshot) -> Self {
        let mut notices = Self::default();
        notices.cycle(baseline, 0);
        notices.watched.clear();
        notices
    }

    /// Takes the worker's next snapshot, read from `now` (UNIX seconds) on.
    pub fn cycle<'a>(&mut self, snapshot: &'a Snapshot, now: i64) -> Cycle<'a> {
        let shown: HashSet<_> = snapshot
            .repos
            .iter()
            .filter(|repo| repo.selected)
            .map(|repo| repo.id.as_str())
            .collect();
        let names: HashMap<_, _> = snapshot
            .repos
            .iter()
            .map(|repo| (repo.id.as_str(), full_name(repo)))
            .collect();
        let (completed, open): (Vec<_>, Vec<_>) = snapshot
            .runs
            .iter()
            .filter(|run| shown.contains(run.repo_id.as_str()))
            .partition(|run| run.status == RunStatus::Completed);
        let mut ended: Vec<&Run> = vec![];
        for &run in &completed {
            let since = names
                .get(run.repo_id.as_str())
                .and_then(|name| self.watched.get(name))
                .map(|watch| watch.news_from(now));
            if self.is_new_end(run, since) && ended.iter().all(|known| known.id != run.id) {
                ended.push(run);
            }
        }
        for run in &completed {
            let known = self.ended.entry(run.id).or_insert_with(|| End::of(run));
            // The same end again may bring the attempt's start an older cache did not have.
            let end = End::of(run);
            if (end.at, end.started) > (known.at, known.started) {
                *known = end;
            }
        }
        self.watched = self.watched_from(snapshot, now);
        let open: Vec<_> = open
            .into_iter()
            .filter(|run| {
                self.ended
                    .get(&run.id)
                    .is_none_or(|end| changed_at(run) > end.at)
            })
            .collect();
        self.open = open.iter().map(|run| run.id).collect();
        Cycle {
            ended,
            active: open.iter().any(|run| run.status.is_open()),
            failed: a_workflow_fails(&names, &completed),
        }
    }

    fn watched_from(&self, snapshot: &Snapshot, now: i64) -> HashMap<String, Watch> {
        let mut watched: HashMap<String, Watch> = HashMap::new();
        for repo in watched_repos(snapshot) {
            let name = full_name(repo);
            let current = is_current(snapshot, &repo.account_id);
            let known = watched.get(&name).or_else(|| self.watched.get(&name));
            let mut watch = known.copied().unwrap_or_else(|| Watch {
                since: if current && !repo.unread {
                    last_end(snapshot, &repo.id)
                } else {
                    now - CLOCK_SKEW_SECONDS
                },
                current: now,
            });
            // A clock set back never leaves a time of the device in the future.
            watch.since = watch.since.min(now);
            watch.current = if current { now } else { watch.current.min(now) };
            watched.insert(name, watch);
        }
        watched
    }

    /// Whether a completed run ended since it was last seen: it was open, or it started and
    /// ended between two reads of a watched repository, not before `since`. A completed run
    /// that only got a later change time is not a new end; a later attempt or another result
    /// is. One that did no work is none either: GitHub also skips a run whose condition is
    /// false within seconds.
    fn is_new_end(&self, run: &Run, since: Option<i64>) -> bool {
        let at = changed_at(run);
        let known = self.ended.get(&run.id);
        if known.is_some_and(|end| at <= end.at) {
            return false;
        }
        self.open.contains(&run.id)
            || run.conclusion != Some(Conclusion::Cancelled)
                && since.is_some_and(|since| at >= since)
                && known.is_none_or(|end| {
                    end.conclusion != run.conclusion || end.started < seconds(run.started())
                })
    }
}

/// Whether any workflow's last ended run failed; an older failure is settled by it, but not by
/// a run that was skipped or cancelled and so has no result. Accounts that see the same
/// repository count together, so one that cannot refresh keeps no old failure.
fn a_workflow_fails(names: &HashMap<&str, String>, completed: &[&Run]) -> bool {
    let mut latest: HashMap<_, &Run> = HashMap::new();
    let results = completed
        .iter()
        .filter(|run| run.conclusion != Some(Conclusion::Cancelled));
    for &run in results {
        let newest = latest
            .entry((names.get(run.repo_id.as_str()), run.workflow_id))
            .or_insert(run);
        if (changed_at(run), run.id) > (changed_at(newest), newest.id) {
            *newest = run;
        }
    }
    latest
        .values()
        .any(|run| run.conclusion == Some(Conclusion::Failure))
}

/// The shown repositories GitHub lets their account read. One without access starts over when
/// the access returns, like a newly connected one: what ended meanwhile is history.
fn watched_repos(snapshot: &Snapshot) -> impl Iterator<Item = &Repo> {
    let forbidden: HashSet<_> = snapshot
        .account_states
        .iter()
        .filter(|state| state.connectivity == Connectivity::Forbidden)
        .map(|state| state.account_id.as_str())
        .collect();
    snapshot.repos.iter().filter(move |repo| {
        repo.selected
            && repo.permission != Permission::Denied
            && !forbidden.contains(repo.account_id.as_str())
    })
}

/// The latest end among the runs GitHub just listed for a repository, by its clock. None ended
/// yet: every one that does is new.
fn last_end(snapshot: &Snapshot, repo_id: &str) -> i64 {
    let runs = snapshot.runs.iter();
    runs.filter(|run| run.repo_id == repo_id && run.status == RunStatus::Completed)
        .map(changed_at)
        .max()
        .unwrap_or(i64::MIN)
}

/// Whether an account's data comes from its last refresh. One without a state of its own
/// follows the snapshot's summary.
fn is_current(snapshot: &Snapshot, account_id: &str) -> bool {
    let state = snapshot
        .account_states
        .iter()
        .find(|state| state.account_id == account_id);
    state.map_or(!snapshot.stale, |state| !state.stale)
}

fn full_name(repo: &Repo) -> String {
    format!("{}/{}", repo.owner, repo.name)
}

/// GitHub's last change of a run (UNIX seconds); for a completed run its end.
fn changed_at(run: &Run) -> i64 {
    seconds(&run.updated_at)
}

fn seconds(at: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(at).map_or(i64::MIN, |at| at.timestamp())
}

/// Title and body for a completed `run`: the title names the repository as `owner/name`, the
/// body the workflow, how it ended, its branch and how long it ran, e.g. „Build:
/// Fehlgeschlagen · main · 4:10 min“. Falls back to the app name when the run's repository is
/// not in `repos`; an unknown branch or time is left out.
pub fn completion_notice(run: &Run, repos: &[Repo]) -> (String, String) {
    let title = repos
        .iter()
        .find(|repo| repo.id == run.repo_id)
        .map_or_else(|| "RepoWatch".to_owned(), full_name);
    let facts = [
        Some(result_label(run.conclusion).to_owned()),
        Some(run.branch.clone()).filter(|branch| !branch.is_empty()),
        run_time(run),
    ];
    let facts: Vec<_> = facts.into_iter().flatten().collect();
    (title, format!("{}: {}", run.name, facts.join(" · ")))
}

/// How a run ended, in the panel's words (`statusLabel` in src/lib/runs.ts).
fn result_label(conclusion: Option<Conclusion>) -> &'static str {
    match conclusion {
        Some(Conclusion::Success) => tr("Erfolgreich", "Succeeded"),
        Some(Conclusion::Failure) => tr("Fehlgeschlagen", "Failed"),
        Some(Conclusion::Cancelled) => tr("Abgebrochen", "Cancelled"),
        None => tr("Beendet", "Finished"),
    }
}

/// The latest attempt's run time as the panel writes it (`duration` in src/lib/runs.ts):
/// `4:10 min`, from an hour on `2:05 h`, from a day on whole hours.
fn run_time(run: &Run) -> Option<String> {
    let at = |time: &str| chrono::DateTime::parse_from_rfc3339(time).ok();
    let time = (at(&run.updated_at)? - at(run.started())?).num_seconds();
    let (hours, minutes) = (time / 3600, time / 60 % 60);
    match time {
        ..=0 => None,
        1..3600 => Some(format!("{minutes}:{:02} min", time % 60)),
        3600..86400 => Some(format!("{hours}:{minutes:02} h")),
        _ => Some(format!("{hours} h")),
    }
}

#[cfg(test)]
mod tests;
