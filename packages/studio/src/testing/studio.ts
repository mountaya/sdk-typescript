/**
 * The fixtures the studio handlers' own suites are built over.
 *
 * Every dispatch takes a {@link StudioToolContext}, and three of its seams have no honest
 * default: a viewer is a session, a cache is a host's query layer, and a bus is the thing under
 * test. This module supplies one double for each, so a suite arranges a context in a line
 * rather than hand-rolling a partial literal that drifts from the seam it stands for.
 *
 * Published from `@mountaya/studio/testing`, which is what the entry is for: a consumer writing a
 * test against a surface that takes a `StudioViewer` builds one in a line rather than out of the
 * interface by hand.
 *
 * Nothing here names a test runner. A fixture inside a published tarball may not import
 * `vitest`: the manifest cannot declare it, and the failure would be `publint` and `attw`
 * reporting an unresolvable specifier rather than a red suite.
 */

import type { ResourceRef } from "@mountaya/client";

import type { StudioToolOutputs } from "../bus/contracts/studioTools.js";
import type { ToolBus } from "../bus/rules/bus.js";
import { STUDIO_HANDLER_RECOGNIZERS } from "../bus/rules/handlerErrors.js";
import { createStudioHandlers } from "../bus/rules/handlerRegistry.js";
import { registerStudioTools } from "../bus/rules/studioRegistry.js";
import type { ViewerPreferences } from "../bus/rules/types.js";
import type { StudioCache, StudioCacheRef, StudioCacheValues } from "../data/rules/cache.js";
import type { StudioToolContext } from "../viewer/rules/context.js";
import type { StudioEntitlement, StudioViewer } from "../viewer/rules/viewer.js";
import { createCheckedToolBus } from "./checkedBus.js";

/**
 * The recording {@link StudioCache} every handler suite runs against.
 *
 * One fake rather than one per suite, and that is the point rather than a convenience: a
 * handler names a RESOURCE, so what a test asserts is which resources a dispatch made stale.
 * Every suite spelling its own recorder is one more chance for a recorder to record something
 * slightly different from what the seam actually promises.
 *
 * `seed` is how a suite arranges the read side. It stores by the resource's JSON, which is the
 * same equality `get` looks up under, so a seeded itinerary answers a `get` for the same
 * `{ kind, id }` and nothing else, exactly as a real cache keyed on the same resource does.
 *
 * It implements the published {@link StudioCache} in full, `evict` included where the seam leaves
 * it optional, so a member added to that interface fails to compile here before a suite can run
 * against a double that lacks it.
 */
export interface FakeStudioCache extends StudioCache {
  /**
   * Removes the entry seeded or written under the resource, and records the resource in
   * {@link evicted}. Stated as required here, where the seam leaves it optional, so a suite calls
   * it with no guard.
   */
  evict: (key: ResourceRef) => void;
  /** Every resource `evict` was named with, in order. */
  readonly evicted: ResourceRef[];
  /**
   * Every resource `invalidate` was named with, flattened across calls, in order.
   *
   * A recorded LIST rather than a spy, because the assertion a suite wants to write is "this
   * dispatch made exactly these resources stale": one `toEqual` naming them, where a spy makes
   * it one `toHaveBeenCalledWith` per call plus a count nobody remembers to assert.
   */
  readonly invalidated: ResourceRef[];
  /** Every `(resource, value)` pair `set` was called with, in order. */
  readonly written: { key: ResourceRef; value: unknown }[];
  /** Put a value where `get` will find it. */
  seed: (key: ResourceRef, value: unknown) => void;
}

/** The identity two resources are the same under: the same fields with the same values. */
const identity = (key: ResourceRef): string =>
  JSON.stringify(Object.entries(key).sort(([a], [b]) => a.localeCompare(b)));

/**
 * fakeStudioCache builds an empty recording {@link FakeStudioCache}.
 *
 * @returns A cache that answers `get` from what a suite seeded or a handler wrote, and records
 *   every `set`, `invalidate` and `evict` in order.
 * @example
 * ```ts
 * import { fakeStudioCache } from "@mountaya/studio/testing";
 *
 * const cache = fakeStudioCache();
 * cache.seed({ kind: "itinerary", id: "itinerary-1" }, { id: "itinerary-1" });
 * // Hand `cache` to the tool context, dispatch, then read what the dispatch made stale.
 * console.log(cache.invalidated);
 * ```
 */
export const fakeStudioCache = (): FakeStudioCache => {
  const values = new Map<string, unknown>();
  const evicted: ResourceRef[] = [];
  const invalidated: ResourceRef[] = [];
  const written: { key: ResourceRef; value: unknown }[] = [];

  return {
    evict: (key) => {
      values.delete(identity(key));
      evicted.push(key);
    },
    evicted,
    // The one boundary of the fake: the map holds what `set` and `seed` wrote under the key,
    // which the seam types by the key's kind.
    get: <Kind extends keyof StudioCacheValues>(
      key: StudioCacheRef<Kind>,
    ): StudioCacheValues[Kind] | undefined =>
      values.get(identity(key)) as StudioCacheValues[Kind] | undefined,
    invalidate: async (...keys: readonly ResourceRef[]): Promise<void> => {
      invalidated.push(...keys);
    },
    invalidated,
    seed: (key, value) => {
      values.set(identity(key), value);
    },
    set: <Kind extends keyof StudioCacheValues>(
      key: StudioCacheRef<Kind>,
      value: StudioCacheValues[Kind],
    ): void => {
      values.set(identity(key), value);
      written.push({ key, value });
    },
    written,
  };
};

/**
 * FakeViewer is a {@link StudioViewer} a suite can move.
 *
 * The seam a handler reads is read-only, so a host's own account model never reaches the
 * handlers, and a suite arranging "this person holds the co-pilot" has nowhere to write it on the
 * seam. These setters are that write side, and they are on the FAKE rather than on the seam so
 * the production interface keeps its shape.
 *
 * The vocabulary is the viewer's own rather than any host's: an entitlement, a user id and a
 * limit. A suite that wants a capped viewer says `setItineraryLimit(3)`, because a limit is what a
 * surface reads, whatever a host derives it from.
 */
export interface FakeViewer extends StudioViewer {
  /** Replaces the held set, so `setEntitlements()` with nothing revokes everything. */
  setEntitlements: (...held: readonly StudioEntitlement[]) => void;
  /** Sets what `getItineraryLimit` answers in every scope; null states no limit. */
  setItineraryLimit: (limit: number | null) => void;
  /** Sets what `getUserId` answers; null is a viewer who is not signed in. */
  setUserId: (userId: string | null) => void;
}

/**
 * fakeViewer builds the viewer an unhydrated session presents: no user, no entitlement, no
 * limit and no preferences.
 *
 * That is the same answer {@link createStaticViewer} gives, and starting there is deliberate: the
 * branch a handler takes for an anonymous embed is the branch it should take before a
 * session resolves, and a fixture that started signed-in would never exercise it.
 *
 * Preferences MERGE rather than replace, matching the seam's contract: a partial write carries
 * only the fields it names, and the first one turns `getPreferences` from null into a record.
 */
export const fakeViewer = (): FakeViewer => {
  const entitlements = new Set<StudioEntitlement>();
  const listeners = new Set<() => void>();
  let itineraryLimit: number | null = null;
  let preferences: ViewerPreferences | null = null;
  let userId: string | null = null;

  const announce = (): void => {
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    getItineraryLimit: () => itineraryLimit,
    getPreferences: () => preferences,
    getUserId: () => userId,
    hasEntitlement: (entitlement) => entitlements.has(entitlement),
    setEntitlements: (...held) => {
      entitlements.clear();
      for (const entitlement of held) {
        entitlements.add(entitlement);
      }

      announce();
    },
    setItineraryLimit: (limit) => {
      itineraryLimit = limit;
      announce();
    },
    setPreferences: (partial) => {
      preferences = { ...preferences, ...partial };
      announce();
    },
    setUserId: (next) => {
      userId = next;
      announce();
    },
    subscribe: (onChange) => {
      listeners.add(onChange);

      return () => listeners.delete(onChange);
    },
  };
};

/**
 * FakeStudioBus is the bus a suite dispatches through, LOOSE in its tool set by default.
 *
 * The default is `Record<string, unknown>` rather than {@link StudioToolInputs}, and that is
 * the fixture's whole difference from a production bus. A great many of these suites assert
 * what the bus does with input the contract REFUSES (a level outside the enum, a required id
 * omitted, an export format that does not exist), and every one of those is a compile error
 * against a typed dispatch. Typing it here would not strengthen the suite; it would delete the
 * cases that prove the Zod boundary runs.
 *
 * The typed dispatch is checked where it is the subject: the contract coverage and manifest
 * suites read the tool set as data, and a host binds `ToolDispatchRegistry` to it so its own
 * call sites are name- and input-checked.
 *
 * What it ANSWERS is typed all the same. `TOutputs` defaults to {@link StudioToolOutputs}, so a
 * dispatch of a studio verb by its literal name answers that verb's own data whatever input the
 * suite sent, and a name the studio does not publish answers `data` as `unknown`.
 */
export type FakeStudioBus<
  TInputs extends object = Record<string, unknown>,
  TOutputs extends object = StudioToolOutputs,
> = ToolBus<StudioToolContext, TInputs, TOutputs>;

/**
 * studioToolBus builds a bus already loaded with every default handler.
 *
 * Registration is folded in rather than left to the caller because the pair is the fixture: a
 * suite that built a bus and forgot to load it would get `unknown-tool` for every dispatch,
 * which reads as a handler bug rather than as a missing line.
 *
 * It carries {@link STUDIO_HANDLER_RECOGNIZERS} and no playbook, which is what a consumer who
 * mounts the studio and supplies neither gets. A host's own recognizers and descriptions are
 * its own, so a suite here that depended on them would be asserting somebody else's
 * configuration.
 *
 * **It holds every answer to its tool's `output` schema**, which the bus a studio runs does not.
 * An `ok` answer whose data is outside the schema its tool states REJECTS the dispatch, with an
 * error naming the tool and the schema's issues, and so does every dispatch that one was chained
 * under through `ctx.bus`. A rejection, where every other outcome resolves, because it fails the
 * test that dispatched whether or not that test reads the result. A tool that states no `output`
 * is not checked, and a tool of your own registered on this bus is held to the `output` it
 * states.
 */
export const studioToolBus = (): FakeStudioBus => {
  const bus = emptyStudioToolBus();
  registerStudioTools(bus, createStudioHandlers());

  return bus;
};

/**
 * emptyStudioToolBus is the same bus with NOTHING registered, for a suite that wants the
 * smallest tool surface its subject needs.
 *
 * Registering only the verbs a suite needs is not a shortcut: it is what makes a dispatch for
 * any other answer `unknown-tool`, which is how those suites assert that a verb's own
 * registration is what carries it rather than a neighbour's.
 *
 * It holds every answer to its tool's `output` schema, as {@link studioToolBus} does and for
 * the reason given there.
 */
export const emptyStudioToolBus = (): FakeStudioBus =>
  createCheckedToolBus<StudioToolContext, Record<string, unknown>, StudioToolOutputs>({
    recognizers: STUDIO_HANDLER_RECOGNIZERS,
  });
