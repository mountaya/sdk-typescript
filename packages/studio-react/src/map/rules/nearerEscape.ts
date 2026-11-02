import { EDITOR_ROOT_ATTRIBUTE } from "../../internal/rules/editorRoot.js";

/** DIALOG_SELECTOR matches a dialog: by its role, or the native element that carries it. */
const DIALOG_SELECTOR = 'dialog, [role="dialog"], [role="alertdialog"]';

/**
 * OPEN_LIST_SELECTOR matches an open popup's list: the trigger of a select, a combobox or a menu
 * button that states its list is open, or the list itself, which holds focus in a menu. A
 * disclosure that states only `aria-expanded` takes no key.
 */
const OPEN_LIST_SELECTOR =
  '[aria-expanded="true"][aria-haspopup]:not([aria-haspopup="false"]), [role="menu"], [role="listbox"]';

/**
 * STUDIO_ROOT_SELECTOR matches the outermost element of a studio: the root a studio of this
 * package marks, or the `mtya-studio` class the published stylesheet is declared under, which
 * `MountayaStudioHost` sets on the element that holds its sidenav, its studio and its portals.
 */
const STUDIO_ROOT_SELECTOR = `[${EDITOR_ROOT_ATTRIBUTE}], .mtya-studio`;

/**
 * nearerPathHolds reports whether an element on the event's composed path, between the press's
 * target and the studio's root, matches `selector`. What holds the studio is farther than the
 * studio, so the walk ends at its root.
 */
const nearerPathHolds = (event: Event, selector: string): boolean => {
  for (const node of event.composedPath()) {
    if (!(node instanceof Element)) {
      continue;
    }

    if (node.matches(selector)) {
      return true;
    }

    if (node.matches(STUDIO_ROOT_SELECTOR)) {
      return false;
    }
  }

  return false;
};

/** The Escape presses that landed on an open list, as the window's capture phase saw them. */
const closedOnList = new WeakSet<Event>();

/** The windows whose capture phase marks those presses. */
const watched = new WeakSet<Window>();

/** markListClose records an Escape that lands on an open list, before the list closes. */
const markListClose = (event: KeyboardEvent): void => {
  if (event.key === "Escape" && nearerPathHolds(event, OPEN_LIST_SELECTOR)) {
    closedOnList.add(event);
  }
};

/**
 * watchNearerEscape lets {@link keyTakenNearer} see an Escape that closed an open list.
 *
 * A list closes on the press itself and states it is closed before a listener on the window's
 * bubble phase runs, so the press is read on the window's capture phase, ahead of the list. One
 * listener serves every binding of a window, and a second call adds none. Call it as a binding
 * mounts, before any key it reads lands.
 */
export const watchNearerEscape = (): void => {
  if (typeof window === "undefined" || watched.has(window)) {
    return;
  }

  watched.add(window);
  window.addEventListener("keydown", markListClose, true);
};

/**
 * keyTakenNearer reports whether a key press belongs to a surface nearer the reader than a
 * binding on the window: one that prevented the press's default (the search box of
 * `@mountaya/elements-react`, an option picked with Enter), and, for Escape, a dialog the press
 * landed in or an open list it closed (a select, a combobox, a menu).
 *
 * The press is read along its composed path, so a surface drawn inside a shadow root is seen from
 * the window, where the press's target is the root's host. The path is read up to the studio's
 * root (the element that carries `data-studio-root` or the `mtya-studio` class): a dialog a host
 * mounts the studio in holds the studio, and an Escape inside the studio stays the studio's. A
 * list is seen only once {@link watchNearerEscape} has run on the page.
 *
 * A host page that prevents a key's default on the window ahead of the studio (to keep the
 * browser's save dialog off Cmd or Ctrl+S, for example) takes that key from the studio's
 * bindings as well.
 *
 * @param event The key press a window binding heard.
 * @returns True when the binding leaves the press alone.
 */
export const keyTakenNearer = (event: KeyboardEvent): boolean => {
  if (event.defaultPrevented) {
    return true;
  }

  if (event.key !== "Escape") {
    return false;
  }

  return (
    closedOnList.has(event) ||
    nearerPathHolds(event, DIALOG_SELECTOR) ||
    nearerPathHolds(event, OPEN_LIST_SELECTOR)
  );
};
