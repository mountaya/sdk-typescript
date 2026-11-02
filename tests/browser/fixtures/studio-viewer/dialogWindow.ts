/**
 * The serializable command surface the dialog page of the studio-viewer harness exposes on
 * window: a studio host laid out as a case asks, with one of its dialogs open over it.
 */

/** Which dialog a case opens: a centred one, or a full-screen surface. */
export type DialogKind = "centered" | "fullscreen";

/**
 * Where the host's root sits on the page. `embedded` is a fixed frame in a page that scrolls
 * past it; `page` is a root that wraps a page taller than the window, as an application that
 * mounts its whole shell inside one host does.
 */
export type DialogLayout = "embedded" | "page";

/** What a case states about the page it mounts. */
export interface DialogMountOptions {
  readonly dialog: DialogKind;
  readonly layout: DialogLayout;
  /** How far the page is scrolled, in CSS pixels, before the dialog opens. */
  readonly scrollY: number;
}

export interface DialogHarness {
  /**
   * Mounts the host in the layout asked for, scrolls the page, then opens the dialog, and
   * resolves once React has committed it.
   */
  mount(options: DialogMountOptions): Promise<void>;
}

declare global {
  interface Window {
    dialogHarness: DialogHarness;
  }
}
