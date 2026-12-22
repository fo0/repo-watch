//! An access the vault keeps although its sign-in was cancelled: named until it is settled, in
//! the session that left it.
use super::connect::{cancelled_while_loading, stranded, ROLLBACK_FAILED};
use super::harness::*;
use crate::i18n::{with_locale, Locale};
use crate::live::*;
use std::sync::atomic::Ordering;

fn says(snapshot: &Snapshot, notice: &str) -> bool {
    let message = snapshot.message.as_deref().unwrap_or_default();
    // Never the access itself.
    assert!(!message.contains("synthetic-"), "{message}");
    message.contains(notice)
}

#[test]
fn a_new_access_left_after_a_cancel_is_named_until_its_account_is_disconnected() {
    let mut h = Harness::new("connect-left-over", Remote::new(), &[]);
    h.live.set_refresh_interval(1800).unwrap();
    h.vault.refuse_delete.store(true, Ordering::SeqCst);
    let current = cancelled_while_loading(&h);
    h.live
        .connect_account(account("github-1"), commit("github-1"), current)
        .unwrap_err();
    // The panel dropped that answer: the worker brings the notice at its next tick.
    assert_eq!(h.live.worker_wait(), 0);
    let notice = "Der Zugang von fixture-github-1 liegt noch im Tresor – trenne das Konto, um ihn zu entfernen.";
    for _ in 0..2 {
        let snapshot = h.live.refresh_now();
        assert!(!snapshot.stale);
        assert_eq!(snapshot.message.as_deref(), Some(notice));
    }
    assert_eq!(h.live.worker_wait(), 1800);
    // Another failure is named first, the access still is.
    h.remote().account_status.insert("github-1".into(), 502);
    let snapshot = h.live.refresh_now();
    assert!(says(&snapshot, "502") && says(&snapshot, notice));
    // After a restart the account is still there to be removed.
    assert_eq!(h.restart().snapshot().accounts, vec![account("github-1")]);
    h.vault.refuse_delete.store(false, Ordering::SeqCst);
    assert!(!says(&h.live.disconnect("github-1").unwrap(), notice));
}

#[test]
fn an_account_only_its_left_access_keeps_listed_is_not_online_before_it_was_read() {
    let mut h = Harness::new("connect-left-unread", Remote::new(), &[]);
    h.live
        .connect_account(account("github-2"), commit("github-2"), || true)
        .unwrap();
    h.vault.refuse_delete.store(true, Ordering::SeqCst);
    // The cancel wins while the repositories load, or already during the vault write.
    let current = cancelled_while_loading(&h);
    h.live
        .connect_account(account("github-1"), commit("github-1"), current)
        .unwrap_err();
    h.live
        .connect_account(account("github-3"), stranded("github-3"), || true)
        .unwrap_err();
    let states = |snapshot: Snapshot| -> Vec<_> {
        let states = snapshot.account_states.into_iter();
        states
            .map(|state| (state.stale, state.connectivity, state.updated_at.is_some()))
            .collect()
    };
    let (read, unread) = (
        (false, Connectivity::Online, true),
        (true, Connectivity::Offline, false),
    );
    assert_eq!(states(h.live.snapshot()), [read, unread, unread]);
    assert_eq!(states(h.live.refresh()), [read, read, read]);
}

#[test]
fn an_access_that_may_be_left_is_no_longer_named_once_the_vault_turns_out_empty() {
    let mut h = Harness::new("connect-left-nothing", Remote::new(), &[]);
    h.vault.refuse_read.store(true, Ordering::SeqCst);
    h.vault.refuse_delete.store(true, Ordering::SeqCst);
    h.live
        .connect_account(account("github-1"), stranded("github-1"), || true)
        .unwrap_err();
    let notice = "liegt möglicherweise noch im Tresor";
    assert!(says(&h.live.snapshot(), notice));
    // The vault answers again, but for this account GitHub does not: that says nothing of it.
    h.remote().account_status.insert("github-1".into(), 502);
    assert!(says(&h.live.refresh_now(), notice));
    // Now it is read, and holds nothing.
    h.remote().account_status.clear();
    h.remote().missing.insert("github-1".into());
    let missing = "Letzter Stand · Zugang von fixture-github-1 fehlt im Tresor – verbinde das Konto neu oder trenne es.";
    for _ in 0..2 {
        assert_eq!(h.live.refresh_now().message.as_deref(), Some(missing));
    }
}

#[test]
fn a_cancelled_access_that_replaced_the_earlier_one_is_named_until_the_next_connect() {
    // The cancel wins while the repositories load, or already during the vault write.
    for loading in [true, false] {
        let mut h = Harness::new("reconnect-left-over", Remote::new(), &[]);
        for id in ["github-1", "github-2"] {
            h.live
                .connect_account(account(id), commit(id), || true)
                .unwrap();
        }
        h.vault.held.lock().unwrap().remove("github-1");
        h.vault.refuse_delete.store(true, Ordering::SeqCst);
        let current = cancelled_while_loading(&h);
        let error = if loading {
            h.live
                .connect_account(account("github-1"), commit("github-1"), current)
        } else {
            h.live
                .connect_account(account("github-1"), stranded("github-1"), || true)
        };
        assert_eq!(error, Err(ROLLBACK_FAILED.into()));
        assert_eq!(h.live.worker_wait(), 0);
        let notice = format!("fixture-github-1: {ROLLBACK_FAILED}");
        for _ in 0..2 {
            assert_eq!(h.live.refresh().message, Some(notice.clone()));
        }
        let english = with_locale(Locale::En, || h.live.refresh());
        assert!(says(&english, "the previous vault entry could not be"));
        // A cancel the vault does undo returns to the access that was left there.
        h.vault.refuse_delete.store(false, Ordering::SeqCst);
        let current = cancelled_while_loading(&h);
        h.live
            .connect_account(account("github-1"), commit("github-1"), current)
            .unwrap_err();
        assert!(says(&h.live.refresh(), &notice));
        // Another account's connect settles nothing, its own does.
        let other = h
            .live
            .connect_account(account("github-2"), commit("github-2"), || true);
        assert!(says(&other.unwrap(), &notice));
        let own = h
            .live
            .connect_account(account("github-1"), commit("github-1"), || true);
        assert_eq!(own.unwrap().message, None);
        assert_eq!(h.live.refresh().message, None);
    }
}

#[test]
fn a_failed_reconnect_that_changed_nothing_in_the_vault_leaves_no_notice() {
    let mut h = Harness::new("reconnect-unwritten", Remote::new(), &[]);
    h.live
        .connect_account(account("github-1"), commit("github-1"), || true)
        .unwrap();
    h.vault.refuse_read.store(true, Ordering::SeqCst);
    h.live
        .connect_account(account("github-1"), commit("github-1"), || true)
        .unwrap_err();
    assert_eq!(h.live.refresh().message, None);
}
