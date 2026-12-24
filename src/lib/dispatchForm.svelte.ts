import type { DispatchSeed } from './DispatchDialog.svelte';
import { m } from './i18n/index.svelte';
import { lastRef } from './lastRefs';
import { currentInputs, inputProblem, validateDispatch } from './model';
import type { Panel } from './panel.svelte';
import type { DispatchRequest, DispatchTarget, InputValue, Pin } from './types';

/**
 * Form state of the start dialog: target, inputs and favorite fields.
 * `onRetarget` runs whenever the target changes, so the dialog can drop
 * results and pending answers that belong to the previous target.
 */
export class DispatchForm {
  repoId = $state('');
  workflowId = $state(0);
  ref = $state('main');
  /** What the favorite stored or the user set; `inputs` adds the defaults. */
  #values = $state<Record<string, InputValue>>({});
  pinLabel = $state('');
  /** The legacy `Pin.quickStart` the edited favorite had; saved unchanged. */
  #pinQuickStart = false;
  editingPinId = $state<string | null>(null);
  /** A heart favorite completed here keeps the default configuration. */
  #lastRefs = true;
  #panel: Panel;
  #onRetarget: () => void;

  repo = $derived.by(() =>
    this.#panel.snapshot?.repos.find((repo) => repo.id === this.repoId),
  );
  workflows = $derived.by(
    () =>
      this.#panel.snapshot?.workflows.filter(
        (workflow) => workflow.repoId === this.repoId,
      ) ?? [],
  );
  workflow = $derived(
    this.workflows.find((workflow) => workflow.id === this.workflowId),
  );
  /** What the form shows, sends and saves. */
  inputs = $derived.by(() =>
    this.workflow ? currentInputs(this.workflow, this.#values) : {},
  );
  /** Names a favorite stored that its workflow no longer declares. */
  dropped = $derived.by(() =>
    // Without `workflow_dispatch` the inputs are unknown, not gone.
    this.workflow?.dispatch
      ? Object.keys(this.#values).filter(
          (name) => !Object.hasOwn(this.inputs, name),
        )
      : [],
  );
  target = $derived<DispatchTarget>({
    accountId: this.repo?.accountId ?? '',
    repoId: this.repoId,
    workflowId: this.workflowId,
    ref: this.ref,
  });
  /**
   * Refs of the workflow with an uncertain start that it no longer lists.
   * The form offers them for the release only: `validation` refuses a start.
   */
  lockedRefs = $derived.by(() =>
    this.#panel.starts
      .uncertainRefs(this.target)
      .filter((ref) => !this.workflow?.refs.includes(ref)),
  );
  /**
   * Workflows of the repository with an uncertain start that GitHub no longer
   * lists (deleted or renamed); offered for the release only, like `lockedRefs`.
   */
  lockedWorkflows = $derived.by(() => {
    const { accountId, repoId } = this.target;
    const ids = [...this.#panel.starts.claims.values()]
      .filter((claim) => claim.accountId === accountId)
      .filter((claim) => claim.repoId === repoId)
      .map((claim) => claim.workflowId);
    return [...new Set(ids)].filter(
      (id) => !this.workflows.some((workflow) => workflow.id === id),
    );
  });
  validation = $derived.by(() =>
    this.#panel.snapshot && this.repo && this.workflow
      ? validateDispatch(this.#panel.snapshot, this.request('validation'))
      : m().dispatch.dialog.chooseTarget,
  );
  /** The workflow input the validation message names; the form marks it. */
  invalidInput = $derived.by(() => {
    const problem = this.workflow && inputProblem(this.workflow, this.inputs);
    return problem && problem.message === this.validation ? problem.name : null;
  });

  constructor(panel: Panel, seed: DispatchSeed, onRetarget: () => void) {
    this.#panel = panel;
    this.#onRetarget = onRetarget;
    this.#lastRefs = seed.favorite !== 'add';
    const { pin, workflow } = seed;
    const repos = panel.repos;
    this.selectRepo(
      pin?.repoId ??
        workflow?.repoId ??
        repos.find((repo) => repo.permission === 'write')?.id ??
        repos[0]?.id ??
        '',
    );
    if (workflow) this.selectWorkflow(workflow.id);
    if (pin) {
      this.selectWorkflow(pin.workflowId);
      this.ref = pin.ref;
      this.#values = { ...pin.inputs };
      this.pinLabel = pin.label;
      this.#pinQuickStart = pin.quickStart === true;
      this.editingPinId = pin.id;
    }
  }

  request(id: string): DispatchRequest {
    return { ...this.target, inputs: { ...this.inputs }, requestId: id };
  }
  selectWorkflow = (value: number) => {
    this.#onRetarget();
    this.workflowId = value;
    this.editingPinId = null;
    const workflow = this.workflows.find((item) => item.id === value);
    this.#values = {};
    this.ref = this.#initialRef();
    this.pinLabel = workflow?.name ?? '';
    this.#pinQuickStart = false;
  };
  /** The ref the form opens the workflow with. */
  #initialRef() {
    const { repo, workflow } = this;
    // The ref of this workflow's last start here, while the workflow still lists it.
    const last = workflow && this.#lastRefs && lastRef(this.target);
    if (last && workflow.refs.includes(last)) return last;
    const main = repo?.defaultBranch ?? 'main';
    // Of a workflow GitHub no longer lists, only the locked refs are known.
    if (!workflow) return this.lockedRefs[0] ?? main;
    return !workflow.refs.includes(main) ? (workflow.refs[0] ?? '') : main;
  }
  selectRepo = (value: string) => {
    this.repoId = value;
    // `workflows` already follows the new repository.
    const first =
      this.workflows.find((item) => item.dispatch) ?? this.workflows[0];
    this.selectWorkflow(first?.id ?? this.lockedWorkflows[0] ?? 0);
  };
  changeRef = (value: string) => {
    this.#onRetarget();
    this.ref = value;
  };
  /**
   * After a release: a ref that only its lock kept offered gives way to a
   * listed one, a workflow without locks left to the repository's first.
   */
  leaveReleasedRef() {
    if (!this.workflow && !this.lockedRefs.length)
      return this.selectRepo(this.repoId);
    if (
      !this.workflow?.refs.includes(this.ref) &&
      !this.lockedRefs.includes(this.ref)
    )
      this.changeRef(this.#initialRef());
  }
  setInput = (name: string, value: InputValue) => {
    this.#values = { ...this.#values, [name]: value };
  };
  /** The favorite to save: the edited one, or a new copy. */
  pin(asNew: boolean): Pin {
    return {
      id: !asNew && this.editingPinId ? this.editingPinId : crypto.randomUUID(),
      label: this.pinLabel,
      ...this.target,
      inputs: { ...this.inputs },
      quickStart: this.#pinQuickStart,
    };
  }
}
