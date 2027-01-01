// Dispatch targets, workflow inputs and favorites, and their validation.
import { m } from './i18n/index.svelte';
import type {
  DispatchRequest,
  DispatchTarget,
  InputSpec,
  InputValue,
  Pin,
  Repo,
  Snapshot,
  Workflow,
} from './types';

export const fullRepo = (repo: Pick<Repo, 'owner' | 'name'>) =>
  `${repo.owner}/${repo.name}`;

/** Identity of a dispatch target; inputs and request ID are deliberately not part of it. */
export function targetKey(value: DispatchTarget): string {
  return JSON.stringify([
    value.accountId,
    value.repoId,
    value.workflowId,
    value.ref,
  ]);
}

/** Same names (fixtures/dispatch-inputs.json) as `sensitive_key` in the service. */
export const isSecretName = (name: string) =>
  /token|password|passwd|secret|credential|authorization|apikey|privatekey|accesskey/.test(
    name.replace(/[^a-z0-9]/gi, '').toLowerCase(),
  );

export function defaultInputs(workflow: Workflow): Record<string, InputValue> {
  return Object.fromEntries(
    workflow.inputs.map((input) => [
      input.name,
      input.default ?? (input.type === 'boolean' ? false : ''),
    ]),
  );
}

/**
 * A favorite's stored inputs as the workflow takes them now: an input it
 * gained since has its default, which the service sends for a missing one;
 * one it dropped is left out. A number or yes/no stored before its input
 * became a text or choice counts as the text its field shows: picking the
 * shown option again would change nothing. Any other value that no longer
 * fits stays, for `inputProblem` to name.
 */
export function currentInputs(
  workflow: Workflow,
  stored: Record<string, InputValue>,
): Record<string, InputValue> {
  const inputs = defaultInputs(workflow);
  for (const { name, type } of workflow.inputs)
    if (Object.hasOwn(stored, name))
      inputs[name] =
        type === 'boolean' || type === 'number'
          ? stored[name]!
          : String(stored[name]);
  return inputs;
}

/**
 * A default GitHub would fill in for an input left out, so the panel cannot
 * offer „Nicht gesetzt“ for it. An empty text is a value of its own.
 */
export const hasDefault = (input: InputSpec) =>
  input.type !== 'string' && String(input.default ?? '').trim() !== '';

/**
 * The values a choice or environment input offers. The workflow author's own
 * default environment is always one of them, also while the service could not
 * list the environments (`InputSpec.note`); the service takes it as well.
 */
export const inputOptions = ({ type, options, default: value }: InputSpec) =>
  type === 'environment' &&
  typeof value === 'string' &&
  value.trim() &&
  !options.includes(value)
    ? [value, ...options]
    : options;

export function validateDispatch(
  snapshot: Snapshot,
  request: DispatchRequest,
): string | null {
  const text = m().common.validation;
  const repo = snapshot.repos.find((item) => item.id === request.repoId);
  if (
    !snapshot.accounts.some((account) => account.id === request.accountId) ||
    !repo ||
    repo.accountId !== request.accountId
  )
    return text.accountMismatch;
  if (!repo.selected) return text.repoNotInTray;
  if (repo.permission !== 'write') return text.noWriteAccess;
  const workflow = snapshot.workflows.find(
    (item) => item.id === request.workflowId && item.repoId === repo.id,
  );
  if (!workflow || !workflow.dispatch) return text.noDispatch;
  if (!workflow.refs.includes(repo.defaultBranch))
    return text.noDefaultBranchDispatch;
  if (!workflow.refs.includes(request.ref)) return text.refUnavailable;
  if (!request.requestId.trim()) return text.requestId;
  if (
    Object.keys(request.inputs).some(
      (name) => !workflow.inputs.some((input) => input.name === name),
    )
  )
    return text.unknownInput;
  return inputProblem(workflow, request.inputs)?.message ?? null;
}

/**
 * The first workflow input whose value would block a start, with the
 * message that names it; the start dialog marks that field. A missing input
 * counts as its default, which the service sends. The service decides by the
 * same rules (`validate_inputs`); both run the vectors in
 * fixtures/dispatch-inputs.json.
 */
export function inputProblem(
  workflow: Workflow,
  inputs: Record<string, InputValue>,
): { name: string; message: string } | null {
  const text = m().common.validation;
  for (const input of workflow.inputs) {
    const value = inputs[input.name] ?? input.default;
    const empty = typeof value === 'string' && !value.trim();
    const absent = value === undefined || empty;
    const problem = (message: string) => ({ name: input.name, message });
    if (absent && input.required) return problem(text.required(input.label));
    if (empty && hasDefault(input)) return problem(text.empty(input.label));
    if (value === undefined || (empty && input.type !== 'boolean')) continue;
    if (input.type === 'boolean' && typeof value !== 'boolean')
      return problem(text.boolean(input.label));
    if (
      input.type === 'number' &&
      (typeof value !== 'number' || !Number.isFinite(value))
    )
      return problem(text.number(input.label));
    if (
      ['string', 'choice', 'environment'].includes(input.type) &&
      typeof value !== 'string'
    )
      return problem(text.text(input.label));
    if (
      ['choice', 'environment'].includes(input.type) &&
      !inputOptions(input).includes(String(value))
    )
      return problem(text.option(input.label));
  }
  return null;
}

export function safePin(snapshot: Snapshot, pin: Pin): Pin {
  const error = validateDispatch(snapshot, {
    ...pin,
    requestId: 'pin-validation',
  });
  if (error) throw new Error(error);
  const text = m().common.validation;
  if (!pin.label.trim() || !pin.id.trim()) throw new Error(text.favoriteName);
  if (Object.keys(pin.inputs).some(isSecretName))
    throw new Error(text.secretInputs);
  return {
    id: pin.id,
    label: pin.label.trim(),
    accountId: pin.accountId,
    repoId: pin.repoId,
    workflowId: pin.workflowId,
    ref: pin.ref,
    inputs: { ...pin.inputs },
    quickStart: pin.quickStart === true,
  };
}

/** Invalidate responses when their UI context has changed or a dialog has closed. */
export class RequestEpoch {
  private value = 0;
  next() {
    return ++this.value;
  }
  current(ticket: number) {
    return ticket === this.value;
  }
  invalidate() {
    this.value++;
  }
}
