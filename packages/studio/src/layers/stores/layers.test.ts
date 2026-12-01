import { describe, expect, test } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { DEFAULT_ENABLED_POI_GROUP_IDS, POI_GROUP_IDS } from "../../search/rules/poiGroups.js";
import { POIS_OVERLAY_SLUG } from "../rules/layers.js";
import { layersInitialState } from "./layers.js";

/**
 * The invariant every case here holds the store to: the points-of-interest source is among the
 * active enrichments exactly when a group is enabled.
 */
const sourceFollowsGroups = (state: {
  activeEnrichments: readonly string[];
  activePoiGroups: readonly string[];
}): boolean =>
  state.activeEnrichments.includes(POIS_OVERLAY_SLUG) === state.activePoiGroups.length > 0;

describe("the points-of-interest source and its groups", () => {
  test("a fresh store holds the source with the default groups", () => {
    const state = createUiStore().getState();

    expect(state.activePoiGroups).toEqual([...DEFAULT_ENABLED_POI_GROUP_IDS]);
    expect(sourceFollowsGroups(state)).toBe(true);
    expect(sourceFollowsGroups(layersInitialState)).toBe(true);
  });

  test("turning the source off as an enrichment empties its groups with it", () => {
    const store = createUiStore();

    store.getState().setEnrichment(POIS_OVERLAY_SLUG, false);

    expect(store.getState().activeEnrichments).not.toContain(POIS_OVERLAY_SLUG);
    expect(store.getState().activePoiGroups).toEqual([]);
    expect(sourceFollowsGroups(store.getState())).toBe(true);
  });

  test("a group hidden after the source went off does not bring the source back", () => {
    const store = createUiStore();

    store.getState().setEnrichment(POIS_OVERLAY_SLUG, false);
    store.getState().setPoiGroup("water", false);

    expect(store.getState().activeEnrichments).not.toContain(POIS_OVERLAY_SLUG);
    expect(sourceFollowsGroups(store.getState())).toBe(true);
  });

  test("turning the source on as an enrichment with no group enabled shows the default groups", () => {
    const store = createUiStore();
    store.getState().setAllPoiGroups(false);
    expect(store.getState().activeEnrichments).not.toContain(POIS_OVERLAY_SLUG);

    store.getState().setEnrichment(POIS_OVERLAY_SLUG, true);

    expect(store.getState().activeEnrichments).toContain(POIS_OVERLAY_SLUG);
    expect(store.getState().activePoiGroups).toEqual([...DEFAULT_ENABLED_POI_GROUP_IDS]);
    expect(sourceFollowsGroups(store.getState())).toBe(true);
  });

  test("turning the source on while groups are enabled keeps the groups a reader chose", () => {
    const store = createUiStore();
    store.getState().setPoiGroups(["viewpoints"]);
    const { activeEnrichments, activePoiGroups } = store.getState();

    store.getState().setEnrichment(POIS_OVERLAY_SLUG, true);

    expect(store.getState().activePoiGroups).toBe(activePoiGroups);
    expect(store.getState().activeEnrichments).toBe(activeEnrichments);
  });

  test("every action on the source or a group leaves the invariant standing", () => {
    const store = createUiStore();
    const actions: (() => void)[] = [
      () => store.getState().setEnrichment(POIS_OVERLAY_SLUG, false),
      () => store.getState().setPoiGroup("parking", true),
      () => store.getState().setEnrichment("hillshade", true),
      () => store.getState().setPoiGroup("parking", false),
      () => store.getState().setEnrichment(POIS_OVERLAY_SLUG, true),
      () => store.getState().setAllPoiGroups(false),
      () => store.getState().setEnrichment(POIS_OVERLAY_SLUG, false),
      () => store.getState().setPoiGroups(["water", "nowhere", "water"]),
      () => store.getState().setAllPoiGroups(true),
    ];

    for (const act of actions) {
      act();
      expect(sourceFollowsGroups(store.getState())).toBe(true);
    }

    expect(store.getState().activePoiGroups).toEqual([...POI_GROUP_IDS]);
    expect(store.getState().activeEnrichments).toContain("hillshade");
  });
});

describe("a toggle that changes nothing keeps the list it was handed", () => {
  test("enabling an enabled group, and hiding a hidden one, keep both lists by identity", () => {
    const store = createUiStore();
    const { activeEnrichments, activePoiGroups } = store.getState();
    expect(activePoiGroups).toContain("water");
    expect(activePoiGroups).not.toContain("viewpoints");

    store.getState().setPoiGroup("water", true);
    store.getState().setPoiGroup("viewpoints", false);

    expect(store.getState().activePoiGroups).toBe(activePoiGroups);
    expect(store.getState().activeEnrichments).toBe(activeEnrichments);
  });

  test("enabling an active enrichment, and disabling an inactive one, keep the list by identity", () => {
    const store = createUiStore();
    store.getState().setEnrichment("hillshade", true);
    const { activeEnrichments } = store.getState();

    store.getState().setEnrichment("hillshade", true);
    store.getState().setEnrichment("contours", false);

    expect(store.getState().activeEnrichments).toBe(activeEnrichments);
  });

  test("a toggle that changes the list answers a new one, with the slug appended once", () => {
    const store = createUiStore();
    const { activeEnrichments } = store.getState();

    store.getState().setEnrichment("hillshade", true);

    expect(store.getState().activeEnrichments).not.toBe(activeEnrichments);
    expect(store.getState().activeEnrichments).toEqual([POIS_OVERLAY_SLUG, "hillshade"]);
  });
});

describe("the whole set of groups", () => {
  test("setPoiGroups keeps the ids it knows, each once, in the order first named", () => {
    const store = createUiStore();

    store.getState().setPoiGroups(["viewpoints", "nowhere", "water", "viewpoints", "", "water"]);

    expect(store.getState().activePoiGroups).toEqual(["viewpoints", "water"]);
    expect(sourceFollowsGroups(store.getState())).toBe(true);
  });

  test("setPoiGroups of ids it knows none of empties the groups and takes the source off", () => {
    const store = createUiStore();

    store.getState().setPoiGroups(["nowhere", "elsewhere"]);

    expect(store.getState().activePoiGroups).toEqual([]);
    expect(store.getState().activeEnrichments).not.toContain(POIS_OVERLAY_SLUG);
  });

  test("setAllPoiGroups hides every group with the source, and shows every group again with it", () => {
    const store = createUiStore();
    store.getState().setEnrichment("hillshade", true);

    store.getState().setAllPoiGroups(false);

    expect(store.getState().activePoiGroups).toEqual([]);
    expect(store.getState().activeEnrichments).toEqual(["hillshade"]);

    store.getState().setAllPoiGroups(true);

    expect(store.getState().activePoiGroups).toEqual([...POI_GROUP_IDS]);
    expect(store.getState().activeEnrichments).toEqual(["hillshade", POIS_OVERLAY_SLUG]);
  });

  test("a group shown or hidden while another stays on keeps the enrichment list by identity", () => {
    const store = createUiStore();
    const { activeEnrichments, activePoiGroups } = store.getState();

    store.getState().setPoiGroup("viewpoints", true);
    store.getState().setPoiGroup("water", false);

    // The groups changed and the source did not: a new list there would have a binding take
    // the whole source off the map and put it back.
    expect(store.getState().activePoiGroups).not.toBe(activePoiGroups);
    expect(store.getState().activeEnrichments).toBe(activeEnrichments);
  });

  test("hiding the last group takes the source off, and showing one puts it back last", () => {
    const store = createUiStore();
    store.getState().setEnrichment("hillshade", true);
    store.getState().setPoiGroups(["water"]);

    store.getState().setPoiGroup("water", false);

    expect(store.getState().activeEnrichments).toEqual(["hillshade"]);

    store.getState().setPoiGroup("parking", true);

    expect(store.getState().activePoiGroups).toEqual(["parking"]);
    expect(store.getState().activeEnrichments).toEqual(["hillshade", POIS_OVERLAY_SLUG]);
  });

  test("setEnrichment of another slug leaves the groups as they were, whatever it is asked", () => {
    const store = createUiStore();
    const { activePoiGroups } = store.getState();

    store.getState().setEnrichment("hillshade", true);
    store.getState().setEnrichment("hillshade", false);

    expect(store.getState().activePoiGroups).toBe(activePoiGroups);
    expect(store.getState().activeEnrichments).toEqual([POIS_OVERLAY_SLUG]);
  });
});

describe("a group the vocabulary does not hold", () => {
  test("setPoiGroup shows no group it does not know, as setPoiGroups drops one, and keeps both lists by identity", () => {
    const store = createUiStore();
    const before = store.getState();

    store.getState().setPoiGroup("no-such-group", true);

    expect(store.getState().activePoiGroups).toBe(before.activePoiGroups);
    expect(store.getState().activeEnrichments).toBe(before.activeEnrichments);
  });

  test("setPoiGroup of an unknown id with every group hidden does not bring the source back", () => {
    const store = createUiStore();
    store.getState().setAllPoiGroups(false);

    store.getState().setPoiGroup("no-such-group", true);

    // An id that names no layer would have put the source back on the map with nothing to show.
    expect(store.getState().activePoiGroups).toEqual([]);
    expect(store.getState().activeEnrichments).not.toContain(POIS_OVERLAY_SLUG);
    expect(sourceFollowsGroups(store.getState())).toBe(true);
  });

  test("setPoiGroup hides nothing for an unknown id either, and still toggles a group it knows", () => {
    const store = createUiStore();
    const [known = ""] = POI_GROUP_IDS.filter(
      (id) => !store.getState().activePoiGroups.includes(id),
    );
    const before = store.getState().activePoiGroups;

    store.getState().setPoiGroup("no-such-group", false);
    expect(store.getState().activePoiGroups).toBe(before);

    store.getState().setPoiGroup(known, true);
    expect(store.getState().activePoiGroups).toEqual([...before, known]);
  });
});

describe("the slice's whole-slot setters", () => {
  test("a fresh store shows no overlay, no timestamp and the default terrain in its light tint", () => {
    const state = createUiStore().getState();

    expect(state.activeOverlay).toBeNull();
    expect(state.activeOverlayCategorySlug).toBeNull();
    expect(state.overlayTimestamp).toBeNull();
    expect(state.poiFilterNoticeNonce).toBe(0);
    expect(state.terrain).toBe(layersInitialState.terrain);
    expect(state.terrainVariant).toBe("light");
  });

  test("each setter writes its own slot and leaves the others", () => {
    const store = createUiStore();
    const { activeEnrichments, activePoiGroups } = store.getState();

    store.getState().setActiveOverlay("snow-depth");
    store.getState().setActiveOverlayCategorySlug("weather");
    store.getState().setOverlayTimestamp("2026-01-10T06:00:00Z");
    store.getState().setTerrain("satellite");
    store.getState().setTerrainVariant("dark");

    expect(store.getState()).toMatchObject({
      activeOverlay: "snow-depth",
      activeOverlayCategorySlug: "weather",
      overlayTimestamp: "2026-01-10T06:00:00Z",
      terrain: "satellite",
      terrainVariant: "dark",
    });
    expect(store.getState().activeEnrichments).toBe(activeEnrichments);
    expect(store.getState().activePoiGroups).toBe(activePoiGroups);

    store.getState().setActiveOverlay(null);
    store.getState().setOverlayTimestamp(null);

    expect(store.getState().activeOverlay).toBeNull();
    expect(store.getState().overlayTimestamp).toBeNull();
    // The category a reader browsed stays where it was when its overlay goes off.
    expect(store.getState().activeOverlayCategorySlug).toBe("weather");
  });

  test("bumpPoiFilterNotice counts up by one each time, and writes nothing else", () => {
    const store = createUiStore();
    const { activeEnrichments, activePoiGroups } = store.getState();

    store.getState().bumpPoiFilterNotice();
    expect(store.getState().poiFilterNoticeNonce).toBe(1);

    store.getState().bumpPoiFilterNotice();
    store.getState().bumpPoiFilterNotice();
    expect(store.getState().poiFilterNoticeNonce).toBe(3);
    expect(store.getState().activeEnrichments).toBe(activeEnrichments);
    expect(store.getState().activePoiGroups).toBe(activePoiGroups);
  });
});
