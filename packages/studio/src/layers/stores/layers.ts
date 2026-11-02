import type { StateCreator } from "zustand/vanilla";

import { DEFAULT_TERRAIN, type TerrainVariant } from "../../search/rules/params.js";
import { DEFAULT_ENABLED_POI_GROUP_IDS, POI_GROUP_IDS } from "../../search/rules/poiGroups.js";
import { POIS_OVERLAY_SLUG } from "../rules/layers.js";

/**
 * toggleSlug answers the slug list with `slug` appended when `enabled`, or removed when not.
 *
 * A toggle that changes nothing answers the list it was handed, the same array: enabling a
 * slug the list holds, and disabling one it does not. A subscriber of the slice compares by
 * identity, and a fresh array for an unchanged list re-runs every one of them, which for the
 * enrichments means the map removes and adds a source again.
 */
const toggleSlug = (slugs: string[], slug: string, enabled: boolean): string[] => {
  if (slugs.includes(slug) === enabled) {
    return slugs;
  }

  return enabled ? [...slugs, slug] : slugs.filter((active) => active !== slug);
};

/**
 * reconcilePoisEnrichment returns the enrichment slug list with the POIs source
 * present iff at least one POI group is enabled. It is the safety guard that
 * keeps the whole-source overlay in lockstep with the grouped per-layer state:
 * turning the last group off removes the source (nothing left to render),
 * turning one back on re-adds it. Every POI action funnels through this so the
 * invariant `"pois" ∈ activeEnrichments ⇔ activePoiGroups.length > 0` always
 * holds. Built on the shared toggleSlug primitive.
 */
const reconcilePoisEnrichment = (enrichments: string[], groups: readonly string[]): string[] => {
  const shouldHavePois = groups.length > 0;

  // toggleSlug answers the same array when the membership does not change. A group toggled
  // while another stays on leaves the source enabled, and a fresh array there would have a
  // binding remove and add the whole source, flashing every layer for a frame before the
  // per-layer visibility hides the off groups again.
  return toggleSlug(enrichments, POIS_OVERLAY_SLUG, shouldHavePois);
};

/**
 * poiGroupsForSource answers the enabled groups once the points-of-interest source is switched
 * as a whole: none with the source off, and with it on the groups already enabled, or the
 * default ones when none is. The list it was handed comes back when it already says so.
 */
const poiGroupsForSource = (groups: string[], enabled: boolean): string[] => {
  if (groups.length > 0 === enabled) {
    return groups;
  }

  return enabled ? [...DEFAULT_ENABLED_POI_GROUP_IDS] : [];
};

/** knownPoiGroups is the group vocabulary as a set, for a membership read. */
const knownPoiGroups: ReadonlySet<string> = new Set<string>(POI_GROUP_IDS);

/**
 * uniquePoiGroups returns the given group ids restricted to the known POI group
 * vocabulary and de-duplicated, preserving first-seen order. The wholesale
 * setter (and, through it, the restore path) runs every group set through this
 * so a stale or duplicated id from a snapshot or an agent call cannot land an
 * unknown group in the store. The membership reconcile keys off the resulting
 * length, so dropping unknown ids keeps the `pois` invariant honest.
 */
const uniquePoiGroups = (groups: readonly string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const group of groups) {
    if (knownPoiGroups.has(group) && !seen.has(group)) {
      seen.add(group);
      result.push(group);
    }
  }

  return result;
};

/**
 * LayersSliceState is the base/overlay layer picture: the active overlay slugs,
 * the explicit overlay category, the enabled POI groups, the shared overlay
 * timestamp, the base terrain + its variant, and the POI-filter notice nonce.
 */
export interface LayersSliceState {
  activeEnrichments: string[];
  activeOverlay: string | null;
  /**
   * activeOverlayCategorySlug is the layers-panel overlay category the user has explicitly
   * selected (or an agent has set), or null when no explicit choice is set, in which case the
   * panel falls back to the category that owns activeOverlay, or the first manifest category.
   * Held apart from the active overlay, the explicit choice keeps a category switch sticky:
   * browsing a different category with an overlay active leaves the panel on that category.
   */
  activeOverlayCategorySlug: string | null;
  /**
   * activePoiGroups are the enabled POI group ids: the grouped per-layer visibility that sits on
   * top of the whole-source `pois` enrichment. The two are kept in lockstep by every POI action:
   * `"pois"` is present in activeEnrichments iff this list is non-empty, so an empty list
   * removes the source (nothing to render) and a non-empty one keeps it. Seeded to
   * {@link DEFAULT_ENABLED_POI_GROUP_IDS}.
   */
  activePoiGroups: string[];
  overlayTimestamp: string | null;
  /**
   * poiFilterNoticeNonce is a monotonic counter the pick-from-POI flow bumps when it arms a POI
   * pick while SOME (but not all) POI groups are visible. It is the signal the UI reads to flash
   * a "some POIs are hidden by your filter" notice, so the user knows a desired feature may not
   * be on the map. A counter (not a boolean) so a repeat bump always re-fires the notice even if
   * the previous one is still showing; consumers subscribe to the value changing.
   */
  poiFilterNoticeNonce: number;
  terrain: string;
  terrainVariant: TerrainVariant;
}

/**
 * LayersSliceActions are the overlay/terrain/POI setters, reached only through
 * the tool bus. The POI actions keep the whole-source `pois` enrichment in
 * lockstep with the grouped per-layer visibility.
 */
export interface LayersSliceActions {
  /**
   * bumpPoiFilterNotice increments poiFilterNoticeNonce by one so the UI
   * re-flashes the "some POIs are hidden by your filter" notice. The
   * pick-from-POI flow calls it when it arms a POI pick while some (but not
   * all) groups are visible; a counter rather than a flag so a repeat call
   * always re-fires the notice.
   */
  bumpPoiFilterNotice: () => void;
  setActiveOverlay: (overlay: string | null) => void;
  setActiveOverlayCategorySlug: (slug: string | null) => void;
  /**
   * setAllPoiGroups enables every POI group (passing true) or hides every group
   * (passing false). The show-all / hide-all switch the overlay menu header
   * drives and the pick-from-POI flow calls to reveal the full POI set. Reuses
   * setPoiGroups with the full id list or an empty one, so the `pois`
   * enrichment reconcile runs the same way.
   */
  setAllPoiGroups: (enabled: boolean) => void;
  /**
   * setEnrichment adds (enabled) or removes (disabled) an enrichment overlay by its slug. A
   * toggle that changes nothing keeps `activeEnrichments` by identity.
   *
   * The points-of-interest slug moves its groups with it, so the source stays present exactly
   * when a group is enabled: off empties `activePoiGroups`, and on with no group enabled
   * enables the default ones. Groups already enabled are kept.
   */
  setEnrichment: (slug: string, enabled: boolean) => void;
  setOverlayTimestamp: (timestamp: string | null) => void;
  /**
   * setPoiGroup adds (enabled) or removes (disabled) a single POI group, then
   * reconciles the `pois` enrichment so the source is present iff any group is
   * enabled. The per-toggle path the overlay menu rows drive.
   *
   * An id the group vocabulary does not hold changes nothing, as `setPoiGroups` drops one: it
   * names no layer, so shown it would put the source on the map with nothing to draw.
   */
  setPoiGroup: (group: string, enabled: boolean) => void;
  /**
   * setPoiGroups replaces the enabled POI group set wholesale with the given
   * ids (restricted to the known vocabulary, de-duplicated), then reconciles
   * the `pois` enrichment. It is the wholesale setter the snapshot restore
   * uses to return the pre-session POI visibility, and the base setPoiGroup /
   * setAllPoiGroups build on.
   */
  setPoiGroups: (groups: string[]) => void;
  setTerrain: (terrain: string) => void;
  setTerrainVariant: (variant: TerrainVariant) => void;
}

/**
 * layersInitialState seeds the default terrain, the light variant, no active
 * overlay, and the default-on critical POI groups (with the `pois` source kept
 * in lockstep).
 */
export const layersInitialState: LayersSliceState = {
  // Seeded with the POIs source so the default-on critical groups render on the first paint
  // of a map that draws overlays (permittedEnrichmentOverlays draws none for a viewer
  // without `map-overlays`). It stays in lockstep with activePoiGroups below (non-empty),
  // so the `"pois" ∈ activeEnrichments ⇔ activePoiGroups.length > 0` invariant holds from
  // initial state.
  activeEnrichments: [POIS_OVERLAY_SLUG],
  activeOverlay: null,
  activeOverlayCategorySlug: null,
  activePoiGroups: [...DEFAULT_ENABLED_POI_GROUP_IDS],
  overlayTimestamp: null,
  poiFilterNoticeNonce: 0,
  terrain: DEFAULT_TERRAIN,
  terrainVariant: "light",
};

/**
 * createLayersSlice builds the overlay/terrain/POI setters. The POI actions
 * funnel through reconcilePoisEnrichment so the whole-source `pois` enrichment
 * stays present iff any group is enabled, preserving referential identity on a
 * no-op membership change.
 */
export const createLayersSlice: StateCreator<
  LayersSliceState & LayersSliceActions,
  [],
  [],
  LayersSliceActions
> = (set, get) => ({
  bumpPoiFilterNotice: () =>
    set((state) => ({ poiFilterNoticeNonce: state.poiFilterNoticeNonce + 1 })),

  setActiveOverlay: (activeOverlay) => set({ activeOverlay }),
  setActiveOverlayCategorySlug: (activeOverlayCategorySlug) => set({ activeOverlayCategorySlug }),

  setAllPoiGroups: (enabled) => {
    // Delegate to the wholesale setter so the `pois` enrichment reconcile and
    // the unique/known-id filtering run one way: enable every known group, or
    // clear the set (which removes the source).
    get().setPoiGroups(enabled ? [...POI_GROUP_IDS] : []);
  },

  setEnrichment: (slug, enabled) =>
    set((state) => {
      if (slug !== POIS_OVERLAY_SLUG) {
        return { activeEnrichments: toggleSlug(state.activeEnrichments, slug, enabled) };
      }

      // The points-of-interest source is an enrichment like any other to a caller, and it
      // never moves without its groups: off empties them, and on with none enabled shows the
      // groups a fresh studio shows. Groups a reader already chose are kept.
      const groups = poiGroupsForSource(state.activePoiGroups, enabled);

      return {
        activeEnrichments: reconcilePoisEnrichment(state.activeEnrichments, groups),
        activePoiGroups: groups,
      };
    }),

  setOverlayTimestamp: (overlayTimestamp) => set({ overlayTimestamp }),

  setPoiGroup: (group, enabled) =>
    set((state) => {
      if (!knownPoiGroups.has(group)) {
        return {};
      }

      const groups = toggleSlug(state.activePoiGroups, group, enabled);

      return {
        activeEnrichments: reconcilePoisEnrichment(state.activeEnrichments, groups),
        activePoiGroups: groups,
      };
    }),

  setPoiGroups: (groups) =>
    set((state) => {
      const next = uniquePoiGroups(groups);

      return {
        activeEnrichments: reconcilePoisEnrichment(state.activeEnrichments, next),
        activePoiGroups: next,
      };
    }),

  setTerrain: (terrain) => set({ terrain }),
  setTerrainVariant: (terrainVariant) => set({ terrainVariant }),
});
