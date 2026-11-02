/**
 * The studio's slice of the URL, and the seam a host answers it with.
 *
 * A studio reflects part of its state into the address bar so a reload reopens what was open
 * and a link carries what the sender was looking at. That is ONE concern with two directions,
 * and it is not the same concern as moving somewhere: nothing here changes the page, every
 * write is a patch of the same query string the surface is already on.
 *
 * That distinction is why this is separate from `NavigationSeam` in
 * `@mountaya/studio-react/headless`, which takes a PATH and moves. A single seam carrying
 * both would hand a host one object with two unrelated jobs, and would freeze the studio's own
 * route into the contract: every write here targets the page the studio is mounted on, so
 * naming it would be a constant nobody can change.
 */

/**
 * MirroredSearch is the slice of a URL the studio owns.
 *
 * Four map facets, the open itinerary, the organization whose collections are in view, and the
 * one transient flag a create flow raises. Every field is optional because a URL carries none
 * of them until something is chosen, and `undefined` in a PATCH means "remove this key" rather
 * than "leave it alone", which is how a verb that closes a detail clears it.
 */
export interface MirroredSearch {
  /** Raised while a create flow is open, so a reload lands back on the form. */
  creating?: boolean | undefined;
  /** The enrichment overlays shown over the base map, by slug. */
  enrichments?: string[] | undefined;
  /** The itinerary the editor holds, so a reload reopens it. */
  itinerary_id?: string | undefined;
  /**
   * The organization whose collections are being browsed, ABSENT for the personal scope.
   *
   * Absence is the spelling rather than a sentinel, because that is how the listing endpoints
   * spell it, and it is in the URL rather than in component state so a reload lands on the
   * same folders and a link carries them. A host with no organizations never sets it.
   */
  organization_id?: string | undefined;
  /** The map overlay shown, by slug. */
  overlay?: string | undefined;
  /** The base terrain, by slug. */
  terrain?: string | undefined;
  /** How far from now the time-aware overlays read, in minutes. */
  time_offset?: number | undefined;
}

/**
 * StudioUrlSeam is how a host lets the studio read and write its own slice of the URL.
 *
 * Without it, the surfaces that mirror state would be the one place that knew a router by
 * name, reaching for a route tree, a path and a search schema at once. None of those are their
 * business: they mirror the values of {@link MirroredSearch} into whatever URL they are given.
 *
 * Four members, and the shape of each is a decision rather than a convenience:
 *
 * - `readOnce` is the init source, read at mount and not subscribed. A surface dispatches one
 *   tool per present param exactly once, so a subscribing read here would re-fire them.
 * - `read` and `subscribe` are the live slice, as a function that reads and a function that
 *   subscribes and returns its release. No member is a hook: this package names no framework,
 *   so a host with no React answers the seam with a variable and a set of listeners, and a
 *   port answers it at all. A React binding joins the two through `useSyncExternalStore`. They
 *   name the mirrored slice and take no selector, because a selector has to survive a router's
 *   own generics on the way through and there is only ever one slice to read.
 * - `write` takes a PATCH, never a whole-search reducer. A reducer would have to return the
 *   host's complete search type, which routers commonly split in two (TanStack validates
 *   `zoom` from `string | number` down to `number`), so a function written against either shape
 *   fails against the other. A patch of keys the studio owns has no such split, and the host
 *   merges it into whatever it holds.
 *
 *   It may answer a PROMISE, and a caller may await it. Most writes do not care (a handler
 *   patches the URL on its way out and has nothing to sequence against it), but a surface that
 *   must not act until the navigation has LANDED does: arming an edit engine before a
 *   create→editor transition trips the unsaved-edits guard on the transition it just caused.
 *   Returning void is the ordinary case and stays valid; a host whose router navigates
 *   asynchronously says so by handing the promise back.
 *
 * `hash` rides the write because MapLibre owns the `#view` camera through `history.replaceState`,
 * which a router does not observe: a search write that did not re-assert it would drop the
 * camera from the URL.
 *
 * The whole seam is OPTIONAL on the tool context, and its absence is defined: a host without a
 * router (an embed, a render-free test) mutates its state and mirrors nothing.
 *
 * @example
 * ```ts
 * declare const router: {
 *   navigate: (search: MirroredSearch, hash: string | undefined) => void;
 *   onSearchChange: (listener: () => void) => () => void;
 *   search: () => MirroredSearch;
 * };
 *
 * const url: StudioUrlSeam = {
 *   read: () => router.search(),
 *   readOnce: () => router.search(),
 *   subscribe: (listener) => router.onSearchChange(listener),
 *   write: (patch, options) => router.navigate({ ...router.search(), ...patch }, options?.hash),
 * };
 * ```
 */
export interface StudioUrlSeam {
  /**
   * read answers the mirrored slice as the URL holds it now, by reference: the same object on
   * every call until one of its values changes. A subscriber reads it once it is told, and a
   * binding compares two reads by identity, so a read that built a new object per call would
   * read as a change every time.
   */
  read: () => MirroredSearch;
  /** readOnce answers the slice as the URL holds it at mount. Read once, and never subscribed. */
  readOnce: () => MirroredSearch;
  /**
   * subscribe registers a listener the host tells after each change of the mirrored slice, and
   * returns its release, which is idempotent. A change to another part of the URL tells nobody.
   */
  subscribe: (listener: () => void) => () => void;
  /**
   * write merges a patch of the keys the studio owns into the URL. A key stated as `undefined`
   * is removed. It may answer a promise that settles once the navigation has landed.
   */
  write: (patch: MirroredSearch, options?: { hash?: string | undefined }) => void | Promise<void>;
}

/** The empty slice, hoisted so the inert seam answers ONE object across every read. */
const nothingMirrored: MirroredSearch = {};

/** The inert seam's release: nothing was registered, so there is nothing to let go of. */
const releaseNothing = (): void => {};

/**
 * inertStudioUrlSeam is the seam a host with no address bar to lend gets.
 *
 * It reads empty, tells no subscriber and drops every write, which is the absence the interface
 * above already describes: the studio mutates its state and mirrors nothing, so a reload opens
 * an empty studio and a copied link carries the page and not the view.
 *
 * A constant rather than a factory, and `read` answering one hoisted object rather than a fresh
 * literal, because a binding reads it on every render of the surface that mirrors: a new object
 * per call is a new dependency per render, and the write it triggers would re-enter the seam
 * that produced it.
 */
export const inertStudioUrlSeam: StudioUrlSeam = {
  read: () => nothingMirrored,
  readOnce: () => nothingMirrored,
  subscribe: () => releaseNothing,
  write: () => {},
};
