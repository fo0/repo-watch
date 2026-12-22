//! Connecting accounts: the cache row, the vault commit and what a failure leaves behind.
use super::harness::*;
use crate::auth::SecretToken;
use crate::browser_auth;
use crate::live::*;
use std::sync::atomic::Ordering;

pub(super) const ROLLBACK_FAILED: &str = "Anmeldung abgebrochen; der vorherige Tresoreintrag konnte nicht wiederhergestellt werden. Verbinde das Konto erneut oder trenne es.";

/// A commit that wrote the credential and then failed, as a cancel whose rollback failed.
pub(super) fn stranded(
    id: &'static str,
) -> impl FnOnce(&dyn NativeKeyring) -> Result<Option<SecretToken>, String> {
    move |keyring| {
        keyring
            .write_token(id, &SecretToken::new("synthetic-credential".into()))
            .unwrap();
        Err(ROLLBACK_FAILED.into())
    }
}
fn pin(owner: &str) -> Pin {
    Pin {
        id: format!("pin-{owner}"),
        label: "Fixture pin".into(),
        account_id: owner.into(),
        repo_id: format!("{owner}:1"),
        workflow_id: 9,
        git_ref: "main".into(),
        inputs: Inputs::new(),
        quick_start: false,
    }
}

#[test]
fn a_connected_account_survives_restart_when_its_full_snapshot_cannot_be_written() {
    let mut h = Harness::new("connect", Remote::new(), &[]);
    refuse(&h.path, "%\"name\":\"fixture-1\"%");
    let snapshot = h
        .live
        .connect_account(account("github-1"), commit("github-1"), || true)
        .unwrap();
    assert!(snapshot.repos.iter().any(|repo| repo.id == "github-1:1"));
    assert!(snapshot
        .message
        .as_deref()
        .is_some_and(|message| message.contains(cache_notice())));
    assert!(h.vault.holds("github-1"));
    assert_eq!(h.restart().snapshot().accounts, vec![account("github-1")]);
}

#[test]
fn a_connected_account_without_repositories_keeps_the_time_it_was_read() {
    let mut remote = Remote::new();
    remote.repos.insert("github-1".into(), vec![]);
    let mut h = Harness::new("connect-empty", remote, &[]);
    let snapshot = h
        .live
        .connect_account(account("github-1"), commit("github-1"), || true)
        .unwrap();
    assert!(snapshot.repos.is_empty() && !snapshot.updated_at.is_empty());
    assert_eq!(h.restart().snapshot().updated_at, snapshot.updated_at);
}

#[test]
fn a_connect_whose_account_row_cannot_be_written_stores_no_credential() {
    let mut h = Harness::new("connect-refused", Remote::new(), &[]);
    refuse(&h.path, "%");
    let error = h
        .live
        .connect_account(account("github-1"), commit("github-1"), || true)
        .unwrap_err();
    assert_eq!(error, account_save_failed());
    assert!(h.vault.held.lock().unwrap().is_empty());
    assert!(h.live.snapshot().accounts.is_empty());
    assert!(h.remote().requests.is_empty());
}

#[test]
fn a_failed_credential_commit_removes_only_the_new_account_row() {
    let mut h = Harness::new("connect-vault", Remote::new(), &[]);
    // Another account's row and pin, plus a pin and a claim kept under the new account's ID.
    let mut other = empty_snapshot();
    other.accounts = vec![account("github-2")];
    h.live.cache.save_snapshot("github-2", &other).unwrap();
    for owner in ["github-1", "github-2"] {
        h.live.cache.save_pin(owner, &pin(owner)).unwrap();
    }
    let target = DispatchTarget {
        account_id: "github-1".into(),
        repo_id: "github-1:1".into(),
        workflow_id: 9,
        git_ref: "main".into(),
    };
    h.live
        .cache
        .claim_dispatch(&target, "2026-11-01T10:00:00+00:00")
        .unwrap();
    let error = h
        .live
        .connect_account(
            account("github-1"),
            |_| Err("Betriebssystem-Tresor nicht verfügbar.".into()),
            || true,
        )
        .unwrap_err();
    assert_eq!(error, "Betriebssystem-Tresor nicht verfügbar.");
    assert_eq!(h.live.cache.account_ids().unwrap(), vec!["github-2"]);
    for owner in ["github-1", "github-2"] {
        assert_eq!(h.live.cache.load_pins(owner).unwrap(), vec![pin(owner)]);
    }
    assert_eq!(h.live.cache.uncertain_starts().unwrap().len(), 1);
    assert!(h.live.snapshot().accounts.is_empty());
    let restarted = h.restart().snapshot();
    assert_eq!(restarted.accounts, vec![account("github-2")]);
    assert_eq!(restarted.pins, vec![pin("github-2")]);
    assert_eq!(restarted.uncertain_starts.len(), 1);
}

#[test]
fn a_failed_reconnect_keeps_the_existing_account_row() {
    let mut h = Harness::new("reconnect", Remote::new(), &[]);
    h.live
        .connect_account(account("github-1"), commit("github-1"), || true)
        .unwrap();
    let error = h
        .live
        .connect_account(
            account("github-1"),
            |_| Err("Anmeldung wurde abgebrochen.".into()),
            || true,
        )
        .unwrap_err();
    assert_eq!(error, "Anmeldung wurde abgebrochen.");
    assert_eq!(h.live.cache.account_ids().unwrap(), vec!["github-1"]);
    assert_eq!(h.live.snapshot().accounts, vec![account("github-1")]);
    assert!(h.vault.holds("github-1"));
    assert_eq!(h.restart().snapshot().accounts, vec![account("github-1")]);
}

#[test]
fn a_credential_left_in_the_vault_by_a_failed_commit_is_deleted_again() {
    let mut h = Harness::new("connect-stranded", Remote::new(), &[]);
    let error = h
        .live
        .connect_account(account("github-1"), stranded("github-1"), || true)
        .unwrap_err();
    assert_eq!(error, ROLLBACK_FAILED);
    assert!(!h.vault.holds("github-1"));
    assert!(h.live.cache.account_ids().unwrap().is_empty());
    assert!(h.live.snapshot().accounts.is_empty());
    assert!(h.remote().requests.is_empty());
}

#[test]
fn a_credential_the_vault_will_not_delete_keeps_its_account_so_it_can_be_disconnected() {
    let mut h = Harness::new("connect-orphan", Remote::new(), &[]);
    h.vault.refuse_delete.store(true, Ordering::SeqCst);
    let error = h
        .live
        .connect_account(account("github-1"), stranded("github-1"), || true)
        .unwrap_err();
    let notice = "Der Zugang von fixture-github-1 liegt noch im Tresor – trenne das Konto, um ihn zu entfernen.";
    assert_eq!(error, format!("{ROLLBACK_FAILED} · {notice}"));
    assert!(h.vault.holds("github-1"));
    let snapshot = h.live.snapshot();
    assert_eq!(snapshot.accounts, vec![account("github-1")]);
    assert!(snapshot
        .message
        .as_deref()
        .is_some_and(|message| message.contains(notice)));
    assert_eq!(h.restart().snapshot().accounts, vec![account("github-1")]);
    // Once the vault deletes again, disconnecting removes the entry and the account.
    h.vault.refuse_delete.store(false, Ordering::SeqCst);
    assert!(h.live.disconnect("github-1").unwrap().accounts.is_empty());
    assert!(!h.vault.holds("github-1"));
    assert!(h.restart().snapshot().accounts.is_empty());
}

#[test]
fn a_credential_the_vault_can_neither_read_nor_delete_keeps_its_account() {
    let mut h = Harness::new("connect-unreadable", Remote::new(), &[]);
    h.vault.refuse_read.store(true, Ordering::SeqCst);
    h.vault.refuse_delete.store(true, Ordering::SeqCst);
    let error = h
        .live
        .connect_account(account("github-1"), stranded("github-1"), || true)
        .unwrap_err();
    let notice = "Der Zugang von fixture-github-1 liegt möglicherweise noch im Tresor – trenne das Konto, um ihn zu entfernen.";
    assert_eq!(error, format!("{ROLLBACK_FAILED} · {notice}"));
    assert!(h.vault.holds("github-1"));
    assert_eq!(h.live.cache.account_ids().unwrap(), vec!["github-1"]);
    let snapshot = h.live.snapshot();
    assert_eq!(snapshot.accounts, vec![account("github-1")]);
    assert!(snapshot
        .message
        .as_deref()
        .is_some_and(|message| message.contains(notice)));
    assert!(h.remote().requests.is_empty());
}

#[test]
fn an_unreadable_vault_that_still_deletes_removes_the_new_account_row() {
    let mut h = Harness::new("connect-unreadable-deletes", Remote::new(), &[]);
    h.vault.refuse_read.store(true, Ordering::SeqCst);
    let error = h
        .live
        .connect_account(account("github-1"), stranded("github-1"), || true)
        .unwrap_err();
    assert_eq!(error, ROLLBACK_FAILED);
    assert!(!h.vault.holds("github-1"));
    assert!(h.live.cache.account_ids().unwrap().is_empty());
    assert!(h.live.snapshot().accounts.is_empty());
}

/// Still wanted until the connect sent its first request for the repositories, then cancelled:
/// the user presses „Zurück“ while the first refresh runs, after the credential commit.
pub(super) fn cancelled_while_loading(h: &Harness) -> impl Fn() -> bool {
    let remote = h.remote.clone();
    let sent = h.remote().requests.len();
    move || remote.lock().unwrap().requests.len() == sent
}

/// A snapshot without its number in the order handed out.
fn state(snapshot: Snapshot) -> Snapshot {
    Snapshot {
        revision: None,
        ..snapshot
    }
}

#[test]
fn a_connect_cancelled_while_its_repositories_load_leaves_nothing_behind() {
    let mut remote = Remote::new();
    remote.repos.insert("github-2".into(), vec![2]);
    remote.runs.insert(1, vec![run(1, 10, "in_progress")]);
    let mut h = Harness::new("connect-cancelled", remote, &[]);
    h.live
        .connect_account(account("github-2"), commit("github-2"), || true)
        .unwrap();
    let before = h.live.snapshot();
    let current = cancelled_while_loading(&h);
    let error = h
        .live
        .connect_account(account("github-1"), commit("github-1"), current)
        .unwrap_err();
    assert_eq!(error, "Anmeldung wurde abgebrochen.");
    assert!(
        h.remote().count("github-1", "/actions/runs") > 0,
        "the repositories were loaded when the cancel was seen"
    );
    assert_eq!(state(h.live.snapshot()), state(before));
    assert!(!h.vault.holds("github-1"));
    assert_eq!(h.live.cache.account_ids().unwrap(), vec!["github-2"]);
    assert_eq!(h.restart().snapshot().accounts, vec![account("github-2")]);
    assert!(!h.live.has_open_run(), "nothing of it is followed");
    // Neither timers nor health: connecting it again reads everything from the start.
    h.remote().requests.clear();
    let snapshot = h
        .live
        .connect_account(account("github-1"), commit("github-1"), || true)
        .unwrap();
    assert!(!snapshot.stale, "{:?}", snapshot.message);
    let remote = h.remote();
    for fragment in ["/user/repos", "/branches", "/actions/runs?per_page=50"] {
        assert_eq!(remote.count("github-1", fragment), 1, "{fragment}");
    }
}

#[test]
fn a_reconnect_cancelled_while_its_repositories_load_keeps_the_previous_credential() {
    let mut h = Harness::new("reconnect-cancelled", Remote::new(), &[]);
    for id in ["github-1", "github-2"] {
        h.live
            .connect_account(account(id), commit(id), || true)
            .unwrap();
    }
    // The stored access ended, so the user enters a new token for the same account.
    h.remote().account_status.insert("github-1".into(), 401);
    advance(60);
    let before = h.live.refresh();
    assert_eq!(before.connectivity, Connectivity::Forbidden);
    let rows = |h: &Harness| h.live.cache.load_snapshot("github-1").unwrap();
    let row = rows(&h);
    h.remote().account_status.clear();
    let renew = |keyring: &dyn NativeKeyring| {
        browser_auth::commit_credential(
            keyring,
            "github-1",
            &SecretToken::new("synthetic-renewed".into()),
            || true,
        )
    };
    let current = cancelled_while_loading(&h);
    let error = h
        .live
        .connect_account(account("github-1"), renew, current)
        .unwrap_err();
    assert_eq!(error, "Anmeldung wurde abgebrochen.");
    assert_eq!(
        h.vault.credential("github-1").as_deref(),
        Some("synthetic-credential")
    );
    // The account is where it was: connected, in its place, and still held.
    assert_eq!(state(h.live.snapshot()), state(before));
    assert_eq!(rows(&h), row);
    h.remote().requests.clear();
    h.live.refresh();
    assert_eq!(h.remote().count("github-1", "/"), 0, "the hold is back");
    // Not cancelled, the same reconnect replaces the credential.
    let snapshot = h
        .live
        .connect_account(account("github-1"), renew, || true)
        .unwrap();
    assert!(!snapshot.stale, "{:?}", snapshot.message);
    assert_eq!(
        h.vault.credential("github-1").as_deref(),
        Some("synthetic-renewed")
    );
}

#[test]
fn a_cancelled_connect_the_vault_will_not_undo_keeps_its_account_removable() {
    let mut h = Harness::new("connect-cancelled-orphan", Remote::new(), &[]);
    h.vault.refuse_delete.store(true, Ordering::SeqCst);
    let current = cancelled_while_loading(&h);
    let error = h
        .live
        .connect_account(account("github-1"), commit("github-1"), current)
        .unwrap_err();
    let notice = "Der Zugang von fixture-github-1 liegt noch im Tresor – trenne das Konto, um ihn zu entfernen.";
    assert_eq!(error, format!("Anmeldung wurde abgebrochen. · {notice}"));
    let snapshot = h.live.snapshot();
    assert_eq!(snapshot.accounts, vec![account("github-1")]);
    assert_eq!(
        snapshot.message.as_deref().map(|m| m.contains(notice)),
        Some(true)
    );
    assert_eq!(h.restart().snapshot().accounts, vec![account("github-1")]);
    h.vault.refuse_delete.store(false, Ordering::SeqCst);
    assert!(h.live.disconnect("github-1").unwrap().accounts.is_empty());
    assert!(!h.vault.holds("github-1"));
    assert!(h.restart().snapshot().accounts.is_empty());
}

#[test]
fn a_cancelled_reconnect_the_vault_will_not_undo_stays_connected() {
    let mut h = Harness::new("reconnect-cancelled-orphan", Remote::new(), &[]);
    h.live
        .connect_account(account("github-1"), commit("github-1"), || true)
        .unwrap();
    // The entry was gone, so taking the reconnect back means deleting the new one.
    h.vault.held.lock().unwrap().clear();
    h.vault.refuse_delete.store(true, Ordering::SeqCst);
    let current = cancelled_while_loading(&h);
    let error = h
        .live
        .connect_account(account("github-1"), commit("github-1"), current)
        .unwrap_err();
    assert_eq!(error, ROLLBACK_FAILED);
    assert_eq!(h.live.snapshot().accounts, vec![account("github-1")]);
    h.vault.refuse_delete.store(false, Ordering::SeqCst);
    assert!(h.live.disconnect("github-1").unwrap().accounts.is_empty());
    assert!(!h.vault.holds("github-1"));
}

#[test]
fn a_cancelled_connect_still_loads_a_repository_that_moved_up_before_it() {
    let mut remote = Remote::new();
    remote.repos.insert("github-1".into(), (1..=11).collect());
    let mut h = Harness::new("connect-cancelled-wake", remote, &["github-1"]);
    h.live.refresh();
    h.live.set_refresh_interval(1800).unwrap();
    let hidden = h.live.snapshot().repos[0].id.clone();
    let snapshot = h
        .live
        .set_repo_hidden("github-1".into(), hidden, true)
        .unwrap();
    let moved_up = unread_ids(&snapshot)[0].to_owned();
    assert_eq!(h.live.worker_wait(), 0);
    let current = cancelled_while_loading(&h);
    h.live
        .connect_account(account("github-2"), commit("github-2"), current)
        .unwrap_err();
    assert_eq!(unread_ids(&h.live.snapshot()), [moved_up]);
    assert_eq!(h.live.worker_wait(), 0, "not only after a whole interval");
    assert!(unread_ids(&h.live.refresh()).is_empty());
    assert_eq!(h.live.worker_wait(), 1800);
}

/// The panel selects the account a connect returned by reading `accounts.last()`.
fn last_id(snapshot: &Snapshot) -> &str {
    &snapshot.accounts.last().expect("a connected account").id
}

fn ids(snapshot: Snapshot) -> Vec<String> {
    snapshot.accounts.into_iter().map(|a| a.id).collect()
}

#[test]
fn a_new_connect_lists_the_connected_account_last() {
    let mut h = Harness::new("connect-order", Remote::new(), &[]);
    for id in ["github-1", "github-2", "github-3"] {
        let snapshot = h
            .live
            .connect_account(account(id), commit(id), || true)
            .unwrap();
        assert_eq!(last_id(&snapshot), id);
    }
    assert_eq!(ids(h.live.snapshot()), ["github-1", "github-2", "github-3"]);
}

#[test]
fn a_reconnect_moves_the_existing_account_last_and_keeps_the_others() {
    let mut h = Harness::new("reconnect-order", Remote::new(), &[]);
    for id in ["github-1", "github-2", "github-3"] {
        h.live
            .connect_account(account(id), commit(id), || true)
            .unwrap();
    }
    for id in ["github-1", "github-2"] {
        let snapshot = h
            .live
            .connect_account(account(id), commit(id), || true)
            .unwrap();
        assert_eq!(last_id(&snapshot), id);
        assert_eq!(snapshot.accounts.len(), 3);
    }
    assert_eq!(ids(h.live.snapshot()), ["github-3", "github-1", "github-2"]);
}
