import { AUTO_UPDATE_DEFAULT, validAutoUpdate } from './autoUpdate';
import type { Bridge } from './bridgeTypes';

type AutoUpdatePort = Pick<Bridge, 'autoUpdate' | 'setAutoUpdate'>;

/**
 * „Updates automatisch installieren“ while the settings dialog is open. The
 * switch only stages a value; „Speichern“ writes it with `apply`.
 */
export class AutoUpdateChoice {
  /** The setting in effect; null until the first read finished. */
  saved = $state<boolean | null>(null);
  /** The staged setting; null while untouched. */
  draft = $state<boolean | null>(null);
  #port: AutoUpdatePort;

  constructor(port: AutoUpdatePort) {
    this.#port = port;
  }

  /** What the switch shows. */
  get value() {
    return this.draft ?? this.saved ?? AUTO_UPDATE_DEFAULT;
  }
  get pending() {
    return this.draft !== null && this.draft !== this.saved;
  }

  stage = (enabled: boolean) => {
    this.draft =
      enabled === (this.saved ?? AUTO_UPDATE_DEFAULT) ? null : enabled;
  };

  /** Reads once; an unreadable answer shows the default. */
  read = async () => {
    if (this.saved !== null) return;
    let enabled = AUTO_UPDATE_DEFAULT;
    try {
      enabled =
        validAutoUpdate(await this.#port.autoUpdate())?.enabled ?? enabled;
    } catch {
      /* The default shows; saving still writes the chosen value. */
    }
    this.saved ??= enabled;
    if (this.draft === this.saved) this.draft = null;
  };

  /** Writes the staged setting; a refusal rejects with the shell's user-facing message. */
  apply = async () => {
    const enabled = this.draft;
    if (enabled === null) return;
    this.saved = (await this.#port.setAutoUpdate(enabled)).enabled;
    this.draft = null;
  };
}
