/**
 * The web view's own context menu („Zurück“, „Aktualisieren“, „Drucken“) has
 * no place in an app; it stays only where it copies or pastes text.
 */

/** Part of the user's text selection. Panel chrome is never selectable. */
export function onSelectedText(target: Element) {
  const selection = getSelection();
  return (
    !!selection &&
    !selection.isCollapsed &&
    selection.containsNode(target, true) &&
    getComputedStyle(target).userSelect !== 'none'
  );
}

/** Window handler of the installed app; the panel's menus open before it. */
export function closeWebMenu(event: MouseEvent) {
  const { target } = event;
  const keeps =
    target instanceof Element &&
    (target.matches('textarea, input:not([type="checkbox"], [type="radio"])') ||
      onSelectedText(target));
  if (!keeps) event.preventDefault();
}
