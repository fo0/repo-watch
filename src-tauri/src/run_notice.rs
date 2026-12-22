//! Which completed runs the desktop shell reports, what the notification says, and what the
//! tray icon shows.

use crate::models::{Conclusion, Connectivity, Permission, Repo, Run, RunStatus, Snapshot};
use crate::trf;
use std::collections::{HashMap, HashSet};

/// How far this device's clock may run ahead of GitHub's before a run that ended right after
/// its repository came into view counts as older history.
const CLOCK_SKEW_SECONDS: i64 = 120;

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
    /// Since when (UNIX seconds) each repository is watched without a break. The time counts,
    /// not the previous cycle: an idle repository is read less often than the worker runs.
    watched: HashMap<String, i64>,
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
        let (completed, open): (Vec<_>, Vec<_>) = snapshot
            .runs
            .iter()
            .filter(|run| shown.contains(run.repo_id.as_str()))
            .partition(|run| run.status == RunStatus::Completed);
        let mut ended: Vec<&Run> = vec![];
        for &run in &completed {
            if self.is_new_end(run) && ended.iter().all(|known| known.id != run.id) {
                ended.push(run);
            }
        }
        for run in &completed {
            let known = self.ended.entry(run.id).or_insert_with(|| End::of(run));
            if changed_at(run) > known.at {
                *known = End::of(run);
            }
        }
        self.watched = watched_repos(snapshot)
            .map(|repo| {
                // A clock set back moves the start along, so it never lies in the future.
                let since = self
                    .watched
                    .get(&repo.id)
                    .map_or(now, |since| now.min(*since));
                (repo.id.clone(), since)
            })
            .collect();
        self.open = open
            .iter()
            .filter(|run| {
                self.ended
                    .get(&run.id)
                    .is_none_or(|end| changed_at(run) > end.at)
            })
            .map(|run| run.id)
            .collect();
        Cycle {
            ended,
            active: open.iter().any(|run| run.status.is_open()),
            failed: a_workflow_fails(snapshot, &completed),
        }
    }

    /// Whether a completed run ended since it was last seen: it was open, or it started and
    /// ended between two reads of a repository that was watched already. A completed run that
    /// only got a later change time is not a new end; a later attempt or another result is.
    fn is_new_end(&self, run: &Run) -> bool {
        let at = changed_at(run);
        let known = self.ended.get(&run.id);
        if known.is_some_and(|end| at <= end.at) {
            return false;
        }
        self.open.contains(&run.id)
            || known.is_none_or(|end| {
                end.conclusion != run.conclusion || end.started < seconds(run.started())
            }) && self
                .watched
                .get(&run.repo_id)
                .is_some_and(|since| at >= since - CLOCK_SKEW_SECONDS)
    }
}

/// Whether any workflow's last ended run failed; an older failure is settled by it. Accounts
/// that see the same repository count together, so one that cannot refresh keeps no old failure.
fn a_workflow_fails(snapshot: &Snapshot, completed: &[&Run]) -> bool {
    let names: HashMap<_, _> = snapshot
        .repos
        .iter()
        .map(|repo| (repo.id.as_str(), (repo.owner.as_str(), repo.name.as_str())))
        .collect();
    let mut latest: HashMap<_, &Run> = HashMap::new();
    for &run in completed {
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

/// GitHub's last change of a run (UNIX seconds); for a completed run its end.
fn changed_at(run: &Run) -> i64 {
    seconds(&run.updated_at)
}

fn seconds(at: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(at).map_or(i64::MIN, |at| at.timestamp())
}

/// Title and body for a completed `run`: the title names the repository as `owner/name`,
/// the body the workflow. Falls back to the app name when the run's repository is not
/// in `repos`.
pub fn completion_notice(run: &Run, repos: &[Repo]) -> (String, String) {
    let title = repos
        .iter()
        .find(|repo| repo.id == run.repo_id)
        .map_or_else(
            || "RepoWatch".to_owned(),
            |repo| format!("{}/{}", repo.owner, repo.name),
        );
    let name = &run.name;
    (title, trf!("{name}: Run beendet.", "{name}: run finished."))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Permission, RunStatus};

    fn repo(id: &str, owner: &str, name: &str) -> Repo {
        Repo {
            id: id.into(),
            account_id: "account-1".into(),
            owner: owner.into(),
            name: name.into(),
            default_branch: "main".into(),
            pushed_at: None,
            selected: true,
            unread: false,
            permission: Permission::Write,
        }
    }

    fn run(repo_id: &str) -> Run {
        Run {
            id: 1,
            repo_id: repo_id.into(),
            workflow_id: 7,
            name: "Build".into(),
            branch: "main".into(),
            status: RunStatus::Completed,
            conclusion: None,
            created_at: "2026-11-03T10:00:00Z".into(),
            started_at: None,
            updated_at: "2026-11-03T10:05:00Z".into(),
            html_url: "https://github.com/example-org/demo-app/actions/runs/1".into(),
        }
    }

    #[test]
    fn names_the_repository_and_the_workflow() {
        let repos = [
            repo("r1", "example-org", "other"),
            repo("r2", "example-org", "demo-app"),
        ];
        assert_eq!(
            completion_notice(&run("r2"), &repos),
            ("example-org/demo-app".into(), "Build: Run beendet.".into())
        );
    }

    #[test]
    fn falls_back_to_the_app_name_for_an_unknown_repository() {
        assert_eq!(
            completion_notice(&run("missing"), &[]),
            ("RepoWatch".into(), "Build: Run beendet.".into())
        );
    }

    #[test]
    fn speaks_english_when_chosen() {
        let notice = crate::i18n::with_locale(crate::i18n::Locale::En, || {
            completion_notice(&run("missing"), &[])
        });
        assert_eq!(notice.1, "Build: run finished.");
    }

    const START: i64 = 1_800_000_000;

    fn time(offset: i64) -> String {
        chrono::DateTime::from_timestamp(START + offset, 0)
            .unwrap()
            .to_rfc3339()
    }
    fn open(repo_id: &str, id: u64, updated: i64) -> Run {
        Run {
            id,
            status: RunStatus::InProgress,
            updated_at: time(updated),
            ..run(repo_id)
        }
    }
    fn done(repo_id: &str, id: u64, conclusion: Conclusion, updated: i64) -> Run {
        Run {
            status: RunStatus::Completed,
            conclusion: Some(conclusion),
            ..open(repo_id, id, updated)
        }
    }
    /// Two accounts that both see one repository, as `a:1` and `b:1`.
    fn shared(runs: &[Run]) -> Snapshot {
        Snapshot {
            repos: vec![
                repo("a:1", "example-org", "demo-app"),
                repo("b:1", "example-org", "demo-app"),
            ],
            runs: runs.to_vec(),
            ..crate::DemoStore::new().snapshot()
        }
    }
    fn reported(notices: &mut RunNotices, runs: &[Run]) -> Vec<u64> {
        reported_at(notices, &shared(runs), 0)
    }
    fn reported_at(notices: &mut RunNotices, snapshot: &Snapshot, now: i64) -> Vec<u64> {
        let cycle = notices.cycle(snapshot, START + now);
        cycle.ended.iter().map(|run| run.id).collect()
    }

    #[test]
    fn a_run_two_accounts_see_is_reported_once() {
        use Conclusion::Success;
        let mut notices = RunNotices::new(&shared(&[open("a:1", 30, 0), open("b:1", 30, 0)]));
        // The second account reads the end one cycle later than the first.
        let late = [done("a:1", 30, Success, 10), open("b:1", 30, 0)];
        assert_eq!(reported(&mut notices, &late), [30]);
        let both = [done("a:1", 30, Success, 10), done("b:1", 30, Success, 10)];
        assert!(reported(&mut notices, &both).is_empty());
        // Both read an end in the same cycle.
        let mut notices = RunNotices::new(&shared(&[open("a:1", 30, 0), open("b:1", 30, 0)]));
        assert_eq!(reported(&mut notices, &both), [30]);
    }

    #[test]
    fn a_frozen_open_copy_never_repeats_a_report() {
        use Conclusion::Success;
        let mut notices = RunNotices::new(&shared(&[open("a:1", 30, 0), open("b:1", 30, 0)]));
        let frozen = [done("a:1", 30, Success, 10), open("b:1", 30, 0)];
        assert_eq!(reported(&mut notices, &frozen), [30]);
        for _ in 0..5 {
            assert!(reported(&mut notices, &frozen).is_empty());
        }
    }

    #[test]
    fn a_rerun_seen_open_is_reported_again() {
        use Conclusion::{Failure, Success};
        let mut notices = RunNotices::new(&shared(&[open("a:1", 30, 0)]));
        assert_eq!(
            reported(&mut notices, &[done("a:1", 30, Failure, 10)]),
            [30]
        );
        assert!(reported(&mut notices, &[open("a:1", 30, 60)]).is_empty());
        assert_eq!(
            reported(&mut notices, &[done("a:1", 30, Success, 90)]),
            [30]
        );
    }

    #[test]
    fn a_run_known_open_from_the_cache_is_reported_once() {
        use Conclusion::Success;
        let mut notices = RunNotices::new(&shared(&[open("a:1", 30, 0)]));
        let history = [done("a:1", 30, Success, 10), done("a:1", 29, Success, 5)];
        assert_eq!(reported(&mut notices, &history), [30]);
        assert!(reported(&mut notices, &history).is_empty());
    }

    #[test]
    fn a_run_that_starts_and_ends_between_two_reads_is_reported_once() {
        use Conclusion::Failure;
        let mut notices = RunNotices::new(&shared(&[]));
        assert!(reported(&mut notices, &[]).is_empty());
        // The worker keeps its 15 s pace for another repository; this one is read later.
        for now in [15, 30, 600] {
            assert!(reported_at(&mut notices, &shared(&[]), now).is_empty());
        }
        let ended = shared(&[done("b:1", 31, Failure, 360), done("a:1", 31, Failure, 360)]);
        assert_eq!(reported_at(&mut notices, &ended, 615), [31]);
        assert!(reported_at(&mut notices, &ended, 630).is_empty());
    }

    #[test]
    fn history_is_never_reported() {
        use Conclusion::Success;
        // The first cycle after start, however recent the run.
        let mut notices = RunNotices::new(&shared(&[]));
        assert!(reported(&mut notices, &[done("a:1", 29, Success, -5)]).is_empty());
        // An old run that enters the history, and a known one that leaves it and returns.
        let old = [done("a:1", 12, Success, -5_000)];
        assert!(reported_at(&mut notices, &shared(&old), 60).is_empty());
        let known = [done("a:1", 29, Success, -5)];
        assert!(reported_at(&mut notices, &shared(&known), 120).is_empty());
        // A repository that was hidden or not selected brings its history along.
        let mut hidden = shared(&[]);
        hidden.repos[0].selected = false;
        assert!(reported_at(&mut notices, &hidden, 600).is_empty());
        let shown = shared(&[done("a:1", 40, Success, 590)]);
        assert!(reported_at(&mut notices, &shown, 615).is_empty());
        let later = shared(&[done("a:1", 41, Success, 620)]);
        assert_eq!(reported_at(&mut notices, &later, 630), [41]);
    }

    #[test]
    fn an_account_that_gets_its_access_back_brings_history() {
        use Conclusion::Success;
        let with = |connectivity, permission, runs: &[Run]| {
            let mut snapshot = shared(runs);
            snapshot.repos.truncate(1);
            snapshot.repos[0].permission = permission;
            snapshot.account_states = vec![crate::models::AccountState {
                account_id: "account-1".into(),
                stale: connectivity != Connectivity::Online,
                connectivity,
                updated_at: None,
                repos_truncated: false,
            }];
            snapshot
        };
        let online = |runs: &[Run]| with(Connectivity::Online, Permission::Write, runs);
        for (blocked, reports) in [
            (with(Connectivity::Forbidden, Permission::Write, &[]), false),
            (with(Connectivity::Online, Permission::Denied, &[]), false),
            // A lost network is no break: what ended meanwhile is reported.
            (with(Connectivity::Offline, Permission::Write, &[]), true),
        ] {
            let mut notices = RunNotices::new(&online(&[]));
            reported_at(&mut notices, &online(&[]), 0);
            reported_at(&mut notices, &blocked, 60);
            let back = online(&[done("a:1", 50, Success, 4_000)]);
            let expected: &[u64] = if reports { &[50] } else { &[] };
            assert_eq!(reported_at(&mut notices, &back, 9_000), expected);
        }
    }

    #[test]
    fn a_rerun_that_ends_between_two_reads_is_reported_once() {
        use Conclusion::{Failure, Success};
        let mut notices = RunNotices::new(&shared(&[]));
        let first = [
            done("a:1", 30, Failure, -300),
            done("b:1", 30, Failure, -300),
        ];
        assert!(reported(&mut notices, &first).is_empty());
        // Only a later change time, no new result: GitHub touched the finished run.
        let touched = [done("a:1", 30, Failure, 20)];
        assert!(reported_at(&mut notices, &shared(&touched), 60).is_empty());
        // The second account still shows the first attempt, then reads the new one.
        let green = done("a:1", 30, Success, 90);
        let half = shared(&[done("b:1", 30, Failure, -300), green.clone()]);
        assert_eq!(reported_at(&mut notices, &half, 120), [30]);
        let both = shared(&[done("b:1", 30, Success, 90), green]);
        assert!(reported_at(&mut notices, &both, 180).is_empty());
        assert!(reported_at(&mut notices, &half, 240).is_empty());
        // The next attempt ends with the same result: its start tells it from a mere touch.
        let again = Run {
            started_at: Some(time(300)),
            ..done("a:1", 30, Success, 330)
        };
        assert_eq!(reported_at(&mut notices, &shared(&[again]), 360), [30]);
    }

    #[test]
    fn a_clock_set_back_does_not_silence_later_runs() {
        use Conclusion::Success;
        let mut notices = RunNotices::new(&shared(&[]));
        reported_at(&mut notices, &shared(&[]), 86_400);
        reported_at(&mut notices, &shared(&[]), 0);
        let ended = shared(&[done("a:1", 31, Success, 60)]);
        assert_eq!(reported_at(&mut notices, &ended, 90), [31]);
    }

    #[test]
    fn the_tray_shows_an_error_only_while_a_workflows_last_run_failed() {
        use Conclusion::{Cancelled, Failure, Success};
        let failed = |runs: &[Run]| {
            let snapshot = shared(runs);
            RunNotices::new(&snapshot).cycle(&snapshot, START).failed
        };
        let old = done("a:1", 30, Failure, -90_000);
        assert!(failed(std::slice::from_ref(&old)));
        assert!(!failed(&[done("a:1", 31, Success, 0), old.clone()]));
        assert!(!failed(&[old.clone(), done("a:1", 31, Cancelled, 0)]));
        // An open run settles nothing yet.
        assert!(failed(&[open("a:1", 31, 0), old.clone()]));
        // A re-run of an older run that fails is the latest result.
        let rerun = done("a:1", 30, Failure, 60);
        assert!(failed(&[done("a:1", 31, Success, 0), rerun]));
        // Another account's outdated copy of the same repository.
        assert!(!failed(&[
            done("a:1", 31, Success, 0),
            done("b:1", 30, Failure, -60)
        ]));
        // Another workflow of the repository keeps its own result.
        let other = Run {
            workflow_id: 8,
            ..old.clone()
        };
        assert!(failed(&[done("a:1", 31, Success, 0), other]));
        // Another repository does too, unless it is not shown.
        let mut snapshot = shared(&[done("a:1", 31, Success, 0), done("b:1", 30, Failure, -60)]);
        snapshot.repos[1].name = "other".into();
        assert!(RunNotices::new(&snapshot).cycle(&snapshot, START).failed);
        snapshot.repos[1].selected = false;
        assert!(!RunNotices::new(&snapshot).cycle(&snapshot, START).failed);
    }
}
