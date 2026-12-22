//! Which completed runs the desktop shell reports, what the notification says, and what the
//! tray icon shows.

use crate::models::{Conclusion, Repo, Run, RunStatus, Snapshot};
use crate::trf;
use std::collections::{HashMap, HashSet};

/// What one worker cycle changes outside the panel.
#[derive(Debug, PartialEq)]
pub struct Cycle<'a> {
    /// The runs to report, each at most once per end.
    pub ended: Vec<&'a Run>,
    /// A shown repository has an open run.
    pub active: bool,
    pub failed: bool,
}

/// Follows the worker's snapshots for one app session. Runs are known by their GitHub ID
/// alone, which is unique across accounts: a run that several accounts see ends once.
#[derive(Debug, Default)]
pub struct RunNotices {
    /// Runs the last snapshot showed open. A copy older than the run's known end does not
    /// count: an account that cannot refresh keeps showing its last known, open state.
    open: HashSet<u64>,
    /// The latest end (UNIX seconds) seen of every completed run. Kept for the session, a few
    /// bytes per run, so a run that leaves the history and returns is not new.
    ended: HashMap<u64, i64>,
}

impl RunNotices {
    /// Starts from the cached state, so a run that ended while the app was closed is reported.
    pub fn new(baseline: &Snapshot) -> Self {
        let mut notices = Self::default();
        notices.cycle(baseline);
        notices
    }

    /// Takes the worker's next snapshot.
    pub fn cycle<'a>(&mut self, snapshot: &'a Snapshot) -> Cycle<'a> {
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
        let mut ended = vec![];
        for &run in &completed {
            let at = changed_at(run);
            if self.ended.get(&run.id).is_some_and(|known| at <= *known) {
                continue;
            }
            self.ended.insert(run.id, at);
            if self.open.contains(&run.id) {
                ended.push(run);
            }
        }
        self.open = open
            .iter()
            .filter(|run| {
                self.ended
                    .get(&run.id)
                    .is_none_or(|end| changed_at(run) > *end)
            })
            .map(|run| run.id)
            .collect();
        Cycle {
            ended,
            active: open.iter().any(|run| run.status.is_open()),
            failed: completed
                .iter()
                .any(|run| run.conclusion == Some(Conclusion::Failure)),
        }
    }
}

/// GitHub's last change of a run (UNIX seconds); for a completed run its end.
fn changed_at(run: &Run) -> i64 {
    chrono::DateTime::parse_from_rfc3339(&run.updated_at).map_or(i64::MIN, |at| at.timestamp())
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
        let snapshot = shared(runs);
        let cycle = notices.cycle(&snapshot);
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
}
