import { openingFocus, type MenuFocus } from './menu';
import type { Point } from './menuPlace';

/** A button and the popup menu it opens; `options` go to `place` and `menu`. */
export class MenuButton {
  open = $state(false);
  trigger = $state<HTMLButtonElement>();
  #initial = $state<MenuFocus>('first');
  /** Where a right click opened the menu; null: under the button. */
  #pointer = $state.raw<Point | null>(null);

  get options() {
    const { trigger, close: onClose } = this;
    return { trigger, initial: this.#initial, pointer: this.#pointer, onClose };
  }
  show(focus: MenuFocus = 'first', at: Point | null = null) {
    this.#initial = focus;
    this.#pointer = at;
    this.open = true;
  }
  close = () => void (this.open = false);
  toggle = () => (this.open ? this.close() : this.show());
  /** Arrow keys on the closed button open its menu. */
  onKey = (event: KeyboardEvent) => {
    const focus = openingFocus(event.key);
    if (!focus) return;
    event.preventDefault();
    this.show(focus);
  };
  /** Closes first: the action finds focus on the button, a dialog its opener. */
  run(action: () => void) {
    this.trigger?.focus();
    this.close();
    action();
  }
}
