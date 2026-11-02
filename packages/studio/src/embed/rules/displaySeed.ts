import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import type { EmbedConfig } from "../../search/rules/params.js";

/**
 * EmbedDisplaySeed is the part of an embed config the display seed applies to the map: the base
 * terrain's slug and its light or dark variant, the active overlay's slug (null for none), and the
 * active enrichments' slugs.
 *
 * A structural subset of {@link EmbedConfig}, so a caller hands over the whole config and only
 * these members are read.
 */
export type EmbedDisplaySeed = Pick<
  EmbedConfig,
  "enrichments" | "overlay" | "terrain" | "terrainVariant"
>;

/** DisplaySeedTool is an embed-capable display tool a display seed dispatches. */
type DisplaySeedTool =
  | "studio.overlay.enrichment.set"
  | "studio.overlay.set"
  | "studio.terrain.set";

/**
 * DisplaySeedDispatch is one tool call a display seed makes: the name of an embed-capable display
 * tool (the base terrain, the active overlay, or one enrichment's switch), and the input that tool
 * takes.
 *
 * A union with one member per tool, so each name is paired with its own input and a caller
 * dispatches a call as it comes, `bus.dispatch(ctx, call.name, call.input)`, over a bus that knows
 * the studio's tools.
 */
export type DisplaySeedDispatch = {
  readonly [Name in DisplaySeedTool]: {
    /** The input the tool is dispatched with. */
    readonly input: StudioToolInputs[Name];
    /** The display tool. */
    readonly name: Name;
  };
}[DisplaySeedTool];

/**
 * displaySeedDispatches answers the tool calls that bring the map from the display seed applied
 * last (`previous`, null before the first) to `next`, in the order they are made: the terrain, the
 * overlay, then each enrichment switched on and each switched off.
 *
 * The seed goes through the bus, the one mutation surface, as the same embed-capable display tools
 * a control would call, never as a direct store write.
 *
 * Each call is made only for a value that differs from the one applied last, so a seed applied
 * again unchanged makes none. That is what keeps a viewer's own choice standing: a share view
 * never reconfigures its display, so seeding its config again on a re-render would stomp the
 * reader's base map and overlay back to the configured ones. A real reconfigure (an embed's host
 * posting new content) changes a value, and that value is applied again. The first seed applies
 * the terrain and the overlay whatever they are.
 *
 * Enrichments are independent switches, so it answers the difference: each slug `next` names and
 * `previous` does not is switched on, and each slug `previous` names and `next` does not is
 * switched off. On the first seed every configured enrichment is switched on.
 *
 * @example
 * ```ts
 * let applied: EmbedDisplaySeed | null = null;
 *
 * const seed = (config: EmbedDisplaySeed): void => {
 *   for (const call of displaySeedDispatches(applied, config)) {
 *     void bus.dispatch(ctx, call.name, call.input);
 *   }
 *
 *   applied = config;
 * };
 * ```
 */
export const displaySeedDispatches = (
  previous: EmbedDisplaySeed | null,
  next: EmbedDisplaySeed,
): DisplaySeedDispatch[] => {
  const dispatches: DisplaySeedDispatch[] = [];

  if (
    previous === null ||
    previous.terrain !== next.terrain ||
    previous.terrainVariant !== next.terrainVariant
  ) {
    dispatches.push({
      input: { terrain: next.terrain, variant: next.terrainVariant },
      name: "studio.terrain.set",
    });
  }

  if (previous === null || previous.overlay !== next.overlay) {
    dispatches.push({ input: { overlay: next.overlay }, name: "studio.overlay.set" });
  }

  const previousEnrichments = previous?.enrichments ?? [];

  for (const slug of next.enrichments) {
    if (!previousEnrichments.includes(slug)) {
      dispatches.push({
        input: { enabled: true, overlay: slug },
        name: "studio.overlay.enrichment.set",
      });
    }
  }

  for (const slug of previousEnrichments) {
    if (!next.enrichments.includes(slug)) {
      dispatches.push({
        input: { enabled: false, overlay: slug },
        name: "studio.overlay.enrichment.set",
      });
    }
  }

  return dispatches;
};
