<script lang="ts">
  import Icon from './Icon.svelte';
  import { m } from './i18n/index.svelte';
  import { hasDefault, inputOptions } from './model';
  import type { InputSpec, InputValue, Workflow } from './types';

  let {
    workflow,
    values,
    invalid = null,
    describedBy,
    disabled,
    onChange,
  }: {
    workflow: Workflow | undefined;
    values: Record<string, InputValue>;
    /** Name of the input that blocks the start; its field is marked. */
    invalid?: string | null;
    /** ID of the message that explains the marked field. */
    describedBy?: string | undefined;
    disabled: boolean;
    onChange: (name: string, value: InputValue) => void;
  } = $props();
  const inputs = $derived(workflow?.inputs ?? []);
  /** Hint for a type its control does not show; raw type names never reach the UI. */
  const typeHint = ({ type }: InputSpec) =>
    type === 'number' || type === 'environment'
      ? m().dispatch.inputs.types[type]
      : undefined;

  /**
   * What was typed into a number field and the value it stands for: `1.0` on
   * the way to `1.05` stays, while the value written again would be `1`. A
   * whole number too long to be sent exactly shows what is sent instead.
   */
  const typed = $state<Record<string, { text: string; value: InputValue }>>({});
  /** Text shown in a field; numbers keep their digits, unset values stay empty. */
  const text = (input: InputSpec) => {
    const value = values[input.name] ?? '';
    const own = typed[input.name];
    if (own && Object.is(own.value, value)) return own.text;
    // A half-typed number: the browser keeps what was typed so far.
    return Number.isNaN(value) ? '' : String(value);
  };
  /** The field's note and, while it blocks the start, the message naming it. */
  const description = (input: InputSpec) =>
    [
      input.note ? `input-note-${input.name}` : '',
      input.name === invalid ? (describedBy ?? '') : '',
    ]
      .filter(Boolean)
      .join(' ') || undefined;
  const invalidFlag = (input: InputSpec) =>
    input.name === invalid ? 'true' : undefined;
  /** An empty number field is unset, not zero; a half-typed one is no number. */
  const parseNumber = ({ value, validity }: HTMLInputElement): InputValue =>
    validity.badInput ? NaN : value === '' ? '' : Number(value);
  function typeNumber(name: string, field: HTMLInputElement) {
    const value = parseNumber(field);
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
      delete typed[name];
      // Typed again it stands for the same value, which Svelte does not rewrite.
      field.value = String(value);
    } else typed[name] = { text: field.value, value };
    onChange(name, value);
  }
</script>

<!-- A closed select cuts a long value: its wrapper's tooltip gives it whole, as
     in DispatchTargetFields. -->
{#if inputs.length}<div
    class="workflow-inputs"
    role="group"
    aria-label={m().dispatch.inputs.group}
  >
    {#each inputs as input (input.name)}
      {#if input.type === 'boolean'}<label class="boolean-field">
          <strong>{input.label}</strong><input
            type="checkbox"
            aria-label={input.label}
            checked={values[input.name] === true}
            onchange={(event) =>
              onChange(input.name, event.currentTarget.checked)}
            {disabled}
          /><span class="switch" aria-hidden="true"></span>
        </label>
      {:else}<label class="field">
          <span>
            {input.label}{#if input.required}<span class="required">
                *
              </span>{/if}{#if typeHint(input)}<small>
                {typeHint(input)}
              </small>{/if}
          </span>{#if input.type === 'choice' || input.type === 'environment'}<span
              class="select-box"
              title={text(input) || undefined}
            >
              <select
                aria-label={input.label}
                aria-required={input.required ? 'true' : undefined}
                aria-invalid={invalidFlag(input)}
                aria-describedby={description(input)}
                value={text(input)}
                onchange={(event) =>
                  onChange(input.name, event.currentTarget.value)}
                {disabled}
              >
                {#if !input.required && !hasDefault(input)}<option value="">
                    {m().dispatch.inputs.unset}
                  </option>{/if}{#each inputOptions(input) as option, index (index)}<option
                    value={option}
                  >
                    {option}
                  </option>{/each}
              </select><Icon name="down" size={14} />
            </span>{:else if input.type === 'number'}<input
              type="number"
              aria-label={input.label}
              aria-required={input.required ? 'true' : undefined}
              aria-invalid={invalidFlag(input)}
              aria-describedby={description(input)}
              value={text(input)}
              oninput={(event) => typeNumber(input.name, event.currentTarget)}
              step="any"
              {disabled}
            />{:else}<input
              type="text"
              aria-label={input.label}
              aria-required={input.required ? 'true' : undefined}
              aria-invalid={invalidFlag(input)}
              aria-describedby={description(input)}
              value={text(input)}
              oninput={(event) =>
                onChange(input.name, event.currentTarget.value)}
              autocomplete="off"
              {disabled}
            />{/if}{#if input.note}<small
              class="field-help"
              id={`input-note-${input.name}`}
            >
              {input.note}
            </small>{/if}
        </label>{/if}
    {/each}
  </div>{/if}
