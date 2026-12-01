import { describe, expect, test } from "vite-plus/test";

import type { CollabChangeAction, CollabChangeKind } from "@mountaya/client";

import { collabToolContracts } from "./collab.js";

/**
 * What the collaboration verbs take off the wire. A peer's draft is relayed as its sender wrote
 * it, so the guards below are all that stands between a malformed frame and the store.
 */

const resource = { id: "itin-1", kind: "itineraries" };
const peerDraft = collabToolContracts["studio.collab.peerDraft.set"].input;
const change = collabToolContracts["studio.collab.change.apply"].input;

/** A relayed segment draft, around the `segment` member a case states. */
const segmentFrame = (segment: unknown) => ({
  id: "seg-a",
  kind: "segment",
  resource,
  segment,
  userId: "user-2",
});

/** A relayed zone draft, around the `zone` member a case states. */
const zoneFrame = (zone: unknown) => ({
  id: "zone-a",
  kind: "zone",
  resource,
  userId: "user-2",
  zone,
});

describe("a relayed segment draft", () => {
  test("is taken with a geometry that is an object, null, or absent", () => {
    const line = {
      coordinates: [
        [6, 45],
        [6.1, 45.1],
      ],
      type: "LineString",
    };

    expect(peerDraft.safeParse(segmentFrame({ geojson: line, id: "seg-a" })).success).toBe(true);
    expect(peerDraft.safeParse(segmentFrame({ geojson: null, id: "seg-a" })).success).toBe(true);
    expect(peerDraft.safeParse(segmentFrame({ id: "seg-a" })).success).toBe(true);
  });

  test("is refused with a geometry that is a primitive", () => {
    for (const geojson of ["LINESTRING(6 45, 6.1 45.1)", 7, true]) {
      expect(
        peerDraft.safeParse(segmentFrame({ geojson, id: "seg-a" })).success,
        JSON.stringify(geojson),
      ).toBe(false);
    }
  });

  test("is refused with no id, an empty one, or one that is no text", () => {
    expect(peerDraft.safeParse(segmentFrame({ geojson: null })).success).toBe(false);
    expect(peerDraft.safeParse(segmentFrame({ geojson: null, id: "" })).success).toBe(false);
    expect(peerDraft.safeParse(segmentFrame({ geojson: null, id: 7 })).success).toBe(false);
  });

  test("is refused when the segment is no object at all", () => {
    for (const segment of [null, undefined, "seg-a", 7]) {
      expect(peerDraft.safeParse(segmentFrame(segment)).success, String(segment)).toBe(false);
    }
  });
});

describe("a relayed zone draft", () => {
  test("is taken as a Polygon that holds a list of coordinates", () => {
    const polygon = {
      coordinates: [
        [
          [6, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
      type: "Polygon",
    };

    expect(peerDraft.safeParse(zoneFrame(polygon)).success).toBe(true);
    // The rings are the sender's: an empty list is still a list.
    expect(peerDraft.safeParse(zoneFrame({ coordinates: [], type: "Polygon" })).success).toBe(true);
  });

  test("is refused as another geometry, whatever it holds", () => {
    for (const type of ["Point", "LineString", "MultiPolygon", "polygon", undefined]) {
      expect(peerDraft.safeParse(zoneFrame({ coordinates: [], type })).success, String(type)).toBe(
        false,
      );
    }
  });

  test("is refused with no coordinates, or with coordinates that are no list", () => {
    expect(peerDraft.safeParse(zoneFrame({ type: "Polygon" })).success).toBe(false);
    expect(peerDraft.safeParse(zoneFrame({ coordinates: null, type: "Polygon" })).success).toBe(
      false,
    );
    expect(peerDraft.safeParse(zoneFrame({ coordinates: "[]", type: "Polygon" })).success).toBe(
      false,
    );
    expect(peerDraft.safeParse(zoneFrame(null)).success).toBe(false);
  });

  test("is told from a segment draft by its kind: a zone under `segment` is refused", () => {
    const polygon = { coordinates: [], type: "Polygon" };

    expect(peerDraft.safeParse({ ...zoneFrame(polygon), kind: "segment" }).success).toBe(false);
    expect(peerDraft.safeParse({ ...zoneFrame(polygon), kind: "waypoint" }).success).toBe(false);
  });
});

describe("studio.collab.change.apply", () => {
  const actions = [
    "created",
    "updated",
    "deleted",
  ] as const satisfies readonly CollabChangeAction[];
  const kinds = [
    "itinerary",
    "segment",
    "waypoint",
    "zone",
    "collection",
  ] as const satisfies readonly CollabChangeKind[];

  test("takes every action and every kind the contract names for a change", () => {
    for (const action of actions) {
      for (const kind of kinds) {
        expect(
          change.safeParse({ action, id: "id-1", itineraryId: null, kind }).success,
          `${action} ${kind}`,
        ).toBe(true);
      }
    }
  });

  test("refuses an action or a kind the contract does not name", () => {
    const frame = { action: "updated", id: "id-1", itineraryId: "itin-1", kind: "segment" };

    expect(change.safeParse(frame).success).toBe(true);
    expect(change.safeParse({ ...frame, action: "moved" }).success).toBe(false);
    expect(change.safeParse({ ...frame, action: "Updated" }).success).toBe(false);
    expect(change.safeParse({ ...frame, kind: "group" }).success).toBe(false);
  });

  test("takes an itinerary that is null and refuses one left unstated", () => {
    const { itineraryId: _itineraryId, ...unstated } = {
      action: "deleted",
      id: "zone-1",
      itineraryId: null,
      kind: "zone",
    };

    expect(change.safeParse({ ...unstated, itineraryId: null }).success).toBe(true);
    expect(change.safeParse(unstated).success).toBe(false);
  });
});

describe("the resource a collaboration verb is scoped to", () => {
  test("is an itinerary or a zone by id, on every verb that names one", () => {
    const scoped = collabToolContracts["studio.collab.lock.clear"].input;
    const entity = { id: "seg-a", kind: "segment" };

    expect(scoped.safeParse({ ...entity, resource }).success).toBe(true);
    expect(scoped.safeParse({ ...entity, resource: { id: "zone-1", kind: "zones" } }).success).toBe(
      true,
    );
    expect(
      scoped.safeParse({ ...entity, resource: { id: "c-1", kind: "collections" } }).success,
    ).toBe(false);
    expect(scoped.safeParse(entity).success).toBe(false);
  });
});

test("the collaboration verbs mirror presence, selection, locks, drafts and changes, and no cursor", () => {
  // A peer's pointer is drawn by no surface, so no verb receives it and no store holds it.
  expect(Object.keys(collabToolContracts).filter((name) => /cursor/i.test(name))).toEqual([]);
});
