/**
 * Holding a departure the studio is not ready to allow.
 *
 * Only a host can implement it: intercepting a navigation means reaching into whatever router
 * drew the link, which is the one thing a studio never owns. So it is a seam, and it is stated
 * here for the reason the rest of this directory is: the list of what a host must answer is the
 * port's checklist, and one stated beside its React provider instead is one a port reading
 * `@mountaya/studio` would never find.
 *
 * Nothing here names a router, a history, a framework or the DOM. The browser's own close-tab
 * prompt is the other half of the same guard and is NOT here, because `beforeunload` is a DOM
 * API with no analogue on a phone: a binding wires that itself, and a port answers the
 * equivalent question its platform asks.
 */

import type { AGENT_PANEL_SEARCH_KEYS, MapStateSearchKey } from "../../search/rules/params.js";

/**
 * StudioNavigationTarget is as much of a location as a blocking decision needs.
 *
 * A pathname and a search record, because that is the pair the studio's guards actually compare:
 * leaving the editor is a pathname change, and toggling an overlay is a search change a guard
 * must NOT read as leaving. A router's own location type carries more (a hash, matched routes,
 * typed params), and naming it would make this a re-export of somebody's types rather than a
 * seam.
 */
export interface StudioNavigationTarget {
  readonly pathname: string;
  readonly search: Readonly<Record<string, unknown>>;
}

/** StudioNavigationAttempt is one navigation the host is about to perform. */
export interface StudioNavigationAttempt {
  readonly current: StudioNavigationTarget;
  readonly next: StudioNavigationTarget;
}

/**
 * StudioNavigationHold is a held navigation, and the two ways out of it.
 *
 * `proceed` and `reset` are always callable, unlike a router's own resolver pair, which is
 * undefined until something is actually held. A surface renders its prompt on `blocked` and
 * wires both buttons once; making the caller write `proceed?.()` would put an optional call on
 * the one path where doing nothing strands the reader.
 */
export interface StudioNavigationHold {
  /** Whether a navigation is being held right now, waiting for an answer. */
  readonly blocked: boolean;
  /** Let the held navigation through. */
  proceed(): void;
  /** Abandon the held navigation and stay. */
  reset(): void;
}

/**
 * StudioNavigationBlocker holds an in-app navigation until the studio answers for it.
 *
 * The predicate is called with each attempt and the host holds the ones it refuses.
 *
 * A React host's binding calls hooks (a router's own blocker), so the seam is invoked
 * unconditionally in a component body, exactly like a hook, and its IDENTITY must be stable
 * across renders. That is a constraint the binding enforces, not one this type can express;
 * `StudioNavigationBlockerProvider` in `@mountaya/studio-react` memoizes it for that reason.
 */
export type StudioNavigationBlocker = (
  shouldBlock: (attempt: StudioNavigationAttempt) => boolean,
) => StudioNavigationHold;

/**
 * inertNavigationHold is what a studio mounted without a host router binding reads: nothing is
 * ever held.
 *
 * That is the honest absence rather than a gap. A studio cannot intercept a navigation it cannot
 * see, and pretending otherwise would leave a prompt that never opens in front of a reader who
 * has already left. A binding's own tab-close guard needs no host at all, so the work a reader
 * would actually lose stays protected either way.
 */
export const inertNavigationHold: StudioNavigationHold = {
  blocked: false,
  proceed: () => {},
  reset: () => {},
};

/** inertNavigationBlocker is the blocker a studio reads when no host supplied one. */
export const inertNavigationBlocker: StudioNavigationBlocker = () => inertNavigationHold;

/** One key of a search record the studio writes for itself as its state moves. */
type StudioOwnSearchKey = MapStateSearchKey | (typeof AGENT_PANEL_SEARCH_KEYS)[number];

/**
 * studioOwnSearchKeys is every search key the studio writes for itself, each keyed by itself:
 * the map's live-written state (`MAP_STATE_SEARCH_KEYS`) and the co-pilot panel's conversations
 * (`AGENT_PANEL_SEARCH_KEYS`).
 *
 * The `satisfies` clause fails `tsc` in both directions, so this literal and those lists are
 * one vocabulary: a key either list gains leaves a missing member, and a key neither declares
 * is an excess property. The lists are read as types and never imported as values, so this
 * entry carries no module of the search params, whose schemas a host that answers a seam has
 * no use for.
 */
const studioOwnSearchKeys = {
  activeThread: "activeThread",
  enrichments: "enrichments",
  overlay: "overlay",
  terrain: "terrain",
  threads: "threads",
  time_offset: "time_offset",
} as const satisfies { [K in StudioOwnSearchKey]: K };

/**
 * isParsedLiteral reports whether `value` is what a router writes for a repeated or a nested
 * key: an array, or an object whose prototype is `Object.prototype` or none.
 *
 * An instance of a class (a `Date`, a `Set`, a `Map`) keeps what it holds where a walk of its
 * own members sees none of it, so two of them walk as two empty records whatever they hold.
 */
const isParsedLiteral = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  if (Array.isArray(value)) {
    return true;
  }

  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
};

/** listOf answers `value` as a list where it is one, and `null` where it is anything else. */
const listOf = (value: unknown): readonly unknown[] | null => (Array.isArray(value) ? value : null);

/** ownMember reads a member the record states itself, and `undefined` for one it inherits. */
const ownMember = (record: Readonly<Record<string, unknown>>, key: string): unknown =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/**
 * sameSearchValue reports whether two values of one search key state the same thing.
 *
 * A search record is what a router parsed out of a URL: strings, numbers and booleans, and for a
 * repeated or a nested key a list or a record of them. A router that parses on every navigation
 * answers a new list each time, so a list is compared member by member and in order, and a
 * record key by key, with a member stated as `undefined` read as one left out, which is how
 * {@link isStudioOwnNavigation} reads a key of the search itself.
 *
 * Everything else is compared by `Object.is`. That holds for an instance of a class too, which
 * a router that validates its search may hand: two instances are one value only when they are
 * one object, so two equal instants read as a change, and the prompt that follows is the safe
 * answer for a value this cannot read.
 */
const sameSearchValue = (current: unknown, next: unknown): boolean => {
  if (Object.is(current, next)) {
    return true;
  }

  if (!isParsedLiteral(current) || !isParsedLiteral(next)) {
    return false;
  }

  const currentList = listOf(current);
  const nextList = listOf(next);
  if (currentList !== null || nextList !== null) {
    return (
      currentList !== null &&
      nextList !== null &&
      currentList.length === nextList.length &&
      currentList.every((member, index) => sameSearchValue(member, nextList[index]))
    );
  }

  const keys = new Set<string>([...Object.keys(current), ...Object.keys(next)]);
  for (const key of keys) {
    if (!sameSearchValue(ownMember(current, key), ownMember(next, key))) {
      return false;
    }
  }

  return true;
};

/**
 * isStudioOwnNavigation reports whether a navigation is the studio mirroring its own state into
 * the URL: the pathname stays, and every search key whose value differs is one the studio
 * writes for itself ({@link studioOwnSearchKeys}).
 *
 * It is the one rule every navigation guard reads, so a guard over an open edit and a guard
 * over a driving agent run agree on what leaving is. A changed content key (`itinerary_id`, a
 * filter) or a changed pathname is a departure, and a navigation that changes nothing at all is
 * not one. A value is compared by what it states ({@link sameSearchValue}), so a list a router
 * parsed again is no change. An instance of a class (a `Date` a validating router hands) is
 * compared by identity, so two of them are a change unless they are one object.
 *
 * @param attempt - The navigation a host is about to perform.
 * @returns Whether the navigation only refines the view the reader is on, which no guard holds.
 *
 * @example
 * ```ts
 * declare const editing: () => boolean;
 * declare const blocker: StudioNavigationBlocker;
 *
 * // Toggling an overlay mid-edit raises no prompt, and leaving the itinerary does.
 * const hold = blocker((attempt) => editing() && !isStudioOwnNavigation(attempt));
 * ```
 */
export const isStudioOwnNavigation = ({ current, next }: StudioNavigationAttempt): boolean => {
  if (next.pathname !== current.pathname) {
    return false;
  }

  const keys = new Set<string>([...Object.keys(current.search), ...Object.keys(next.search)]);
  for (const key of keys) {
    if (
      !Object.hasOwn(studioOwnSearchKeys, key) &&
      !sameSearchValue(current.search[key], next.search[key])
    ) {
      return false;
    }
  }

  return true;
};
