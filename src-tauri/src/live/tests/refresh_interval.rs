use super::harness::*;
use crate::live::schedule::{Schedule, METADATA_SECONDS, RETRY_SECONDS};
use crate::live::*;
use crate::run_history::{Cause, ScopeError};

#[test]
fn the_interval_is_validated_stored_and_survives_a_restart() {
    let mut h = Harness::new("refresh-interval", Remote::new(), &["github-1"]);
    assert_eq!(h.live.refresh_interval(), 60, "the default");
    assert!(h.live.set_refresh_interval(14).is_err());
    assert!(h.live.set_refresh_interval(3601).is_err());
    assert_eq!(
        h.live.refresh_interval(),
        60,
        "a refused value changes nothing"
    );
    assert_eq!(h.live.set_refresh_interval(300), Ok(300));
    assert_eq!(h.live.refresh_interval(), 300);
    assert_eq!(h.restart().refresh_interval(), 300);
    // The other preference in the same row is kept.
    h.live.set_notifications_enabled(true).unwrap();
    assert_eq!(h.restart().refresh_interval(), 300);
    assert!(h.restart().notifications_enabled());
}

#[test]
fn the_catalog_follows_the_interval_and_metadata_keeps_its_own() {
    let mut h = Harness::new("refresh-catalog", Remote::new(), &["github-1"]);
    h.load(&["github-1:1"]);
    // With the default, the catalog is read again after one minute.
    h.remote().requests.clear();
    advance(60);
    h.live.refresh();
    assert_eq!(h.remote().count("github-1", "/user/repos"), 1);
    // A longer interval applies from the next read; metadata keeps its ten minutes.
    h.live.set_refresh_interval(1800).unwrap();
    h.remote().requests.clear();
    advance(60);
    h.live.refresh();
    assert_eq!(h.remote().count("github-1", "/user/repos"), 1);
    h.remote().requests.clear();
    advance(METADATA_SECONDS);
    h.live.refresh();
    assert_eq!(h.remote().count("github-1", "/user/repos"), 0);
    assert_eq!(h.remote().count("github-1", "/branches"), 1);
    h.remote().requests.clear();
    advance(1800 - METADATA_SECONDS);
    h.live.refresh();
    assert_eq!(h.remote().count("github-1", "/user/repos"), 1);
    // A shorter interval applies at once, not after the read the longer one scheduled.
    h.live.set_refresh_interval(60).unwrap();
    h.remote().requests.clear();
    advance(60);
    h.live.refresh();
    assert_eq!(h.remote().count("github-1", "/user/repos"), 1);
}

#[test]
fn an_explicit_refresh_polls_an_idle_repository_inside_a_long_interval() {
    let mut h = Harness::new("refresh-now", Remote::new(), &["github-1"]);
    h.load(&["github-1:1"]);
    h.live.set_refresh_interval(1800).unwrap();
    advance(60);
    h.live.refresh();
    h.remote().requests.clear();
    advance(60);
    h.live.refresh();
    assert_eq!(
        h.remote().count("github-1", "/actions/runs"),
        0,
        "a worker pass waits out the interval"
    );
    let snapshot = h.live.refresh_now();
    assert!(
        h.remote().count("github-1", "/actions/runs") > 0,
        "F5 polls now"
    );
    assert!(!snapshot.stale);
    // Catalog and metadata keep their own timers.
    assert_eq!(h.remote().count("github-1", "/user/repos"), 0);
    assert_eq!(h.remote().count("github-1", "/branches"), 0);
}

#[test]
fn the_open_run_flag_follows_the_runs_the_panel_shows() {
    let mut remote = Remote::new();
    remote.runs.insert(1, vec![run(1, 30, "in_progress")]);
    let mut h = Harness::new("refresh-open-run", remote, &["github-1"]);
    assert!(!h.live.has_open_run());
    h.load(&["github-1:1"]);
    assert!(h.live.has_open_run());
    h.remote().runs.insert(1, vec![run(1, 30, "completed")]);
    advance(15);
    h.live.refresh();
    assert!(!h.live.has_open_run());
}

#[test]
fn a_started_run_whose_first_read_failed_still_counts_as_open() {
    let mut remote = Remote::new();
    remote.dispatches.push_back(confirmation(1, 77));
    let mut h = Harness::new("refresh-open-tracker", remote, &["github-1"]);
    h.load(&["github-1:1"]);
    h.live.set_refresh_interval(1800).unwrap();
    assert!(!h.live.has_open_run());
    // GitHub accepted the start, but every run read of the repository fails for now.
    h.remote().runs_status.insert(1, 502);
    let outcome = h.live.dispatch(request("start-1", "main"));
    assert_eq!(
        outcome.state,
        DispatchState::Accepted,
        "{}",
        outcome.message
    );
    assert_eq!(h.remote().count("github-1", "/actions/runs/77"), 1);
    assert!(
        h.live.snapshot().runs.is_empty(),
        "the started run is not listed yet"
    );
    assert!(
        h.live.has_open_run(),
        "the tracker keeps the 15 s pace instead of the 30 min interval"
    );
    // The next read finds the run completed: tracking ends and the idle pace returns.
    h.remote().runs_status.clear();
    h.remote().runs.insert(1, vec![run(1, 77, "completed")]);
    advance(15);
    h.live.refresh_now();
    assert!(!h.live.has_open_run());
}

/// Refreshes as the desktop worker does, for `seconds`; returns how often.
fn work(h: &mut Harness, seconds: u64) -> u64 {
    let (until, mut passes) = (clock() + seconds, 0);
    while clock() < until {
        advance(h.live.worker_wait());
        h.live.refresh();
        passes += 1;
    }
    passes
}

#[test]
fn a_failed_refresh_is_tried_again_within_a_minute_until_it_succeeds() {
    let mut remote = Remote::new();
    remote.account_status.insert("github-1".into(), 502);
    let mut h = Harness::new("retry", remote, &["github-1"]);
    h.live.set_refresh_interval(1800).unwrap();
    // The first refresh after a login start fails: no network yet.
    assert!(h.live.refresh().stale);
    assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
    // Hours without an answer: one request a minute, no more.
    h.remote().requests.clear();
    assert_eq!(work(&mut h, 3 * 3600), 180);
    assert_eq!(h.remote().requests.len(), 180);
    // The first good answer brings the user's interval back.
    h.remote().account_status.clear();
    assert_eq!(work(&mut h, 60), 1);
    assert!(!h.live.snapshot().stale);
    assert_eq!(h.live.worker_wait(), 1800);
    // One failing repository is enough; an interval below a minute is never slowed down.
    h.remote().runs_status.insert(1, 502);
    h.live.refresh_now();
    assert_eq!(h.live.worker_wait(), RETRY_SECONDS);
    h.live.set_refresh_interval(30).unwrap();
    assert_eq!(h.live.worker_wait(), 30);
}

#[test]
fn a_held_or_throttled_account_is_not_asked_more_often() {
    let mut h = Harness::new("retry-held", Remote::new(), &["github-1"]);
    h.live.set_refresh_interval(1800).unwrap();
    h.load(&["github-1:1"]);
    // Revoked: the hold and the user's interval stay.
    h.remote().account_status.insert("github-1".into(), 401);
    advance(1800);
    assert!(h.live.refresh().stale);
    assert_eq!(h.live.worker_wait(), 1800);
    // Throttled: the worker looks every minute, but nothing leaves before the backoff ends,
    // which doubles from one minute to 16.
    h.remote().account_status.insert("github-1".into(), 429);
    advance(1800);
    assert!(h.live.refresh().stale);
    h.remote().requests.clear();
    work(&mut h, 3600);
    let sent = h.remote().requests.len();
    assert!((4..=6).contains(&sent), "{sent} requests in an hour");
    // It recovers within a minute after its backoff ended.
    h.remote().account_status.clear();
    let mut waited = 0;
    while h.live.snapshot().stale {
        waited += h.live.worker_wait();
        work(&mut h, 1);
    }
    assert!(waited <= 16 * 60 + RETRY_SECONDS, "{waited} s");
    assert_eq!(h.live.worker_wait(), 1800);
}

#[test]
fn a_listing_past_the_page_budget_is_not_retried_every_minute() {
    let mut remote = Remote::new();
    remote.endless_workflows = true;
    let mut h = Harness::new("retry-cut", remote, &["github-1"]);
    h.live.set_refresh_interval(1800).unwrap();
    assert!(h.live.refresh().stale);
    assert_eq!(h.live.worker_wait(), 1800);
}

#[test]
fn a_short_interval_keeps_the_catalog_floor_and_a_long_one_widens_the_clock_guard() {
    let mut schedule = Schedule::new(15);
    schedule.catalog_read("a", None, 100);
    assert!(
        !schedule.catalog_due("a", 159),
        "never faster than a minute"
    );
    assert!(schedule.catalog_due("a", 160));
    // An hour-long interval is not mistaken for a backward clock jump.
    schedule.set_refresh(3600, 100);
    schedule.catalog_read("a", None, 100);
    assert!(!schedule.catalog_due("a", 100 + METADATA_SECONDS));
    assert!(!schedule.catalog_due("a", 3699));
    assert!(schedule.catalog_due("a", 3700));
    // Still, a deadline further ahead than any interval was set before the clock went back.
    schedule.catalog_read("b", None, 10_000);
    assert!(schedule.catalog_due("b", 5_000));
    // Shortening the interval brings a pending read forward to within the new interval.
    schedule.set_refresh(60, 200);
    assert!(!schedule.catalog_due("a", 259));
    assert!(schedule.catalog_due("a", 260));
}

#[test]
fn a_backward_clock_jump_stalls_metadata_and_holds_no_longer_than_their_own_delay() {
    let mut schedule = Schedule::new(3600);
    schedule.metadata_read("r", None, 10_000);
    assert!(!schedule.metadata_due("r", 10_000));
    // The clock went back 1000 s: further ahead than metadata ever waits, so it is due,
    // although the hour-long catalog interval is longer.
    assert!(schedule.metadata_due("r", 9_000));
    let revoked = ScopeError::Unauthorized(Cause::Http(401));
    schedule.hold("a", revoked.clone(), 10_000);
    assert_eq!(schedule.held("a", 10_000), Some(&revoked));
    assert_eq!(schedule.held("a", 9_000), None, "the hold ended");
    // A shorter interval never cuts a hold short.
    schedule.hold("h", revoked, 10_000);
    schedule.set_refresh(60, 10_000);
    assert!(!schedule.catalog_due("h", 10_100));
    assert!(schedule.catalog_due("h", 10_000 + METADATA_SECONDS));
}

#[test]
fn the_log_level_is_stored_and_survives_a_restart_beside_the_other_settings() {
    use crate::app_log::Level;
    let mut h = Harness::new("log-level", Remote::new(), &["github-1"]);
    assert_eq!(h.live.log_level(), Level::Info, "the default");
    h.live.set_refresh_interval(300).unwrap();
    assert_eq!(h.live.set_log_level(Level::Debug), Ok(Level::Debug));
    assert_eq!(h.live.log_level(), Level::Debug);
    let restarted = h.restart();
    assert_eq!(restarted.log_level(), Level::Debug);
    assert_eq!(restarted.refresh_interval(), 300);
    assert_eq!(h.live.set_log_level(Level::Info), Ok(Level::Info));
    assert_eq!(h.restart().log_level(), Level::Info);
}

#[test]
fn automatic_updates_default_on_and_the_attempt_survives_a_restart_and_a_toggle() {
    use crate::updates::AutoUpdate;
    let mut h = Harness::new("auto-update", Remote::new(), &["github-1"]);
    let initial = AutoUpdate {
        enabled: true,
        attempted: None,
    };
    assert_eq!(h.live.auto_update(), initial, "on without a stored value");
    h.live.set_log_level(crate::app_log::Level::Debug).unwrap();
    h.live.record_auto_update_attempt("2026.1101.905").unwrap();
    let restarted = h.restart();
    assert_eq!(
        restarted.auto_update().attempted.as_deref(),
        Some("2026.1101.905")
    );
    assert!(!restarted.auto_update().allows("2026.1101.905"));
    assert!(restarted.auto_update().allows("2026.1101.906"));
    assert_eq!(restarted.log_level(), crate::app_log::Level::Debug);
    let off = h.live.set_auto_update(false).unwrap();
    assert_eq!(off.attempted.as_deref(), Some("2026.1101.905"), "kept");
    assert!(!h.restart().auto_update().enabled);
    assert!(h.live.set_auto_update(true).unwrap().enabled);
}

#[test]
fn the_installer_claim_rereads_the_setting_and_the_loop_guard() {
    let mut h = Harness::new("auto-update-claim", Remote::new(), &["github-1"]);
    // Turned off during the download: nothing is recorded, nothing starts.
    h.live.set_auto_update(false).unwrap();
    assert_eq!(h.live.claim_auto_update("2026.1101.905"), Ok(false));
    assert_eq!(h.live.auto_update().attempted, None);
    h.live.set_auto_update(true).unwrap();
    assert_eq!(h.live.claim_auto_update("2026.1101.905"), Ok(true));
    assert_eq!(
        h.restart().auto_update().attempted.as_deref(),
        Some("2026.1101.905")
    );
    // The same version once more, or an older one: refused.
    assert_eq!(h.live.claim_auto_update("2026.1101.905"), Ok(false));
    assert_eq!(h.live.claim_auto_update("2026.1101.904"), Ok(false));
    assert_eq!(h.live.claim_auto_update("2026.1101.906"), Ok(true));
}
