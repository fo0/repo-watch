//! What the cache still holds at startup, stale until the first refresh.
use super::{empty_snapshot, Health};
use crate::{
    cache::{Cache, CacheError},
    i18n::tr,
    models::*,
};

fn cache_unreadable(_: CacheError) -> &'static str {
    tr(
        "Cache konnte nicht geladen werden.",
        "Cache could not be loaded.",
    )
}

/// One unreadable row never stops the app: its account stays listed with its favorites, so it
/// can be disconnected, and the next refresh reads the rest from GitHub again. Only a database
/// that cannot be read at all is refused.
pub(super) fn restore(cache: &Cache) -> Result<(Snapshot, Health), String> {
    let mut data = empty_snapshot();
    let mut health = Health::default();
    for id in cache.account_ids().map_err(|_| {
        tr(
            "Konten konnten nicht geladen werden.",
            "Accounts could not be loaded.",
        )
    })? {
        match cache.load_snapshot(&id) {
            Ok(Some(cached)) if cached.mode == Mode::Live => {
                health.cached(&id, &cached.updated_at);
                data.accounts.extend(cached.accounts);
                data.repos.extend(cached.repos);
                data.workflows.extend(cached.workflows);
                data.runs.extend(cached.runs);
                data.pins.extend(cached.pins);
                data.updated_at = cached.updated_at;
            }
            Ok(_) => {}
            Err(error @ CacheError::Database(_)) => return Err(cache_unreadable(error).into()),
            Err(_) => {
                crate::app_log::info(&format!("cache: unreadable snapshot skipped: account={id}"));
                health.unchecked(&id);
                data.accounts.push(cache.unreadable_account(&id));
                data.pins
                    .extend(cache.load_pins(&id).map_err(cache_unreadable)?);
            }
        }
    }
    Ok((data, health))
}
