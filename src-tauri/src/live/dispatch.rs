//! Workflow starts: validated against the last refresh, claimed before the POST and sent
//! exactly once; an uncertain start stays locked until the user releases it.
use super::LiveStore;
use crate::{
    cache::Release,
    github::{ApiRequest, ApiUrl, Transport},
    i18n::tr,
    models::*,
    trf,
    workflow::{shown, validate_inputs, ParsedWorkflow},
};

fn declares<'a>(workflow: &'a ParsedWorkflow, name: &str) -> Option<&'a InputSpec> {
    workflow.inputs.iter().find(|input| input.name == name)
}

/// Whether an input is as the panel first showed it: with the default its file on the default
/// branch declares, else blank or unticked. JSON from the panel has no `3.0`.
fn untouched(input: &InputSpec, value: &InputValue) -> bool {
    match (&input.default, value) {
        (Some(InputValue::Number(default)), InputValue::Number(value)) => {
            default.as_f64() == value.as_f64()
        }
        (Some(default), value) => default == value,
        (None, InputValue::Boolean(ticked)) => input.r#type == InputType::Boolean && !ticked,
        (None, InputValue::String(text)) => text.is_empty(),
        (None, InputValue::Number(_)) => false,
    }
}

/// An input as messages name it: with the label its field shows, the description if there is
/// one.
fn labelled(input: &InputSpec) -> String {
    let label = shown(&input.label);
    if label.trim().is_empty() {
        return shown(&input.name);
    }
    label
}

/// What a start on a ref sends, and the inputs it leaves out that say something. The panel
/// knows only the default branch's inputs: one the ref does not declare is left out while
/// untouched, but a value the user set is refused. An input neither file declares stays, for
/// `validate_inputs` to name.
fn for_ref(
    request: &DispatchRequest,
    default: &ParsedWorkflow,
    actual: &ParsedWorkflow,
) -> Result<(Inputs, Vec<InputSpec>), String> {
    let mut supplied = request.inputs.clone();
    let mut left_out = Vec::new();
    for (name, value) in &request.inputs {
        let input = match declares(default, name) {
            Some(input) if declares(actual, name).is_none() => input,
            _ => continue,
        };
        if !untouched(input, value) {
            let (name, git_ref) = (labelled(input), &request.git_ref);
            return Err(trf!(
                "Der Workflow auf „{git_ref}“ kennt die Eingabe „{name}“ nicht.",
                "The workflow on “{git_ref}” does not know the input “{name}”."
            ));
        }
        supplied.remove(name);
        // A blank or unticked field tells the workflow nothing it would miss.
        if !value.is_empty() && *value != InputValue::Boolean(false) {
            left_out.push(input.clone());
        }
    }
    Ok((supplied, left_out))
}

/// The question whether to start without these inputs: a start cannot be taken back, and the
/// older workflow may do what e.g. a ticked `dry_run` would have prevented.
fn ask_to_leave_out(git_ref: &str, inputs: Vec<InputSpec>) -> DispatchOutcome {
    // In quotes: a label is a description and may hold commas itself.
    let quoted = |input| {
        let label = labelled(input);
        trf!("„{label}“", "“{label}”")
    };
    let list = inputs.iter().map(quoted).collect::<Vec<_>>().join(", ");
    let message = if inputs.len() == 1 {
        trf!(
            "„{git_ref}“ kennt diese Eingabe nicht: {list}. Es wurde nichts gestartet.",
            "“{git_ref}” does not know this input: {list}. Nothing was started."
        )
    } else {
        trf!(
            "„{git_ref}“ kennt diese Eingaben nicht: {list}. Es wurde nichts gestartet.",
            "“{git_ref}” does not know these inputs: {list}. Nothing was started."
        )
    };
    DispatchOutcome {
        left_out: inputs.into_iter().map(|input| input.name).collect(),
        ..DispatchOutcome::rejected(message)
    }
}

impl<T: Transport> LiveStore<T> {
    /// Explicit user action after checking the runs on GitHub. It never dispatches, and no
    /// code path calls it automatically.
    pub fn release_uncertain_start(&mut self, start: UncertainStart) -> Result<Snapshot, String> {
        let release = self.cache.release_uncertain_start(&start).map_err(|_| {
            tr(
                "Startsperre konnte nicht aufgehoben werden.",
                "Could not unlock the start.",
            )
        })?;
        self.claims = self.cache.uncertain_starts().map_err(|_| {
            tr(
                "Startsperren konnten nicht geladen werden.",
                "Start locks could not be loaded.",
            )
        })?;
        if release == Release::Replaced {
            return Err(tr(
                "Für diesen Workflow auf diesem Branch oder Tag gibt es eine neuere Startsperre. Prüfe die Runs erneut.",
                "This workflow has a newer start lock on this branch or tag. Check the runs again.",
            )
            .into());
        }
        Ok(self.snapshot())
    }
    /// Validates against the last refresh, reads the workflow at the requested ref (a ref
    /// GitHub no longer knows is rejected here, before any claim), asks before it leaves out
    /// an input that says something, then sends exactly once.
    pub fn dispatch(&mut self, request: DispatchRequest) -> DispatchOutcome {
        if let Err(error) = validate_request_id(&request.request_id) {
            return DispatchOutcome::rejected(error);
        }
        let fingerprint = match serde_json::to_string(&request) {
            Ok(v) => v,
            Err(_) => {
                return DispatchOutcome::rejected(tr("Ungültige Anfrage.", "Invalid request."))
            }
        };
        if let Some((prior, outcome)) = self.outcomes.get(&request.request_id) {
            return if prior == &fingerprint {
                outcome.clone()
            } else {
                DispatchOutcome::rejected(tr(
                    "Start-ID bereits verwendet.",
                    "Start ID already used.",
                ))
            };
        }
        let checked = (|| -> Result<(Repo, ApiRequest, Vec<InputSpec>), String> {
            // Only this account's freshness counts: another account's failure blocks nothing.
            if self.health.stale(&request.account_id) {
                return Err(tr("Klicke zuerst auf Aktualisieren.", "Click Refresh first.").into());
            }
            let repo = self
                .data
                .repos
                .iter()
                .find(|r| {
                    r.id == request.repo_id && r.account_id == request.account_id && r.selected
                })
                .ok_or(tr(
                    "Repository nicht im Tray.",
                    "Repository not in the tray.",
                ))?
                .clone();
            if repo.permission != Permission::Write {
                return Err(tr(
                    "Repository hat keinen Schreibzugriff.",
                    "Repository has no write access.",
                )
                .into());
            }
            let workflow = self
                .data
                .workflows
                .iter()
                .find(|w| w.id == request.workflow_id && w.repo_id == repo.id && w.dispatch)
                .ok_or(tr(
                    "Workflow ist nicht manuell startbar.",
                    "Workflow cannot be started manually.",
                ))?;
            let default = self.yaml(&repo, &workflow.path, &repo.default_branch)?;
            if !default.dispatch {
                return Err(tr(
                    "workflow_dispatch fehlt im Standardbranch.",
                    "workflow_dispatch is missing on the default branch.",
                )
                .into());
            }
            if !workflow.refs.contains(&request.git_ref) {
                return Err(tr(
                    "Branch oder Tag unbekannt. Klicke auf Aktualisieren.",
                    "Unknown branch or tag. Click Refresh.",
                )
                .into());
            }
            let mut actual = self.yaml(&repo, &workflow.path, &request.git_ref)?;
            if !actual.dispatch {
                return Err(tr(
                    "workflow_dispatch fehlt im gewählten Branch oder Tag.",
                    "workflow_dispatch is missing on the chosen branch or tag.",
                )
                .into());
            }
            // Environments belong to the repository, not the ref: every ref's environment input
            // takes those the last refresh listed, or none while it could not list them all.
            let listed = workflow
                .inputs
                .iter()
                .find(|input| input.r#type == InputType::Environment);
            for input in &mut actual.inputs {
                if input.r#type != InputType::Environment {
                    continue;
                }
                if let Some(listed) = listed {
                    input.options = listed.options.clone();
                    input.note = listed.note.clone();
                }
                // Never listed without such an input on the default branch: nothing here can
                // tell that a value is wrong. And the panel offers that branch's own default.
                let value = request.inputs.get(&input.name);
                let own = declares(&default, &input.name).and_then(|main| main.default.as_ref());
                if let Some(InputValue::String(name)) = value {
                    if listed.is_none() || value == own {
                        input.options.push(name.clone());
                        input.note = None;
                    }
                }
            }
            let (supplied, left_out) = for_ref(&request, &default, &actual)?;
            let inputs = validate_inputs(&actual.inputs, &supplied).map_err(|e| e.to_string())?;
            let api = ApiRequest::workflow_dispatch(
                &repo.account_id,
                &repo.owner,
                &repo.name,
                workflow.id,
                &request.git_ref,
                &inputs,
            )
            .map_err(|e| e.to_string())?;
            Ok((repo, api, left_out))
        })();
        let outcome = match checked {
            Err(error) => DispatchOutcome::rejected(error),
            // Every one of them again, so one answer covers them all.
            Ok((_, _, inputs))
                if inputs
                    .iter()
                    .any(|input| !request.leave_out.contains(&input.name)) =>
            {
                ask_to_leave_out(&request.git_ref, inputs)
            }
            Ok((repo, api, _)) => self.send_claimed(&request, repo, api),
        };
        let repo = self.data.repos.iter().find(|r| r.id == request.repo_id);
        crate::app_log::info(&format!(
            "dispatch: state={} repo={}",
            match outcome.state {
                DispatchState::Accepted => "accepted",
                DispatchState::Uncertain => "uncertain",
                DispatchState::Rejected => "rejected",
            },
            repo.map_or_else(|| "-".into(), |r| format!("{}/{}", r.owner, r.name))
        ));
        self.outcomes
            .insert(request.request_id, (fingerprint, outcome.clone()));
        outcome
    }
    /// Persists the target claim, sends exactly once, and keeps the target locked whenever
    /// the outcome is unknown or the claim could not be removed.
    fn send_claimed(
        &mut self,
        request: &DispatchRequest,
        repo: Repo,
        api: ApiRequest,
    ) -> DispatchOutcome {
        let target = DispatchTarget {
            account_id: repo.account_id.clone(),
            repo_id: repo.id.clone(),
            workflow_id: request.workflow_id,
            git_ref: request.git_ref.clone(),
        };
        match self
            .cache
            .claim_dispatch(&target, &chrono::Utc::now().to_rfc3339())
        {
            Err(_) => {
                return DispatchOutcome::rejected(tr(
                    "Startsperre konnte nicht gespeichert werden. Es wurde nichts gestartet.",
                    "Start lock could not be saved. Nothing was started.",
                ))
            }
            Ok(None) => {
                return DispatchOutcome::uncertain(tr(
                    "Der letzte Start dieses Workflows auf diesem Branch oder Tag ist ungeklärt. Kein erneuter Start – prüfe die Runs auf GitHub und hebe die Sperre danach auf.",
                    "The last start of this workflow on this branch or tag is uncertain. No new start – check the runs on GitHub, then unlock it.",
                ))
            }
            Ok(Some(claim)) => self.claims.push(claim),
        }
        let mut outcome = self
            .client
            .dispatch(&api, &repo.owner, &repo.name, (self.clock)());
        if outcome.state != DispatchState::Uncertain {
            match self.cache.resolve_dispatch(&target) {
                Ok(()) => self.claims.retain(|claim| claim.target() != target),
                Err(_) => outcome.message.push_str(tr(
                    " Die Startsperre konnte nicht aufgehoben werden; prüfe die Runs auf GitHub und hebe sie danach auf.",
                    " Could not unlock the start; check the runs on GitHub, then unlock it.",
                )),
            }
        }
        if outcome.state == DispatchState::Accepted {
            if let (Some(id), Some(html_url)) = (outcome.run_id, outcome.html_url.as_ref()) {
                if let Ok(run_url) = ApiUrl::parse(&format!(
                    "https://api.github.com/repos/{}/{}/actions/runs/{id}",
                    repo.owner, repo.name
                )) {
                    self.tracked.insert(
                        id,
                        crate::github::RunTracker {
                            account_id: repo.account_id.clone(),
                            repo_id: repo.id.clone(),
                            workflow_id: request.workflow_id,
                            confirmation: crate::github::DispatchConfirmation {
                                workflow_run_id: id,
                                run_url,
                                html_url: html_url.clone(),
                            },
                        },
                    );
                }
            }
            self.poll_at.clear();
            self.refresh();
        }
        outcome
    }
}
