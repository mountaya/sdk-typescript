import * as z from "zod";

import { resolveOrgEmbedDefaults } from "../../embed/rules/defaults.js";
import { layersControlOffered } from "../../embed/rules/embedAllowlist.js";
import {
  allowlistMode,
  allowlistUnrestricted,
  type EmbedSafetyRules,
} from "../../embed/rules/safetyRules.js";
import {
  DEFAULT_TERRAIN,
  type EmbedConfig,
  terrainVariantSchema,
} from "../../search/rules/params.js";

/**
 * studioConfigSchema is the resolved control-visibility configuration a studio surface reads:
 * which base terrain it opens on, which controls it offers, and which terrains and overlays it
 * is allowed to switch between.
 *
 * It is the post-resolution shape, not the inputs to it. Who decides each field is the host's
 * business (an organization's stored defaults, what a viewer's agreement covers, a URL, or a
 * literal written by hand), and the studio reads the same shape whichever answered. That is what
 * lets one control stack and one panel router serve the in-app editor, the read-only share view
 * and a licensee's own surface without any of them knowing where the other's flags came from.
 *
 * Zod-first so the resolution output is validated at the boundary and StudioConfig stays
 * derived rather than hand-written beside it.
 */
export const studioConfigSchema = z.object({
  /** The base terrain the studio opens on, by slug. */
  terrain: z.string(),
  /** Which variant of the base terrain draws, light or dark. */
  terrainVariant: terrainVariantSchema,
  /** Whether the directions control shows. */
  withDirectionsControl: z.boolean(),
  /** Whether the download control shows. */
  withDownloadControl: z.boolean(),
  /**
   * Whether the layers control shows: the button that opens the panel switching terrains and
   * overlays. Its own gate, never the time slider's: an embed answers it from the overlays its
   * cap leaves and the terrains it names (`layersControlOffered`).
   */
  withLayersControl: z.boolean(),
  /** Whether the navigation control shows. */
  withNavigationControl: z.boolean(),
  /** The overlays the studio may switch to, by slug; empty offers every one. */
  withOverlays: z.array(z.string()),
  /**
   * Whether the overlay time slider shows, letting a viewer move the overlays backwards or
   * forwards in time. It neither offers nor hides the layers control.
   */
  withOverlaysControl: z.boolean(),
  /** Whether the units and language control shows. */
  withPreferencesControl: z.boolean(),
  /** Whether the Street View control shows. */
  withStreetviewControl: z.boolean(),
  /** The terrains the studio may switch between, by slug; empty offers every one. */
  withTerrains: z.array(z.string()),
});

/**
 * StudioConfig is the resolved control-visibility configuration, derived from
 * studioConfigSchema.
 */
export type StudioConfig = z.infer<typeof studioConfigSchema>;

/**
 * defaultStudioConfig offers everything the studio has, restricted to nothing.
 *
 * Every field is required on the schema and deliberately so: a control that is absent because
 * somebody forgot a key is indistinguishable from one that is absent on purpose. That makes a
 * NAMED starting point the honest way to give a host a studio without asking them to answer
 * every question first: they spread this and narrow what they mean to narrow.
 *
 * The two allowlists are empty because empty means UNRESTRICTED here, the same convention the
 * embed's own fields use: a host that means "these three terrains" names three.
 *
 * `withStreetviewControl` is on and is not the gate that matters: Street View additionally
 * needs a Maps key, and a studio with no key does not offer the control however this reads. A
 * host that would rather not offer it at all turns this off and never thinks about the key.
 */
export const defaultStudioConfig: StudioConfig = studioConfigSchema.parse({
  terrain: DEFAULT_TERRAIN,
  terrainVariant: "light",
  withDirectionsControl: true,
  withDownloadControl: true,
  withLayersControl: true,
  withNavigationControl: true,
  withOverlays: [],
  withOverlaysControl: true,
  withPreferencesControl: true,
  withStreetviewControl: true,
  withTerrains: [],
});

/**
 * embedBaseline is the configuration an embed resolves to with no stored default at all: what a
 * member of an embed's config falls back to when it cannot be read. Resolved once, from the one
 * statement of that baseline (`resolveOrgEmbedDefaults`), so this module restates none of it.
 */
const embedBaseline: EmbedConfig = resolveOrgEmbedDefaults(undefined);

/**
 * memberOr reads one member through its schema, and answers `fallback` for a value the schema
 * does not hold.
 */
const memberOr = <T>(schema: z.ZodType<T>, value: unknown, fallback: T): T => {
  const parsed = schema.safeParse(value);

  return parsed.success ? parsed.data : fallback;
};

/**
 * listOr reads one list member through its schema, and answers a copy of `fallback` for a value
 * the schema does not hold. A StudioConfig's lists are mutable and the baseline is shared by every
 * call, so the answer is a list of its own either way: the schema copies the one it reads.
 */
const listOr = (
  schema: z.ZodType<string[]>,
  value: unknown,
  fallback: readonly string[],
): string[] => {
  const parsed = schema.safeParse(value);

  return parsed.success ? parsed.data : [...fallback];
};

/**
 * embedConfigToStudioConfig narrows a resolved EmbedConfig down to the StudioConfig the
 * controls and panels read.
 *
 * An embed resolves its whole configuration (content selection, preferences, profile
 * sections, control visibility) from a publishable key and a URL, and the control-visibility
 * components consume only the last of those. Projecting rather than passing the wider object
 * is what keeps them unable to read a field that exists on one surface and not another: the
 * in-app studio never builds an EmbedConfig at all.
 *
 * Every field maps one-to-one but the layers control, which an embed config does not state: it
 * is answered from the display lists read inside `cap` ({@link layersControlOffered}), so the
 * button shows where the picker has an overlay the tile API draws or the terrain list names the
 * terrains to switch between. `withOverlays` is what the embed offers, a display list; what the
 * tile API draws for it is capped by the organization's `safety_rules.with_overlays`, which is
 * `cap`. `withOverlaysControl` is the overlay time slider, projected as it came.
 *
 * It never throws. A config a host assembled may hold a member this build cannot read (a tint
 * the contract gained since, a flag of another type), and each member is read by itself: one
 * that cannot be read falls back to what an embed with no stored default resolves to
 * (`resolveOrgEmbedDefaults` over nothing), and every other member is projected as it came.
 * Download, directions and street view are off in that baseline, so an unreadable flag never
 * reads as a control switched on. Its lists (`withOverlays`, `withTerrains`) are the answer's
 * own, read or fallen back to: a caller that writes to one changes no later answer.
 */
export const embedConfigToStudioConfig = (
  embedConfig: EmbedConfig,
  cap?: readonly string[] | undefined,
): StudioConfig => {
  const { shape } = studioConfigSchema;
  const withOverlays = listOr(
    shape.withOverlays,
    embedConfig.withOverlays,
    embedBaseline.withOverlays,
  );
  const withTerrains = listOr(
    shape.withTerrains,
    embedConfig.withTerrains,
    embedBaseline.withTerrains,
  );

  return {
    terrain: memberOr(shape.terrain, embedConfig.terrain, embedBaseline.terrain),
    terrainVariant: memberOr(
      shape.terrainVariant,
      embedConfig.terrainVariant,
      embedBaseline.terrainVariant,
    ),
    withDirectionsControl: memberOr(
      shape.withDirectionsControl,
      embedConfig.withDirectionsControl,
      embedBaseline.withDirectionsControl,
    ),
    withDownloadControl: memberOr(
      shape.withDownloadControl,
      embedConfig.withDownloadControl,
      embedBaseline.withDownloadControl,
    ),
    withLayersControl: layersControlOffered({ withOverlays, withTerrains }, cap),
    withNavigationControl: memberOr(
      shape.withNavigationControl,
      embedConfig.withNavigationControl,
      embedBaseline.withNavigationControl,
    ),
    withOverlays,
    withOverlaysControl: memberOr(
      shape.withOverlaysControl,
      embedConfig.withOverlaysControl,
      embedBaseline.withOverlaysControl,
    ),
    withPreferencesControl: memberOr(
      shape.withPreferencesControl,
      embedConfig.withPreferencesControl,
      embedBaseline.withPreferencesControl,
    ),
    withStreetviewControl: memberOr(
      shape.withStreetviewControl,
      embedConfig.withStreetviewControl,
      embedBaseline.withStreetviewControl,
    ),
    withTerrains,
  };
};

/**
 * clampStudioConfigToSafetyRules holds a control-visibility configuration to what an
 * organization's safety rules let its credential draw, so a studio under a publishable key or a
 * share token offers no control whose tiles the Tile API then refuses.
 *
 * - The time slider (`withOverlaysControl`) goes where `with_overlays_control` is false: the Tile
 *   API refuses every tile asked for more than 15 minutes from now, and the catalog does not say
 *   so, which is why the rule is read here rather than off the layers.
 * - Under an overlay cap naming specific slugs, an unrestricted display list becomes those slugs
 *   and a restricted one its intersection with them, as an embed's display list is held.
 * - The layers control goes where the cap leaves the picker nothing and no terrain list raises
 *   it ({@link layersControlOffered}).
 *
 * It only ever turns a control off or narrows a list, never the reverse, and an absent rule
 * restricts nothing. Returns the same reference when nothing changes, since a surface memoizes on
 * the configuration.
 *
 * @param config The configuration the host resolved.
 * @param safetyRules The organization's `settings.safety_rules`, or undefined when it states none.
 */
export const clampStudioConfigToSafetyRules = (
  config: StudioConfig,
  safetyRules: EmbedSafetyRules | undefined,
): StudioConfig => {
  if (safetyRules === undefined) {
    return config;
  }

  let next = config;
  if (next.withOverlaysControl && safetyRules.with_overlays_control === false) {
    next = { ...next, withOverlaysControl: false };
  }

  const cap = safetyRules.with_overlays;
  if (cap === undefined) {
    return next;
  }

  if (allowlistMode(cap, "cap") === "specific") {
    const unrestricted = allowlistUnrestricted(next.withOverlays);
    const offered = unrestricted
      ? [...cap]
      : next.withOverlays.filter((slug) => cap.includes(slug));
    if (offered.length > 0 && (unrestricted || offered.length !== next.withOverlays.length)) {
      next = { ...next, withOverlays: offered };
    }
  }

  if (next.withLayersControl && !layersControlOffered(next, cap)) {
    next = { ...next, withLayersControl: false };
  }

  return next;
};
