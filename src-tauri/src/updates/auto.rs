//! Automatic updates (ADR-0011): a release found by a background check installs without a
//! click while the app is idle, through the same `install_update` path as „Installieren“.
//! The loop guard lives here: a version whose installer an automatic install already started
//! never installs automatically again, so an update that fails to take hold falls back to the
//! manual offer instead of reinstalling at every start.
use crate::cache::AppSettings;
use serde::Serialize;

/// Automatic updates are on unless the user turned them off.
pub const DEFAULT_ENABLED: bool = true;

/// The setting and the loop guard as the panel reads them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoUpdate {
    pub enabled: bool,
    /// The version an automatic install last started the installer for, if any.
    pub attempted: Option<String>,
}

impl AutoUpdate {
    /// What a settings row says; a row without the setting means on.
    pub fn from_settings(settings: &AppSettings) -> Self {
        Self {
            enabled: settings.auto_update.unwrap_or(DEFAULT_ENABLED),
            attempted: settings.auto_update_attempt.clone(),
        }
    }

    /// An unreadable settings row: nothing installs automatically, because the loop guard
    /// cannot be read either.
    pub fn unreadable() -> Self {
        Self {
            enabled: false,
            attempted: None,
        }
    }

    /// Whether `version` may install automatically: the setting is on and `version` is newer
    /// than the last automatic attempt. An unreadable record counts as no attempt; a
    /// `version` that is no semantic version never installs automatically.
    pub fn allows(&self, version: &str) -> bool {
        if !self.enabled {
            return false;
        }
        let Ok(version) = semver::Version::parse(version) else {
            return false;
        };
        match self
            .attempted
            .as_deref()
            .and_then(|value| semver::Version::parse(value).ok())
        {
            Some(attempted) => version > attempted,
            None => true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn auto(enabled: bool, attempted: Option<&str>) -> AutoUpdate {
        AutoUpdate {
            enabled,
            attempted: attempted.map(str::to_owned),
        }
    }

    #[test]
    fn a_row_without_the_setting_turns_automatic_updates_on() {
        let older = AppSettings {
            refresh_seconds: Some(300),
            ..AppSettings::default()
        };
        assert_eq!(AutoUpdate::from_settings(&older), auto(true, None));
        let off = AppSettings {
            auto_update: Some(false),
            auto_update_attempt: Some("2026.1101.905".into()),
            ..AppSettings::default()
        };
        assert_eq!(
            AutoUpdate::from_settings(&off),
            auto(false, Some("2026.1101.905"))
        );
        assert!(!AutoUpdate::unreadable().allows("2099.1.1"));
    }

    #[test]
    fn an_attempted_version_never_installs_automatically_again_but_a_newer_one_does() {
        assert!(auto(true, None).allows("2026.1101.905"));
        assert!(!auto(false, None).allows("2026.1101.905"), "off");
        let tried = auto(true, Some("2026.1101.905"));
        assert!(!tried.allows("2026.1101.905"), "the same version");
        assert!(!tried.allows("2026.1101.904"), "an older one");
        assert!(tried.allows("2026.1101.906"));
        assert!(tried.allows("2026.1102.0"));
        // Numeric, not lexical: 1000 is newer than 905.
        assert!(tried.allows("2026.1101.1000"));
        assert!(!tried.allows("not a version"));
        // A corrupt record blocks nothing; a valid one decides.
        assert!(auto(true, Some("garbage")).allows("2026.1101.905"));
    }

    #[test]
    fn a_manual_update_stays_passive_and_an_automatic_one_is_silent_and_starts_in_the_tray() {
        assert_eq!(
            crate::updates::installer::nsis_args(false),
            ["/P", "/R", "/UPDATE"]
        );
        assert_eq!(
            crate::updates::installer::nsis_args(true),
            ["/S", "/R", "/UPDATE", "/ARGS", "--autostart"]
        );
        // The relaunch argument is the login start's, which keeps the panel hidden.
        assert!(!crate::startup::show_on_launch([
            "repowatch.exe",
            crate::updates::installer::NSIS_AUTO_UPDATE_ARGS[4]
        ]));
        // NSIS's `GetOptions` ends an `/ARGS` value at the next `/`; the argument has none.
        assert!(!crate::updates::installer::NSIS_AUTO_UPDATE_ARGS[4].contains(['/', ' ', '"']));
    }
}
