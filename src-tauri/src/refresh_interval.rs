//! The user's refresh interval: how often idle repositories, the desktop worker and the
//! account catalogs read GitHub again. An open run is always followed every 15 seconds.
use crate::i18n::tr;
use std::time::Duration;

/// Without a saved preference.
pub const DEFAULT_SECONDS: u64 = 60;
pub const MIN_SECONDS: u64 = 15;
pub const MAX_SECONDS: u64 = 3600;
/// An open run is followed this often, whatever the setting.
pub const OPEN_RUN_SECONDS: u64 = 15;
/// The account catalog (which repositories, their push times) never reads more often.
pub const CATALOG_FLOOR_SECONDS: u64 = 60;

fn out_of_range() -> &'static str {
    tr(
        "Aktualisierung muss zwischen 15 s und 60 min liegen.",
        "Refresh must be between 15 s and 60 min.",
    )
}

/// A value the user chose; out of range is refused, never silently changed.
pub fn validate(seconds: u64) -> Result<u64, String> {
    if (MIN_SECONDS..=MAX_SECONDS).contains(&seconds) {
        Ok(seconds)
    } else {
        Err(out_of_range().into())
    }
}

/// The interval in effect for a stored value: absent means the default, and a value outside
/// the range (an edited or foreign row) is clamped into it.
pub fn effective(stored: Option<u64>) -> u64 {
    stored.map_or(DEFAULT_SECONDS, |seconds| {
        seconds.clamp(MIN_SECONDS, MAX_SECONDS)
    })
}

/// How often each account's catalog is read for a refresh interval.
pub fn catalog_seconds(refresh: u64) -> u64 {
    refresh.max(CATALOG_FLOOR_SECONDS)
}

/// A failure that may pass by itself (no network, a server error) is tried again after this
/// time, or at the refresh interval when that is shorter.
pub const RETRY_SECONDS: u64 = 60;

/// How long a repository waits before its next poll.
pub fn poll_seconds(open_run: bool, refresh: u64) -> u64 {
    if open_run {
        OPEN_RUN_SECONDS
    } else {
        refresh
    }
}

/// How long the desktop worker waits before its next refresh: like an idle repository, or
/// like one with an open run; `retry` (an account failed in a way that may pass by itself)
/// never waits out a longer interval.
pub fn worker_seconds(open_run: bool, retry: bool, refresh: u64) -> u64 {
    let wait = poll_seconds(open_run, refresh);
    if retry {
        wait.min(RETRY_SECONDS)
    } else {
        wait
    }
}

/// The longest the desktop worker sleeps before it reads its wait again, so a saved interval
/// or a run started from the panel applies within this time.
pub const WAIT_TICK_SECONDS: u64 = 5;

/// The longest the desktop worker waits after start before its first refresh.
pub const STARTUP_WAIT_SECONDS: u64 = 3;

/// The desktop worker's first wait after start: short, so the panel reads the cached
/// snapshot before that first, heaviest refresh takes the engine lock, and capped, so the
/// app is live within seconds whatever the interval.
pub fn startup_wait(refresh: u64) -> Duration {
    Duration::from_secs(refresh.min(STARTUP_WAIT_SECONDS))
}

/// How long the desktop worker still sleeps after `waited` of its current wait, at most one
/// tick; `None` once its next refresh is due. `wait` (`worker_seconds`) is read again before
/// every tick, so a run started elsewhere shortens a wait already under way.
pub fn next_sleep(waited: Duration, wait: u64) -> Option<Duration> {
    Duration::from_secs(wait)
        .checked_sub(waited)
        .filter(|left| !left.is_zero())
        .map(|left| left.min(Duration::from_secs(WAIT_TICK_SECONDS)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chosen_value_outside_the_range_is_refused() {
        assert_eq!(validate(15), Ok(15));
        assert_eq!(validate(3600), Ok(3600));
        assert_eq!(validate(14), Err(out_of_range().into()));
        assert_eq!(validate(3601), Err(out_of_range().into()));
        assert_eq!(validate(0), Err(out_of_range().into()));
    }

    #[test]
    fn a_stored_value_defaults_when_absent_and_clamps_when_foreign() {
        assert_eq!(effective(None), DEFAULT_SECONDS);
        assert_eq!(effective(Some(120)), 120);
        assert_eq!(effective(Some(1)), MIN_SECONDS);
        assert_eq!(effective(Some(u64::MAX)), MAX_SECONDS);
    }

    #[test]
    fn the_catalog_keeps_a_floor_and_an_open_run_stays_fast() {
        assert_eq!(catalog_seconds(15), 60);
        assert_eq!(catalog_seconds(60), 60);
        assert_eq!(catalog_seconds(1800), 1800);
        assert_eq!(poll_seconds(true, 1800), 15);
        assert_eq!(poll_seconds(false, 1800), 1800);
        assert_eq!(poll_seconds(false, 15), 15);
        assert_eq!(poll_seconds(true, 15), 15);
    }

    #[test]
    fn the_first_wait_after_start_is_short_whatever_the_interval() {
        let secs = Duration::from_secs;
        assert_eq!(startup_wait(DEFAULT_SECONDS), secs(3));
        assert_eq!(startup_wait(MAX_SECONDS), secs(3));
        assert_eq!(startup_wait(MIN_SECONDS), secs(3));
        // Never longer than the interval itself.
        assert_eq!(startup_wait(2), secs(2));
        assert_eq!(startup_wait(0), secs(0));
    }

    #[test]
    fn the_worker_wait_ends_on_time_and_an_open_run_cuts_it_short() {
        let secs = Duration::from_secs;
        let idle = worker_seconds(false, false, 1800);
        let open_run = worker_seconds(true, false, 1800);
        // Idle: tick by tick up to the chosen interval.
        assert_eq!(next_sleep(secs(0), idle), Some(secs(5)));
        assert_eq!(next_sleep(secs(1797), idle), Some(secs(3)));
        assert_eq!(next_sleep(secs(1800), idle), None);
        // A run started from the panel 20 minutes into a 30-minute wait: refresh now.
        assert_eq!(next_sleep(secs(1200), open_run), None);
        assert_eq!(next_sleep(secs(10), open_run), Some(secs(5)));
        assert_eq!(next_sleep(secs(12), open_run), Some(secs(3)));
        assert_eq!(next_sleep(secs(15), open_run), None);
        // A shorter saved interval ends a long wait at the next tick.
        assert_eq!(
            next_sleep(secs(400), worker_seconds(false, false, 300)),
            None
        );
    }

    #[test]
    fn a_retry_never_waits_out_a_long_interval_nor_slows_a_short_one() {
        assert_eq!(worker_seconds(false, true, 1800), RETRY_SECONDS);
        assert_eq!(worker_seconds(false, true, 3600), RETRY_SECONDS);
        assert_eq!(worker_seconds(false, true, 30), 30);
        assert_eq!(worker_seconds(true, true, 1800), OPEN_RUN_SECONDS);
        assert_eq!(worker_seconds(false, false, 1800), 1800);
    }
}
