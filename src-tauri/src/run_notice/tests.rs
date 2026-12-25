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
fn names_repository_workflow_result_branch_and_time() {
    let repos = [
        repo("r1", "example-org", "other"),
        repo("r2", "example-org", "demo-app"),
    ];
    let failed = Run {
        conclusion: Some(Conclusion::Failure),
        ..run("r2")
    };
    assert_eq!(
        completion_notice(&failed, &repos),
        (
            "example-org/demo-app".into(),
            "Build: Fehlgeschlagen · main · 5:00 min".into()
        )
    );
}

#[test]
fn falls_back_to_the_app_name_for_an_unknown_repository() {
    assert_eq!(completion_notice(&run("missing"), &[]).0, "RepoWatch");
}

#[test]
fn says_how_a_run_ended_in_the_language_in_effect() {
    let words = |conclusion| {
        let run = Run {
            conclusion,
            branch: String::new(),
            updated_at: String::new(),
            ..run("missing")
        };
        let german = completion_notice(&run, &[]).1;
        let english =
            crate::i18n::with_locale(crate::i18n::Locale::En, || completion_notice(&run, &[]).1);
        (german, english)
    };
    for (conclusion, german, english) in [
        (Some(Conclusion::Success), "Erfolgreich", "Succeeded"),
        (Some(Conclusion::Failure), "Fehlgeschlagen", "Failed"),
        (Some(Conclusion::Cancelled), "Abgebrochen", "Cancelled"),
        (None, "Beendet", "Finished"),
    ] {
        // Without a branch and a readable time the result stands alone.
        assert_eq!(
            words(conclusion),
            (format!("Build: {german}"), format!("Build: {english}"))
        );
    }
}

#[test]
fn writes_the_time_of_the_latest_attempt_like_the_panel() {
    let took = |seconds: i64| {
        run_time(&Run {
            // A re-run keeps the creation time of its first attempt.
            started_at: Some(time(0)),
            updated_at: time(seconds),
            ..run("r1")
        })
    };
    for (seconds, text) in [
        (1, "0:01 min"),
        (250, "4:10 min"),
        (3_599, "59:59 min"),
        (3_600, "1:00 h"),
        (7_500, "2:05 h"),
        (86_399, "23:59 h"),
        (90_000, "25 h"),
    ] {
        assert_eq!(took(seconds).as_deref(), Some(text));
    }
    assert_eq!(took(0), None);
    assert_eq!(took(-5), None);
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
    // Nor does it keep the tray on „läuft“.
    assert!(!notices.cycle(&shared(&frozen), START).active);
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
    for repo in &mut hidden.repos {
        repo.selected = false;
    }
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
        assert_eq!(reported_at(&mut notices, &back, 4_500), expected);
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
    // A skipped or cancelled run has no result that could settle a failure.
    assert!(failed(&[old.clone(), done("a:1", 31, Cancelled, 0)]));
    assert!(!failed(&[done("a:1", 31, Cancelled, 0)]));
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

#[test]
fn a_long_gap_reports_only_what_was_known_open() {
    use Conclusion::Success;
    let mut notices = RunNotices::new(&shared(&[open("a:1", 30, 0)]));
    reported(&mut notices, &[open("a:1", 30, 0)]);
    // The device slept or was offline over a weekend while many runs ended.
    let weekend = 60 * 60 * 60;
    let mut runs: Vec<_> = (100..150)
        .map(|id| done("a:1", id, Success, (id as i64 - 90) * 1_000))
        .collect();
    runs.push(done("a:1", 30, Success, 20));
    runs.push(done("a:1", 200, Success, weekend - 300));
    assert_eq!(
        reported_at(&mut notices, &shared(&runs), weekend),
        [30, 200]
    );
}

#[test]
fn a_long_time_offline_is_a_gap_although_the_worker_goes_on() {
    use Conclusion::Success;
    let mut notices = RunNotices::new(&shared(&[]));
    reported(&mut notices, &[]);
    let offline = Snapshot {
        stale: true,
        ..shared(&[])
    };
    let weekend = 60 * 60 * 60;
    for now in (60..weekend).step_by(3_000) {
        assert!(reported_at(&mut notices, &offline, now).is_empty());
    }
    let runs = [
        done("a:1", 100, Success, 30_000),
        done("a:1", 200, Success, weekend - 300),
    ];
    assert_eq!(reported_at(&mut notices, &shared(&runs), weekend), [200]);
}

#[test]
fn a_clock_hours_off_misses_no_run_and_reports_no_history() {
    use Conclusion::Success;
    let history = || done("a:1", 90, Success, -30);
    for (known, off) in [
        (vec![], 6 * 3_600),
        (vec![history()], 6 * 3_600),
        (vec![history()], -6 * 3_600),
    ] {
        let mut notices = RunNotices::new(&shared(&[]));
        let mut runs = known;
        assert!(reported_at(&mut notices, &shared(&runs), off).is_empty());
        for read in 1..=20 {
            let now = read * 600;
            runs.push(done("a:1", 100 + read as u64, Success, now - 30));
            let news = reported_at(&mut notices, &shared(&runs), now + off);
            assert_eq!(news, [100 + read as u64], "off {off}, read {read}");
        }
    }
}

#[test]
fn a_corrected_clock_does_not_hide_a_gap() {
    use Conclusion::Success;
    let hour = 3_600;
    let mut notices = RunNotices::new(&shared(&[]));
    reported_at(&mut notices, &shared(&[]), 12 * hour);
    let offline = Snapshot {
        stale: true,
        ..shared(&[])
    };
    reported_at(&mut notices, &offline, 0);
    let runs: Vec<_> = (1..=10)
        .map(|id| done("a:1", id, Success, id as i64 * hour))
        .collect();
    assert_eq!(reported_at(&mut notices, &shared(&runs), 11 * hour), [10]);
}

#[test]
fn runs_that_were_not_read_when_the_watch_began_are_history() {
    use Conclusion::Success;
    let mut unread = shared(&[]);
    for repo in &mut unread.repos {
        repo.unread = true;
    }
    let offline = Snapshot {
        stale: true,
        ..shared(&[])
    };
    for first in [unread, offline] {
        let mut notices = RunNotices::new(&shared(&[]));
        reported_at(&mut notices, &first, 0);
        let read = shared(&[done("a:1", 30, Success, -600), done("a:1", 31, Success, 40)]);
        assert_eq!(reported_at(&mut notices, &read, 60), [31]);
    }
}

#[test]
fn a_run_github_skipped_is_reported_only_if_it_was_open() {
    use Conclusion::Cancelled;
    let mut notices = RunNotices::new(&shared(&[open("a:1", 30, 0)]));
    reported(&mut notices, &[open("a:1", 30, 0)]);
    let ended = [
        done("a:1", 30, Cancelled, 20),
        done("a:1", 31, Cancelled, 25),
    ];
    assert_eq!(reported_at(&mut notices, &shared(&ended), 30), [30]);
}

#[test]
fn a_start_the_cache_did_not_know_is_no_new_attempt() {
    use Conclusion::Failure;
    // Cached by a version without `startedAt`: a re-run.
    let cached = done("a:1", 30, Failure, 10);
    let mut notices = RunNotices::new(&shared(std::slice::from_ref(&cached)));
    let read = Run {
        started_at: Some(time(5)),
        ..cached
    };
    assert!(reported_at(&mut notices, &shared(std::slice::from_ref(&read)), 60).is_empty());
    let touched = Run {
        updated_at: time(90),
        ..read
    };
    assert!(reported_at(&mut notices, &shared(&[touched]), 120).is_empty());
}

#[test]
fn an_account_that_joins_does_not_silence_a_run_of_a_watched_repository() {
    use Conclusion::Success;
    let mut alone = shared(&[]);
    alone.repos.truncate(1);
    let mut notices = RunNotices::new(&alone);
    reported_at(&mut notices, &alone, 0);
    // The second account reads the end first; the first one follows at its own pace.
    let joined = shared(&[done("b:1", 31, Success, 300)]);
    assert_eq!(reported_at(&mut notices, &joined, 600), [31]);
    let both = shared(&[done("b:1", 31, Success, 300), done("a:1", 31, Success, 300)]);
    assert!(reported_at(&mut notices, &both, 660).is_empty());
}
