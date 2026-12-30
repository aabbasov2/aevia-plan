"use client";

import { useEffect, useRef } from "react";

/**
 * Shared modal-dialog primitive (Lane F6, inventory §9.1 / item 21).
 *
 * Every modal that calls useEscapeClose(open, onClose) now gets, with no
 * per-modal wiring:
 *  - Escape closes only the TOPMOST dialog (stack), never every layer.
 *  - Tab / Shift+Tab are trapped inside the dialog.
 *  - Background siblings along the ancestor chain are made `inert`
 *    (pointer + keyboard + AT) while the dialog is open, restored after.
 *  - A dialog rendered inside an already-inerted subtree has its own
 *    ancestor chain un-inerted while open (else it inherits `inert`
 *    and is unusable), restored on close per the outer dialog's claim.
 *  - Focus moves into the dialog on open (respecting an existing
 *    autoFocus inside it) and is restored to the opener on close.
 *  - `isAnyDialogOpen()` lets global shortcuts (⌘K) stand down under a modal.
 *
 * The dialog element is claimed from the DOM ([aria-modal="true"], last
 * unclaimed) because existing modals render their own markup; the hook is
 * the one place they all already call.
 */

type DialogEntry = {
  id: number;
  dialog: HTMLElement | null;
  restoreFocus: HTMLElement | null;
  inerted: Array<{ el: HTMLElement; wasInert: boolean }>;
  /** Ancestors of this dialog that were inert when it opened (inerted
   * by an outer dialog) and had to be un-inerted so this dialog is
   * usable at all; restored on close while an outer dialog still
   * claims them as background. */
  unInerted: HTMLElement[];
  onClose: () => void;
};

const stack: DialogEntry[] = [];
let nextId = 1;

export function isAnyDialogOpen(): boolean {
  if (stack.length > 0) return true;
  // Dialogs that do not use the hook (e.g. focus overlay markup) still
  // count for shortcut suppression.
  return (
    typeof document !== "undefined" &&
    document.querySelector('[aria-modal="true"]') !== null
  );
}

/** Pure trap maths, unit-tested: index to focus next, or -1 to let Tab pass. */
export function nextTrapIndex(
  focusableCount: number,
  activeIndex: number,
  shiftKey: boolean,
): number {
  if (focusableCount <= 0) return -1;
  if (activeIndex < 0) return shiftKey ? focusableCount - 1 : 0;
  if (shiftKey) return activeIndex === 0 ? focusableCount - 1 : -1;
  return activeIndex === focusableCount - 1 ? 0 : -1;
}

/** Minimal structural view of an element for the ancestor walk. */
export interface InertChainNode {
  inert: boolean;
  parentElement: InertChainNode | null;
}

/**
 * Ancestors of `dialog` that are currently inert, innermost first.
 * Pure + unit-tested. A nested dialog rendered inside a subtree an
 * outer dialog inerted inherits `inert` (it is not a property the
 * dialog can opt out of), which makes every control inside it dead;
 * activation must un-inert this chain first (wave-2 QA P2 residual).
 */
export function inertAncestorsOf(dialog: InertChainNode): InertChainNode[] {
  const chain: InertChainNode[] = [];
  let node: InertChainNode | null = dialog.parentElement;
  while (node) {
    if (node.inert) chain.push(node);
    node = node.parentElement;
  }
  return chain;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusableIn(dialog: HTMLElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) =>
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-hidden") !== "true" &&
      el.offsetParent !== null,
  );
}

function claimDialog(entry: DialogEntry): HTMLElement | null {
  const claimed = new Set(stack.map((e) => e.dialog).filter(Boolean));
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('[aria-modal="true"]'),
  ).filter((el) => !claimed.has(el));
  const dialog = candidates[candidates.length - 1] ?? null;
  entry.dialog = dialog;
  return dialog;
}

function inertBackground(entry: DialogEntry, dialog: HTMLElement) {
  let node: HTMLElement | null = dialog;
  while (node && node !== document.body) {
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) break;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === node || !(sibling instanceof HTMLElement)) continue;
      if (sibling.tagName === "SCRIPT" || sibling.tagName === "STYLE") continue;
      // Never inert an ancestor of another open dialog.
      if (
        stack.some(
          (e) => e !== entry && e.dialog && sibling.contains(e.dialog),
        )
      ) {
        continue;
      }
      entry.inerted.push({ el: sibling, wasInert: sibling.inert === true });
      sibling.inert = true;
    }
    node = parent;
  }
}

function activate(entry: DialogEntry) {
  const dialog = claimDialog(entry);
  if (!dialog) return;
  // Nested-dialog rescue: if this dialog was rendered inside a subtree
  // an outer dialog already inerted, it inherits inert and is unusable
  // (no focus, no clicks, hidden from AT). Un-inert its ancestor chain
  // for as long as it is open; cleanup re-inerts each ancestor only
  // while another still-open dialog claims it as background.
  for (const ancestor of inertAncestorsOf(dialog as unknown as InertChainNode)) {
    const el = ancestor as unknown as HTMLElement;
    el.inert = false;
    entry.unInerted.push(el);
  }
  inertBackground(entry, dialog);
  if (!dialog.hasAttribute("tabindex")) dialog.tabIndex = -1;
  const active = document.activeElement as HTMLElement | null;
  if (!active || !dialog.contains(active)) {
    const first = focusableIn(dialog)[0];
    (first ?? dialog).focus({ preventScroll: true });
  }
}

export function useEscapeClose(open: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const entry: DialogEntry = {
      id: nextId++,
      dialog: null,
      restoreFocus:
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== document.body
          ? document.activeElement
          : null,
      inerted: [],
      unInerted: [],
      onClose: () => onCloseRef.current(),
    };
    stack.push(entry);
    // Dialog markup is committed before effects run; one rAF retry covers
    // surfaces that mount their dialog a tick after `open` flips.
    activate(entry);
    const raf = entry.dialog
      ? 0
      : requestAnimationFrame(() => {
          if (stack.includes(entry) && !entry.dialog) activate(entry);
        });

    function onKeyDown(event: KeyboardEvent) {
      if (stack[stack.length - 1] !== entry) return; // topmost only
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        entry.onClose();
        return;
      }
      if (event.key !== "Tab" || !entry.dialog) return;
      const items = focusableIn(entry.dialog);
      const activeIndex = items.indexOf(document.activeElement as HTMLElement);
      const next = nextTrapIndex(items.length, activeIndex, event.shiftKey);
      if (next >= 0) {
        event.preventDefault();
        items[next].focus({ preventScroll: true });
      } else if (items.length === 0) {
        event.preventDefault();
        entry.dialog.focus({ preventScroll: true });
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown, true);
      const index = stack.indexOf(entry);
      if (index >= 0) stack.splice(index, 1);
      for (const { el, wasInert } of entry.inerted) {
        if (!wasInert) el.inert = false;
      }
      // Restore the un-inerted ancestor chain: an ancestor goes back to
      // inert only while another still-open dialog claims it as
      // background (the outer dialog that inerted it is still open).
      // If that dialog already closed, its own cleanup cleared the
      // claim, so the ancestor must stay un-inerted — re-inerting here
      // would strand a top-level container after all dialogs closed.
      for (const el of entry.unInerted) {
        el.inert = stack.some((e) => e.inerted.some((i) => i.el === el));
      }
      const active = document.activeElement as HTMLElement | null;
      const focusInsideDialog =
        !active ||
        active === document.body ||
        (entry.dialog !== null && entry.dialog.contains(active));
      if (
        focusInsideDialog &&
        entry.restoreFocus &&
        entry.restoreFocus.isConnected
      ) {
        entry.restoreFocus.focus({ preventScroll: true });
      }
    };
  }, [open]);
}
