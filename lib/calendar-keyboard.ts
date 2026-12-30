/**
 * Scope guard for global calendar shortcuts (Ctrl/Cmd+C/X/V, Delete).
 * These must never hijack typing, text selection, or a modal dialog:
 * Delete behind a dialog previously destroyed selected events with no
 * confirm and no undo.
 */
export type CalendarShortcutContext = {
  /** Focus is in an input/textarea/select/contentEditable. */
  editableTarget: boolean;
  /** Any modal dialog is open (import, overlap review, editor, ...). */
  modalOpen: boolean;
  /** The user has page text selected (Ctrl+C/X belongs to the text). */
  hasTextSelection: boolean;
  /** Focus is inside the calendar surface (grid or selection toolbar). */
  focusInsideCalendar: boolean;
  /** Focus is on <body> (e.g. right after clicking a slot/block). */
  focusOnBody: boolean;
  modifier: boolean;
  key: string;
};

export function shouldHandleCalendarShortcut(ctx: CalendarShortcutContext): boolean {
  if (ctx.editableTarget || ctx.modalOpen) return false;
  const key = ctx.key.toLowerCase();
  if (ctx.modifier && (key === "c" || key === "x") && ctx.hasTextSelection) return false;
  // Outside the calendar (nav, buttons, other panels) shortcuts are not ours.
  if (!ctx.focusInsideCalendar && !ctx.focusOnBody) return false;
  return true;
}

/** True when the event target is, or is inside, a text-entry surface. */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
  );
}
