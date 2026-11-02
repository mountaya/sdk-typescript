import { useEffect, useRef } from "react";

import {
  displaySeedDispatches,
  type EmbedDisplaySeed,
  type StudioToolInputs,
  type ToolBusDispatch,
  type UiStoreApi,
} from "@mountaya/studio";

import type { StudioMapContext } from "./useStudioMapEditSeams.js";

/** AppliedSeed is the seed the hook applied last, with the store it applied it to. */
interface AppliedSeed {
  readonly seed: EmbedDisplaySeed;
  readonly store: UiStoreApi;
}

/**
 * useEmbedDisplaySeed applies the embed config's base terrain (slug and tint), active overlay and
 * active enrichments onto the map through the bus, the single mutation surface, never through a
 * direct store write, so the read-only seed goes through the same embed-capable display tools a
 * control would.
 *
 * What it dispatches is `displaySeedDispatches` on `@mountaya/studio`: only the values that differ
 * from the seed applied last, held in a ref. The effect re-runs whenever the bus, the context or a
 * config value changes, but a re-run with an UNCHANGED config dispatches nothing: the share
 * surface never reconfigures its terrain, overlay or enrichments, so applying the config again on
 * a bare re-run would stomp the viewer's own StudioLayersPanel choice back to it (the base map
 * reverting, the overlay clearing). A genuine parent reconfigure (the public embed's host) changes
 * a value, so it still applies. It seeds everything once on mount (the ref starts null), and
 * StrictMode's doubled effect finds the first run's seed applied and dispatches nothing more.
 *
 * The seed applied last is the seed of one store, the one `ctx.ui` names: it is where the
 * display tools write. A store the host replaces under the mounted hook holds none of it, so it
 * is seeded whole, as a mount is. Another context over the same store is seeded nothing again.
 */
export const useEmbedDisplaySeed = (
  bus: ToolBusDispatch<StudioMapContext, StudioToolInputs>,
  ctx: StudioMapContext,
  config: EmbedDisplaySeed,
): void => {
  const appliedRef = useRef<AppliedSeed | null>(null);

  useEffect(() => {
    const next: EmbedDisplaySeed = {
      enrichments: config.enrichments,
      overlay: config.overlay,
      terrain: config.terrain,
      terrainVariant: config.terrainVariant,
    };
    const last = appliedRef.current;
    const applied = last !== null && last.store === ctx.ui ? last.seed : null;
    const dispatches = displaySeedDispatches(applied, next);
    appliedRef.current = { seed: next, store: ctx.ui };

    for (const call of dispatches) {
      void bus.dispatch(ctx, call.name, call.input);
    }
  }, [bus, ctx, config.enrichments, config.overlay, config.terrain, config.terrainVariant]);
};
