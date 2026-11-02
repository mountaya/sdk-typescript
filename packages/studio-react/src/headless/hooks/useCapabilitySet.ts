import { useMemo } from "react";

import type { ToolCapability } from "@mountaya/studio";

/**
 * The key of each one-shot iterator a studio is handed as its capabilities, by the iterator.
 *
 * An iterator yields its members once, and a host that memoizes one
 * (`useMemo(() => grants.values(), [grants])`) hands the same drained object on every later
 * render. Its key is kept from the one read that found its members. Keyed weakly, and outside a
 * component, so a render React discards and runs again reads the same answer.
 */
const drainedCapabilityKeys = new WeakMap<Iterable<ToolCapability>, string>();

/**
 * capabilityKeyOf answers a host's capabilities as one string, sorted, which is what
 * {@link useCapabilitySet} compares from one render to the next.
 *
 * A collection (an array, a set) is read on every call, so one a host mutates in place is
 * followed. An iterator, which answers itself when asked for one, is read once.
 */
const capabilityKeyOf = (capabilities: Iterable<ToolCapability> | undefined): string => {
  if (capabilities === undefined) {
    return "";
  }

  const drained = drainedCapabilityKeys.get(capabilities);
  if (drained !== undefined) {
    return drained;
  }

  const key = [...capabilities].sort().join(" ");
  // Typed as an object alone, since an iterator and an iterable share no declared member.
  const asked: object = capabilities[Symbol.iterator]();
  if (asked === capabilities) {
    drainedCapabilityKeys.set(capabilities, key);
  }

  return key;
};

/**
 * useCapabilitySet answers what a studio grants as one set, the same object for as long as its
 * members stand.
 *
 * A studio's capabilities are derived from a membership role and derived again on every render
 * of whatever owns them, and the set is what the bus gates a verb on and what every action hook
 * gates its affordance on. So it is a new set only when a member comes or goes, never because
 * the caller handed a fresh iterable. The host and the headless provider both read it here, so
 * the two read an array, a set and an iterator alike.
 *
 * An array or a set is read at every render, so one a host mutates in place is followed from the
 * next render. An iterator (what `grants.values()` hands over) yields its members once: it is
 * read once, and its members are held for as long as the host hands the same object.
 *
 * @param capabilities - What the studio grants, or `undefined` for a studio that states none.
 * @returns The grants as a set, empty for a studio that states none.
 */
export const useCapabilitySet = (
  capabilities: Iterable<ToolCapability> | undefined,
): ReadonlySet<ToolCapability> => {
  const key = capabilityKeyOf(capabilities);

  return useMemo(() => new Set<ToolCapability>(key === "" ? [] : key.split(" ")), [key]);
};
