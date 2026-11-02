/**
 * showsFocus says whether an element holds a focus the browser shows (`:focus-visible`): the
 * keyboard's, and not the one a pointer press leaves on a control that takes no text.
 *
 * A detail a pointer discloses by hovering is disclosed to a keyboard reader by this focus. Read
 * from a plain focus, a press would hold the detail open after the pointer has left.
 *
 * @param element The element asked about, or null for none, which shows no focus.
 */
export const showsFocus = (element: Element | null): boolean =>
  element?.matches(":focus-visible") ?? false;
