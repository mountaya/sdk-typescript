import { useMemo } from "react";

import type { StudioToolContext, StudioToolName } from "@mountaya/studio";

import { useStudioDispatchSlice } from "../providers/studio.js";

/** ListingBus is a bus that lists the tools it holds, as the studio's own `ToolBus` does. */
interface ListingBus {
  readonly registered: () => readonly { readonly name: string }[];
}

/** listsTools reads whether a bus the provider was handed lists the tools it holds. */
const listsTools = (bus: object): bus is ListingBus =>
  "registered" in bus && typeof bus.registered === "function";

/**
 * useStudioVerbHeld reports whether the studio's bus holds a verb: whether the host's handlers
 * register it.
 *
 * A host takes a verb out of its studio by stating it as `undefined` in `behavior.handlers`, and
 * a verb the bus does not hold answers `unknown-tool` to every caller, a surface and the co-pilot
 * alike. So a menu item that would dispatch it is left out
 * rather than drawn as an item that refuses: each menu asks this before drawing one.
 *
 * The handlers are registered when the host builds its bus, so the answer is read once per bus.
 * Outside a studio, where there is no bus to ask, the verb reads as held: the surface's own
 * refusal of a missing studio is the one that speaks there. So does a bus that keeps no registry
 * to read: the provider takes any bus that dispatches, and one that answers `dispatch` alone
 * states nothing about what it holds.
 *
 * @param name - The verb asked about.
 * @returns Whether the bus holds a handler for it.
 */
export const useStudioVerbHeld = (name: StudioToolName): boolean => {
  const { bus } = useStudioDispatchSlice<StudioToolContext>();
  const held = useMemo(
    () =>
      bus === null || !listsTools(bus) ? null : new Set(bus.registered().map((tool) => tool.name)),
    [bus],
  );

  return held === null || held.has(name);
};
