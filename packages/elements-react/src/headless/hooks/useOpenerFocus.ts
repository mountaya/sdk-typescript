import { useLayoutEffect, useState } from "react";

/** HandBack is a dialog that has closed, and what it is about to hand the focus back to. */
interface HandBack {
  /** What held the focus as the dialog went: a control of its own. */
  readonly heldAtClose: Element | null;
  /** What can take the focus, nearest first. */
  readonly openers: readonly HTMLElement[];
  /** When the dialog opened, among the dialogs of the page. */
  readonly order: number;
}

/**
 * The dialogs that have just closed, until the focus is handed back.
 *
 * One set for every dialog of the page, whichever shell calls the hook: a confirmation from one
 * design system over a drawer from another closes in one commit, and the order they hand the
 * focus back in is read across both. That is why the hook is published once and imported, never
 * copied: a copy keeps a set of its own and hands back blind to the other.
 *
 * A dialog that replaces another in one commit (a place read, then edited) was opened from a
 * control of the one it replaces, which leaves with it: it takes over what that one was holding.
 */
const handingBack = new Set<HandBack>();

/** How many dialogs have opened, which orders them: one opened over another has the higher. */
let dialogsOpened = 0;

/** reachable reports whether any of the openers is still on the page. */
const reachable = (openers: readonly HTMLElement[]): boolean =>
  openers.some((opener) => opener.isConnected);

/**
 * inDialog reports whether a control is one of a dialog's own, which is what a dialog that fades
 * out leaves the focus on: a control still on the page, and about to go.
 */
const inDialog = (control: Element): boolean => control.closest('[role="dialog"]') !== null;

/**
 * handBack puts the focus on what opened the dialogs that have just closed.
 *
 * Outermost first. A question that closes with the dialog under it was opened from a control of
 * that dialog, which a dialog that fades out still shows: no place to leave a reader. Once the
 * outer one has handed the focus back, it is somewhere, and the inner one leaves it there.
 *
 * Focus that has gone somewhere of its own accord is left where it is: into the dialog that
 * follows, onto a field the next page focuses, onto a control the page focused as it closed
 * the dialog. It is handed back only from nowhere (the page's body), or from the control of a
 * dialog that held it as the dialog went.
 */
const handBack = (): void => {
  const closed = [...handingBack].sort((one, other) => one.order - other.order);
  handingBack.clear();

  // A page torn down between the close and this task has no focus left to hand back.
  if (typeof document === "undefined") {
    return;
  }

  for (const { heldAtClose, openers } of closed) {
    const held = document.activeElement;
    if (held === null || held === document.body || (held === heldAtClose && inDialog(held))) {
      openers.find((opener) => opener.isConnected)?.focus({ preventScroll: true });
    }
  }
};

/**
 * What can take the focus back. A menu is labelled by its button; a dialog is labelled by its
 * heading and a field by its label, which name things and take no focus.
 */
const FOCUSABLE = "a[href], button, input, select, textarea, [tabindex]";

/**
 * buttonOf finds the button that opened the nearest menu or popover a control sits in.
 *
 * A menu names the button that opened it (`aria-labelledby`), and once the menu has closed that
 * name is all that is left of the way in.
 */
const buttonOf = (control: HTMLElement): HTMLElement | null => {
  for (
    let popup = control.closest("[aria-labelledby]");
    popup !== null;
    popup = popup.parentElement?.closest("[aria-labelledby]") ?? null
  ) {
    const button = document.getElementById(popup.getAttribute("aria-labelledby") ?? "");
    if (button?.matches(FOCUSABLE) === true && !popup.contains(button)) {
      return button;
    }
  }

  return null;
};

/**
 * openersNow lists what the focus can go back to, nearest first: the control that holds it now,
 * then the button of each menu or popover that control was reached through.
 */
const openersNow = (): readonly HTMLElement[] => {
  // No document, no focus: a render on a server opens no dialog.
  if (typeof document === "undefined") {
    return [];
  }

  const openers: HTMLElement[] = [];
  const held = document.activeElement;

  let opener = held instanceof HTMLElement && held !== document.body ? held : null;
  // A control met twice is a loop of names, and ends the walk.
  while (opener !== null && !openers.includes(opener)) {
    openers.push(opener);
    opener = buttonOf(opener);
  }

  return openers;
};

/**
 * useOpenerFocus hands the focus back to the control that opened a dialog once the dialog has
 * closed, whichever way it closed: its close button, Escape, a click outside it, a submit.
 *
 * Call it in a dialog's shell with the dialog's open state. It serves both ways a shell holds a
 * dialog: mounted while it is open and unmounted to close, and mounted throughout with its open
 * state toggled. A dialog library that returns the focus on a change of its open state returns
 * none for a dialog mounted already open, which is no change; this hook does. That library's own
 * return can stay on beside it: the hook hands the focus back only from the page's body or from
 * the closing dialog's own control, so where the library already put it back, it is left there.
 *
 * What opened the dialog is read as the shell renders open. Opened from an item of a menu or a
 * popover, the dialog goes back to the button that opened that menu, which the menu names in its
 * `aria-labelledby`: the item leaves with the menu. Dialogs that close together hand the focus
 * back outermost first, so a confirmation that closes with the dialog under it leaves the reader
 * on what opened that dialog. A dialog opened from a control of another that closes in the same
 * commit goes back to what opened the first.
 *
 * The focus is handed back a task after the close, and only from the page's body or from the
 * control of the dialog that held it as the dialog went. Focus the page has moved somewhere of
 * its own accord by then (the next dialog, a field the next view focuses) stays where it is, and
 * an opener that has left the page gets nothing in its place.
 *
 * @param opened Whether the dialog is open. A shell mounted only while its dialog is open passes
 *   `true`.
 *
 * @example
 * ```tsx
 * import { useOpenerFocus } from "@mountaya/elements-react/headless";
 * import type { ReactNode } from "react";
 *
 * const Dialog = ({
 *   children,
 *   label,
 *   opened,
 * }: {
 *   children: ReactNode;
 *   label: string;
 *   opened: boolean;
 * }) => {
 *   useOpenerFocus(opened);
 *
 *   return opened ? (
 *     <div aria-label={label} aria-modal="true" role="dialog">
 *       {children}
 *     </div>
 *   ) : null;
 * };
 * ```
 */
export const useOpenerFocus = (opened: boolean): void => {
  // Read while rendering, the last moment the control that opened the dialog is sure to be
  // there: a menu with no closing animation takes its item away in the very commit that mounts
  // the dialog, and the dialog's focus trap moves the focus inside a task after it.
  const [openers, setOpeners] = useState(() => (opened ? openersNow() : null));
  if (opened !== (openers !== null)) {
    setOpeners(opened ? openersNow() : null);
  }

  useLayoutEffect(() => {
    if (openers === null) {
      return;
    }

    // A dialog this one replaces has left by now, and the control that opened this one with it:
    // what that dialog was about to hand back is this one's to hand back instead.
    const replaced = reachable(openers)
      ? undefined
      : [...handingBack].reverse().find((closed) => reachable(closed.openers));
    if (replaced !== undefined) {
      handingBack.delete(replaced);
    }
    const back = replaced?.openers ?? openers;

    dialogsOpened += 1;
    const order = dialogsOpened;

    return () => {
      handingBack.add({ heldAtClose: document.activeElement, openers: back, order });
      // A task later, past the browser's own move of the focus as the dialog leaves: by then the
      // dialog has left the page, or has started to fade out of it.
      window.setTimeout(handBack, 0);
    };
  }, [openers]);
};
