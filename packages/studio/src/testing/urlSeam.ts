/**
 * The URL seam a suite runs against: the mirrored slice held in memory, as a host's router holds
 * it in an address bar.
 *
 * A handler writes a patch and a surface reads the slice back, so a suite asserts both halves:
 * what was written, and what the URL holds once it was. A seam written out by hand at each site
 * states every member of {@link StudioUrlSeam} again, and a member added to the seam is then an
 * edit of every one of them.
 *
 * It names no test runner, for the reason the fixtures next door give: a module inside a
 * published tarball may not import one.
 */

import { notifyListeners } from "../rules/listeners.js";
import type { MirroredSearch, StudioUrlSeam } from "../viewer/rules/url.js";

/**
 * FakeStudioUrlSeam is a {@link StudioUrlSeam} that keeps the mirrored slice in memory and
 * records every write.
 *
 * It behaves as the seam's contract states a host's router does: `write` merges a patch and
 * removes a key the patch states as `undefined`, `read` answers one object until a value
 * changes, and a subscriber is told once per write that changed the slice.
 *
 * It tells its subscribers as a studio engine tells its listeners: every subscriber is told, and
 * the fault of one that throws leaves no `write` and is surfaced on a microtask.
 */
export interface FakeStudioUrlSeam extends StudioUrlSeam {
  /**
   * The hash the last write carried, or `undefined` when it carried none and before any write.
   *
   * A write that carries no hash drops the one before it, as a router that does not observe the
   * map's own `#view` writes does.
   */
  readonly hash: () => string | undefined;
  /**
   * Every patch `write` was handed, in order and as handed, a key stated as `undefined` included.
   *
   * A recorded list and not a spy, so a suite states the writes of a dispatch in one `toEqual`
   * and an empty list says that nothing was mirrored.
   */
  readonly written: MirroredSearch[];
}

/** One value of the mirrored slice, whichever key holds it. */
type MirroredValue = MirroredSearch[keyof MirroredSearch];

/**
 * sameValue compares two values of the mirrored slice: by members for a list, and as `Object.is`
 * does otherwise, which is how a binding compares two reads. `NaN` equals itself there.
 */
const sameValue = (held: MirroredValue, next: MirroredValue): boolean =>
  Array.isArray(held) && Array.isArray(next)
    ? held.length === next.length && held.every((member, index) => Object.is(member, next[index]))
    : Object.is(held, next);

/**
 * statedEntries lists the entries of a slice or a patch that state a value: a key held as
 * `undefined` states none, and is left out.
 */
const statedEntries = (search: MirroredSearch): [string, MirroredValue][] =>
  Object.entries(search).filter(([, value]) => value !== undefined);

/**
 * heldSlice builds the slice the seam holds from the entries that state a value.
 *
 * A list is copied: a URL holds text, so a caller that changes its own list afterwards changes
 * nothing the seam reads. A value equal to the one `held` has under its key stays the held one,
 * so a list a write did not change reads as the same array after it.
 */
const heldSlice = (
  entries: readonly [string, MirroredValue][],
  held: ReadonlyMap<string, MirroredValue>,
): MirroredSearch =>
  Object.fromEntries(
    entries.map(([key, value]) => {
      const standing = held.get(key);
      if (sameValue(standing, value)) {
        return [key, standing];
      }

      return [key, Array.isArray(value) ? [...value] : value];
    }),
  );

/**
 * fakeStudioUrlSeam builds a recording URL seam over a slice held in memory.
 *
 * `read` and `readOnce` answer the slice as it stands, by reference: the same object on every
 * call until a write changes one of its values. A write that changes nothing is recorded and
 * tells no subscriber. `write` answers nothing, as a host whose router navigates in the turn
 * of the call does. A list the first slice or a patch hands over is copied into the slice, so
 * the seam reads what was written whatever the caller does to its list afterwards, and `written`
 * keeps each patch as it was handed.
 *
 * @param initial - The slice the URL holds before the first write. Copied, so a later write
 *   leaves the caller's object as it was, and a key it states as `undefined` is left out, as a
 *   write leaves it out.
 * @returns The seam, with the patches it was handed under `written` and the last hash under
 *   `hash`.
 *
 * @example
 * ```ts
 * import { fakeStudioToolContext, fakeStudioUrlSeam } from "@mountaya/studio/testing";
 *
 * const url = fakeStudioUrlSeam({ itinerary_id: "itin-1" });
 * const ctx = fakeStudioToolContext({ url });
 *
 * // What a handler does on its way out, and what a suite then reads.
 * ctx.url?.write({ creating: true, itinerary_id: undefined });
 *
 * url.written; // [{ creating: true, itinerary_id: undefined }]
 * url.read(); // { creating: true }
 * ```
 */
export const fakeStudioUrlSeam = (initial: MirroredSearch = {}): FakeStudioUrlSeam => {
  const subscriptions = new Set<{ readonly listener: () => void }>();
  const written: MirroredSearch[] = [];
  let hash: string | undefined;
  let search: MirroredSearch = heldSlice(statedEntries(initial), new Map());

  return {
    hash: () => hash,
    read: () => search,
    readOnce: () => search,
    subscribe: (listener) => {
      // An entry per subscription, so one function subscribed twice is released once per call.
      const subscription = { listener };
      subscriptions.add(subscription);

      return () => {
        subscriptions.delete(subscription);
      };
    },
    write: (patch, options) => {
      written.push(patch);
      hash = options?.hash;

      const held = new Map(statedEntries(search));
      const merged = statedEntries({ ...search, ...patch });
      const changed =
        merged.length !== held.size ||
        merged.some(([key, value]) => !sameValue(held.get(key), value));
      if (!changed) {
        return;
      }

      search = heldSlice(merged, held);
      notifyListeners([...subscriptions].map((subscription) => subscription.listener));
    },
    written,
  };
};
