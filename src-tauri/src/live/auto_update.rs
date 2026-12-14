//! The automatic-update setting and its loop guard (ADR-0011), both in the app settings row
//! (`AppSettings::auto_update`, `AppSettings::auto_update_attempt`).
use super::LiveStore;
use crate::{github::Transport, updates::AutoUpdate};

impl<T: Transport> LiveStore<T> {
    /// The setting and the last automatic attempt. An unreadable row turns automatic installs
    /// off, because the loop guard cannot be read either.
    pub fn auto_update(&self) -> AutoUpdate {
        self.cache.load_app_settings().map_or_else(
            |_| AutoUpdate::unreadable(),
            |s| AutoUpdate::from_settings(&s),
        )
    }
    /// Stores the setting; the last attempt stays.
    pub fn set_auto_update(&mut self, enabled: bool) -> Result<AutoUpdate, String> {
        let settings = self.update_app_settings(|settings| settings.auto_update = Some(enabled))?;
        crate::app_log::info(&format!("settings: auto update={enabled}"));
        Ok(AutoUpdate::from_settings(&settings))
    }
    /// Records that an automatic install starts the installer of `version`, before it runs:
    /// should the app still be older afterwards, that version is never installed
    /// automatically again. A failed write stops the automatic install.
    pub fn record_auto_update_attempt(&mut self, version: &str) -> Result<(), String> {
        self.update_app_settings(|settings| {
            settings.auto_update_attempt = Some(version.to_owned());
        })?;
        crate::app_log::info(&format!("update: automatic install of {version}"));
        Ok(())
    }
    /// The last check before an automatic installer starts: the setting and the loop guard
    /// are read again, because the user may have turned the setting off during the
    /// download. `Ok(true)` means the attempt is recorded and the installer may start.
    pub fn claim_auto_update(&mut self, version: &str) -> Result<bool, String> {
        if !self.auto_update().allows(version) {
            return Ok(false);
        }
        self.record_auto_update_attempt(version)?;
        Ok(true)
    }
}
