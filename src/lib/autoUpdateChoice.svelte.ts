import { validAutoUpdate } from './autoUpdate';
import type { Bridge } from './bridgeTypes';
import { errorMessage, fallbackError } from './format';

type AutoUpdatePort = Pick<Bridge, 'autoUpdate' | 'setAutoUpdate'>;

/**
 * „Updates automatisch installieren“ while the settings dialog is open. The
 * switch only stages a value; „Speichern“ writes it with `apply`.
 */
export class AutoUpdateChoice {
  /** The setting in effect; null until a read succeeded. */
  saved = $state<boolean | null>(null);
  /** The staged setting; null while untouched. */
  draft = $state<boolean | null>(null);
  /** Why the setting could not be read. */
  error = $state('');
  #port: AutoUpdatePort;

  constructor(port: AutoUpdatePort) {
    this.#port = port;
  }

  /** What the switch shows; until the setting was read it is neither on nor off. */
  get value() {
    return this.draft ?? this.saved ?? false;
  }
  get pending() {
    return this.draft !== null && this.draft !== this.saved;
  }

  stage = (enabled: boolean) => {
    if (this.saved === null) return;
    this.draft = enabled === this.saved ? null : enabled;
  };

  /** Reads until it succeeded once; a failure shows its message, never a guess. */
  read = async () => {
    if (this.saved !== null) return;
    this.error = '';
    try {
      const setting = validAutoUpdate(await this.#port.autoUpdate());
      if (setting) this.saved ??= setting.enabled;
      else this.error = fallbackError();
    } catch (cause) {
      this.error = errorMessage(cause);
    }
  };

  /** Writes the staged setting; a refusal rejects with the shell's user-facing message. */
  apply = async () => {
    const enabled = this.draft;
    if (enabled === null) return;
    this.saved = (await this.#port.setAutoUpdate(enabled)).enabled;
    this.draft = null;
  };
}
