use super::harness::*;
use crate::live::*;

/// Changes the cache file as damage or another build would.
fn sql(h: &Harness, statement: &str) {
    rusqlite::Connection::open(&h.path)
        .unwrap()
        .execute_batch(statement)
        .unwrap();
}
fn pin(id: &str) -> Pin {
    Pin {
        id: id.into(),
        label: "Fixture".into(),
        account_id: "github-1".into(),
        repo_id: "github-1:1".into(),
        workflow_id: 9,
        git_ref: "main".into(),
        inputs: Inputs::new(),
        quick_start: false,
    }
}
fn pin_ids(snapshot: &Snapshot) -> Vec<&str> {
    snapshot.pins.iter().map(|pin| pin.id.as_str()).collect()
}
/// Two loaded accounts, github-1 with one repository, a run and a favorite.
fn seeded(name: &str) -> Harness {
    let mut remote = Remote::new();
    remote.repos.insert("github-2".into(), vec![2]);
    remote.runs.insert(1, vec![run(1, 10, "completed")]);
    let mut h = Harness::new(name, remote, &["github-1", "github-2"]);
    h.load(&["github-1:1", "github-2:2"]);
    h.live.save_pin(pin("kept")).unwrap();
    h
}

#[test]
fn an_unreadable_snapshot_keeps_its_account_and_the_next_refresh_reads_it_again() {
    for damage in ["'{\"half'", "x'ff'", "CAST(x'ff' AS TEXT)", "'{}'"] {
        let h = seeded("bad-snapshot");
        sql(
            &h,
            &format!("UPDATE snapshots SET payload={damage} WHERE account_id='github-1'"),
        );
        let mut live = h.restart();
        let snapshot = live.snapshot();
        // Nothing but its ID is left to name it; the other account is untouched.
        let logins: Vec<_> = snapshot.accounts.iter().map(|a| &a.login).collect();
        assert_eq!(logins, ["github-1", "fixture-github-2"], "{damage}");
        assert_eq!(selected_ids(&snapshot), ["github-2:2"]);
        assert_eq!(pin_ids(&snapshot), ["kept"]);
        assert!(snapshot.account_states[0].stale);
        assert_eq!(snapshot.account_states[0].updated_at, None);

        let refreshed = live.refresh();
        assert_eq!(selected_ids(&refreshed), ["github-1:1", "github-2:2"]);
        assert!(refreshed.runs.iter().any(|run| run.id == 10));
        assert!(!refreshed.account_states[0].stale);
        assert_eq!(
            h.restart().snapshot().repos.len(),
            2,
            "its row is good again"
        );
    }
}

#[test]
fn an_account_that_was_never_read_has_no_time() {
    let mut h = seeded("bad-snapshot-time");
    let read_at = |snapshot: &Snapshot| -> Vec<Option<String>> {
        let states = snapshot.account_states.iter();
        states.map(|state| state.updated_at.clone()).collect()
    };
    let known = read_at(&h.live.snapshot())[1].clone();
    sql(
        &h,
        "UPDATE snapshots SET payload='{' WHERE account_id='github-1'",
    );
    h.live = h.restart();
    // Neither the summary nor its row takes another account's time or the start of the app.
    h.remote().account_status.insert("github-1".into(), 502);
    for _ in 0..2 {
        let snapshot = h.live.snapshot();
        assert_eq!(read_at(&snapshot)[0], None);
        assert_eq!(snapshot.updated_at, "");
        h.live.refresh();
    }
    let restarted = h.restart().snapshot();
    assert_eq!(read_at(&restarted)[0], None);
    assert!(read_at(&restarted)[1] >= known);
    // Read at last, it has one and the summary is the oldest again.
    h.remote().account_status.clear();
    advance(60);
    let snapshot = h.live.refresh();
    let times = read_at(&snapshot);
    assert!(times[0].is_some());
    assert_eq!(Some(snapshot.updated_at), times.into_iter().min().flatten());
}

#[test]
fn an_account_with_an_unreadable_snapshot_can_be_disconnected() {
    let h = seeded("bad-snapshot-disconnect");
    let held = ("github-1".into(), "synthetic-token".into());
    h.vault.held.lock().unwrap().extend([held]);
    sql(
        &h,
        "UPDATE snapshots SET payload='{' WHERE account_id='github-1'",
    );
    let snapshot = h.restart().disconnect("github-1").unwrap();
    assert_eq!(snapshot.accounts, vec![account("github-2")]);
    assert!(snapshot.pins.is_empty());
    assert!(!h.vault.holds("github-1"));
    assert_eq!(h.restart().snapshot().accounts, vec![account("github-2")]);
}

#[test]
fn a_snapshot_with_one_unknown_value_keeps_the_name_of_its_account() {
    let h = seeded("unknown-value");
    // As after a downgrade: a run status this build does not know.
    sql(
        &h,
        "UPDATE snapshots SET payload=json_set(payload, '$.runs[0].status', 'from-a-newer-build')
         WHERE account_id='github-1'",
    );
    let snapshot = h.restart().snapshot();
    assert_eq!(
        snapshot.accounts,
        vec![account("github-1"), account("github-2")]
    );
    assert!(!snapshot.runs.iter().any(|run| run.id == 10));
}

#[test]
fn an_unreadable_favorite_is_skipped_and_stays_in_the_database() {
    let h = seeded("bad-pin");
    // Synthetic credential-looking label, never a real token: refused by today's rules.
    let refused = serde_json::to_string(&Pin {
        label: "ghp_FIXTURE".into(),
        ..pin("refused")
    })
    .unwrap();
    let foreign = serde_json::to_string(&Pin {
        account_id: "github-2".into(),
        ..pin("foreign")
    })
    .unwrap();
    sql(
        &h,
        &format!(
            "INSERT INTO pins VALUES ('github-1', 'refused', '{refused}'),
                 ('github-1', 'foreign', '{foreign}'), ('github-1', 'half', '{{\"id'),
                 ('github-1', 'bytes', x'ff')"
        ),
    );
    let mut live = h.restart();
    assert_eq!(pin_ids(&live.snapshot()), ["kept"]);
    let saved = live.save_pin(pin("new")).unwrap();
    assert_eq!(pin_ids(&saved), ["kept", "new"]);
    assert_eq!(pin_ids(&h.restart().snapshot()), ["kept", "new"]);
    let rows: i64 = rusqlite::Connection::open(&h.path)
        .unwrap()
        .query_row("SELECT COUNT(*) FROM pins", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 6);
}

#[test]
fn a_claim_without_a_readable_time_keeps_its_lock_until_the_user_releases_it() {
    let h = seeded("bad-claim-time");
    sql(
        &h,
        "INSERT INTO dispatch_claims VALUES ('github-1', 'github-1:1', 9, 'main', x'ff')",
    );
    let mut live = h.restart();
    live.refresh();
    let locked = live.snapshot().uncertain_starts;
    assert_eq!(locked.len(), 1);
    assert_eq!(locked[0].claimed_at, None);
    let outcome = live.dispatch(request("locked", "main"));
    assert_eq!(outcome.state, DispatchState::Uncertain);
    assert_eq!(h.remote().posts(), 0);
    // Only the claim as it was listed is released.
    let timed = UncertainStart {
        claimed_at: Some("2026-11-01T10:00:00+00:00".into()),
        ..locked[0].clone()
    };
    assert!(live.release_uncertain_start(timed).is_err());
    let released = live.release_uncertain_start(locked[0].clone()).unwrap();
    assert!(released.uncertain_starts.is_empty());
}

#[test]
fn a_claim_whose_target_is_unreadable_still_refuses_to_open() {
    let h = seeded("bad-claim-target");
    sql(
        &h,
        "INSERT INTO dispatch_claims VALUES ('github-1', x'ff', 9, 'main', NULL)",
    );
    let error = LiveStore::with_client(
        Cache::open(&h.path).unwrap(),
        h.vault.clone(),
        ApiClient::new(Fake(h.remote.clone())),
    )
    .err();
    assert_eq!(
        error.as_deref(),
        Some("Startsperren konnten nicht geladen werden.")
    );
}
