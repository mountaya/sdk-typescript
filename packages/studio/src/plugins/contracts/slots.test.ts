import { describe, expect, it } from "vite-plus/test";

import { StudioPluginEngine } from "../engines/studioPlugin.js";
import type { StudioPluginSlot, StudioPluginTarget } from "./slots.js";
import { studioPluginSlotSchema } from "./slots.js";

/**
 * The slot vocabulary's parity gates, which are the ones a slot added to the vocabulary has to
 * fail.
 *
 * Two of the three places a slot has to appear already fail at compile time when one is missing:
 * `StudioPluginSlotTargets` is an indexed access, so a target it has no key for makes
 * `StudioPluginTarget` unresolvable, and the registry's index is a mapped type, so a slot missing
 * from its literal fails at the declaration. Neither of those is a test.
 *
 * What is NOT gated anywhere else is the pair of runtime facts below: that the enum and the
 * index agree about which names exist, and that this repository's own answer to "what does this
 * slot hand over" is total. The render SITES are the third place, and they are a gate in
 * `@mountaya/studio-react`, where they live: this package renders nothing and cannot see them.
 */

/**
 * Every slot, with a target it accepts: the type-level half of the gate.
 *
 * A mapped type over the union rather than a hand-written list, so a slot added to the enum makes
 * this literal fail to compile with the name it is missing, and a slot REMOVED makes the extra
 * key an excess-property error. The `sort()` comparison below is then the runtime half: what the
 * schema's own `options` say, against what a total map of the union produced.
 */
const targets: { [TSlot in StudioPluginSlot]: StudioPluginTarget<TSlot> } = {
  "itinerary.menu": { itineraryId: "itin-1", organizationId: null },
  "map.contextMenu": {
    itineraryId: "itin-1",
    menu: { lngLat: [6.87, 45.9], overlayFeatures: [], point: [10, 20], pois: [] },
  },
  "map.controls": { itineraryId: "itin-1" },
  "profile.header": { itineraryId: "itin-1" },
  "profile.plot": { itineraryId: "itin-1" },
  "segment.menu": { itineraryId: "itin-1", segmentId: "seg-1" },
  "waypoint.menu": { itineraryId: "itin-1", waypointId: "way-1" },
  "zone.menu": { zoneId: "zone-1" },
};

describe("the slot vocabulary", () => {
  it("is exactly what a target is declared for", () => {
    // The freshness half, in the shape the defect-code gate next door uses. A name added to the
    // enum with no target would be a slot a contribution can declare and no `run` can be typed
    // against; a target for a name the enum lost would sit here meaning nothing.
    expect([...studioPluginSlotSchema.options].sort()).toEqual(Object.keys(targets).sort());
  });

  it("resolves every name to a slot the registry indexes", () => {
    // `at` is total or it is a snapshot getter that answers `undefined` for a slot a surface
    // asked about, which is not a type error at the call site, because the index is keyed by
    // the same union the caller narrowed from.
    const registry = new StudioPluginEngine();

    for (const slot of studioPluginSlotSchema.options) {
      expect(registry.at(slot), slot).toEqual([]);
    }
  });

  it("refuses a name that is not one of them", () => {
    // The reason this is a Zod enum rather than a union alias: a manifest can arrive off a wire,
    // and a slot that resolves to nothing has to be refused at that boundary rather than
    // silently rendering nowhere.
    expect(studioPluginSlotSchema.safeParse("panel.footer").success).toBe(false);
  });
});
