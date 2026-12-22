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

/// GitHub's definite answer (a 4xx such as 404) makes a workflow not startable; any other
/// failure is passed on, so the known metadata stays and is retried.
fn not_there(error: ScopeError) -> Result<Option<ParsedWorkflow>, ScopeError> {
    match error {
        ScopeError::Denied(_) => Ok(None),
        ScopeError::Transient(Cause::Http(status))
            if status < 500 && !matches!(status, 408 | 429) =>
        {
            Ok(None)
        }
        error => Err(error),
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
    /// their choices. Fail closed: without a usable file it is `None`, not startable, while
    /// its activity remains available; `unusable` then takes the reason under its path. A
    /// read that only failed for now is the scope's error: it says nothing about the file.
    pub(super) fn declared(
        &self,
        repo: &Repo,
        path: &str,
        unusable: &mut BTreeMap<String, String>,
        now: u64,
    ) -> Result<Option<ParsedWorkflow>, ScopeError> {
        let mut parsed = match self.workflow_file(repo, path, &repo.default_branch) {
            Ok(parsed) => parsed,
            Err(FileError::Content(reason)) => {
                unusable.insert(path.to_owned(), reason);
                return Ok(None);
            }
            // An address RepoWatch never requests stays refused, too.
            Err(FileError::NoFile | FileError::Read(ApiError::Policy(_))) => return Ok(None),
            Err(FileError::Read(error)) => return not_there(error.into()),
        };
        if !parsed
            .inputs
            .iter()
            .any(|input| input.r#type == InputType::Environment)
        {
            return Ok(Some(parsed));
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
            Err(error) => return not_there(error),
        };
        for input in &mut parsed.inputs {
            if input.r#type == InputType::Environment {
                input.options = names.clone();
                input.note = note.clone();
            }
        }
        Ok(Some(parsed))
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

/// The unusable workflow files of each repository (by ID) as last logged, path → reason: the
/// panel only shows such a workflow as not startable, the log says why, once per change.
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
