//! What a workflow's file declares, and the log of files RepoWatch cannot use.
use super::{catalog::list_all, text, LiveStore};
use crate::{
    github::{ApiError, Transport},
    i18n::tr,
    models::{InputType, Repo},
    run_history::{Cause, ScopeError},
    trf,
    workflow::{parse_workflow_yaml, ParsedWorkflow},
};
use base64::Engine as _;
use std::collections::BTreeMap;

/// Why a workflow file gives no inputs to start with.
#[derive(Debug)]
enum FileError {
    /// The workflow has no file in the repository, e.g. one GitHub runs by itself.
    NoFile,
    /// GitHub did not return the file.
    Read(ApiError),
    /// The file is there but cannot be used; the text says why, in the app's language.
    Content(String),
}

/// What a workflow's file and the environments its inputs offer say about starting it.
pub(super) enum Declared {
    Usable(ParsedWorkflow),
    /// Definitely nothing to start: no file, one GitHub refuses or one RepoWatch cannot use.
    Unusable,
    /// GitHub did not give the file or the environments this time, which says nothing about
    /// the workflow: what is known of it stays until a retry reads it.
    Unread,
}

/// What a failed read of a file or the environments means for its workflow. A definite answer
/// (a 4xx such as 404) makes it not startable; one that may pass concerns this workflow alone.
/// An unauthorized or throttled account or a missing network fails every other read alike, the
/// latter only after a timeout each: that is the scope's error.
fn failed_read(error: &ScopeError) -> Option<Declared> {
    match error {
        ScopeError::Unauthorized(_)
        | ScopeError::Transient(
            Cause::RateLimited { .. } | Cause::Http(429) | Cause::Unreachable,
        ) => None,
        ScopeError::Transient(Cause::Http(status)) if *status < 500 && *status != 408 => {
            Some(Declared::Unusable)
        }
        ScopeError::Denied(_) => Some(Declared::Unusable),
        ScopeError::Transient(_) => Some(Declared::Unread),
    }
}

/// Shown with an environment input whose listing exceeded the page budget.
fn environments_unavailable() -> &'static str {
    tr(
        "Zu viele Umgebungen – Auswahl nicht verfügbar.",
        "Too many environments – selection unavailable.",
    )
}

impl<T: Transport> LiveStore<T> {
    /// The workflow as its file on the default branch declares it, environment inputs with
    /// their choices. Fail closed: without a usable file it is not startable, while its
    /// activity remains available. `unusable` takes the reason under its path, also for a read
    /// that only failed for now. An error is one of the whole account (`failed_read`).
    pub(super) fn declared(
        &self,
        repo: &Repo,
        path: &str,
        unusable: &mut BTreeMap<String, String>,
        now: u64,
    ) -> Result<Declared, ScopeError> {
        let mut failed = |error: ScopeError| {
            let declared = failed_read(&error).ok_or_else(|| error.clone())?;
            if matches!(declared, Declared::Unread) {
                let name = format!("{}/{}", repo.owner, repo.name);
                let reason = error.describe(&self.login(&repo.account_id), Some(&name));
                unusable.insert(path.to_owned(), reason);
            }
            Ok(declared)
        };
        let mut parsed = match self.workflow_file(repo, path, &repo.default_branch) {
            Ok(parsed) => parsed,
            Err(FileError::Content(reason)) => {
                unusable.insert(path.to_owned(), reason);
                return Ok(Declared::Unusable);
            }
            // An address RepoWatch never requests stays refused, too.
            Err(FileError::NoFile | FileError::Read(ApiError::Policy(_))) => {
                return Ok(Declared::Unusable)
            }
            Err(FileError::Read(error)) => return failed(error.into()),
        };
        if !parsed
            .inputs
            .iter()
            .any(|input| input.r#type == InputType::Environment)
        {
            return Ok(Declared::Usable(parsed));
        }
        let environments = list_all(
            &self.client,
            &repo.account_id,
            &["repos", &repo.owner, &repo.name, "environments"],
            Some("environments"),
            now,
        );
        // A cut-off list would offer only some environments: the input offers none
        // and says why, while the workflow, its other inputs and the runs stay live.
        let (names, note): (Vec<_>, _) = match environments {
            Ok(values) => (
                values
                    .iter()
                    .filter_map(|value| value["name"].as_str().map(str::to_string))
                    .collect(),
                None,
            ),
            Err(ScopeError::Transient(Cause::Truncated)) => {
                (vec![], Some(environments_unavailable().to_string()))
            }
            Err(error) => return failed(error),
        };
        for input in &mut parsed.inputs {
            if input.r#type == InputType::Environment {
                input.options = names.clone();
                input.note = note.clone();
            }
        }
        Ok(Declared::Usable(parsed))
    }
    fn workflow_file(
        &self,
        repo: &Repo,
        path: &str,
        git_ref: &str,
    ) -> Result<ParsedWorkflow, FileError> {
        if !path.starts_with(".github/workflows/")
            || path.split('/').any(|s| s == ".." || s.is_empty())
        {
            return Err(FileError::NoFile);
        }
        let mut segments = vec!["repos", &repo.owner, &repo.name, "contents"];
        segments.extend(path.split('/'));
        let value = self
            .one(&repo.account_id, &segments, &[("ref", git_ref)])
            .map_err(FileError::Read)?;
        let content = |text: &str| FileError::Content(text.into());
        let invalid = || content(tr("Workflow-Inhalt ungültig.", "Invalid workflow content."));
        if value["encoding"] != "base64" {
            return Err(invalid());
        }
        let encoded = text(&value, "content").map_err(FileError::Content)?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded.replace(['\n', '\r'], ""))
            .map_err(|_| invalid())?;
        let source = std::str::from_utf8(&bytes)
            .map_err(|_| content(tr("Workflow ist kein UTF-8.", "Workflow is not UTF-8.")))?;
        parse_workflow_yaml(source).map_err(|error| FileError::Content(error.to_string()))
    }
    /// The file for a start, a failure as the text that rejects it.
    pub(super) fn yaml(
        &self,
        repo: &Repo,
        path: &str,
        git_ref: &str,
    ) -> Result<ParsedWorkflow, String> {
        self.workflow_file(repo, path, git_ref)
            .map_err(|error| match error {
                FileError::NoFile => tr("Workflow-Pfad ungültig.", "Invalid workflow path.").into(),
                // Dispatch reads the default branch first; a 404 at another ref means that
                // branch or tag is gone or does not contain the workflow file.
                FileError::Read(ApiError::Http(404)) if git_ref != repo.default_branch => trf!(
                    "Workflow auf „{git_ref}“ nicht gefunden – der Branch oder Tag fehlt oder enthält den Workflow nicht.",
                    "Workflow not found on “{git_ref}” – the branch or tag is missing or does not contain the workflow."
                ),
                FileError::Read(error) => error.to_string(),
                FileError::Content(text) => text,
            })
    }
}

/// The unusable or unread workflow files of each repository (by ID) as last logged, path →
/// reason: the panel shows at most a workflow that is not startable, the log says why, once
/// per change.
#[derive(Debug, Default)]
pub(super) struct FileLog(BTreeMap<String, BTreeMap<String, String>>);

impl FileLog {
    /// The lines for the files a metadata read found unusable.
    pub(super) fn lines(&mut self, repo: &Repo, unusable: BTreeMap<String, String>) -> Vec<String> {
        let last = self.0.entry(repo.id.clone()).or_default();
        let lines = unusable
            .iter()
            .filter(|(path, reason)| last.get(*path) != Some(*reason))
            .map(|(path, reason)| {
                format!(
                    "workflow file unusable: repo={}/{} path={path} reason={reason}",
                    repo.owner, repo.name
                )
            })
            .collect();
        *last = unusable;
        lines
    }
}
