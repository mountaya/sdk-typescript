import { afterEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import {
  directionsCatalog,
  makeCtx,
  makeItinerary,
  makeSegment,
} from "../../../test/itineraryTestHelpers.js";
import { type Clock, manualClock } from "../../seams/rules/clock.js";
import { sequentialStudioIds } from "../../seams/rules/ids.js";
import { activityForId, defaultSpeedForActivity } from "../../segments/rules/engine.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { localStudioPersistence, memoryStudioPersistence } from "./persistence.js";

/**
 * What the local seam promises, and what it refuses.
 *
 * Two halves. The first is the degradation, which is
 * `seams/rules/persistenceDrawer.ts`'s and is modelled the way `storage.test.ts` models
 * `localStudioStorage`'s: three environments this studio really ships into, none of them
 * reachable in a normal test run. `localStorage` is ABSENT in a worker and in Node; it EXISTS and
 * throws on ACCESS in a private-mode Safari window and under a blocked-cookies policy (the one a
 * `typeof` guard cannot catch, because the guard is itself the throwing expression); and `setItem`
 * throws on WRITE when the origin's quota is full, long after everything else worked.
 *
 * The second is the behaviour a demo depends on: the verbs a reader dispatches while drawing all
 * WORK, the totals stay consistent with the rows, and the verbs a local session cannot mean refuse
 * out loud rather than reporting a success that changed nothing.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A seeded session with predictable ids, so an assertion can name the record it created. */
const session = (area?: unknown) => {
  if (area !== undefined) vi.stubGlobal("localStorage", area);

  return localStudioPersistence({
    ids: sequentialStudioIds("seg"),
    namespace: "test",
    seed: [makeItinerary()],
  });
};

/** A real-enough store, since jsdom is not configured for this package. */
const fakeArea = () => {
  const held = new Map<string, string>();

  return {
    getItem: vi.fn((key: string) => held.get(key) ?? null),
    removeItem: vi.fn((key: string) => void held.delete(key)),
    setItem: vi.fn((key: string, value: string) => void held.set(key, value)),
  };
};

const line = {
  coordinates: [
    [6.0, 45.9, 1000],
    [6.01, 45.91, 1120],
    [6.02, 45.92, 1080],
  ],
  type: "LineString" as const,
};

test("creates a segment, and nothing about it reaches a client", async () => {
  const persistence = session(fakeArea());

  const created = await persistence.createSegment("itin-1", {
    geojson: line,
    mode: "linestring",
    name: "Col de la Forclaz",
  });

  expect(created.name).toBe("Col de la Forclaz");
  expect(created.itinerary_id).toBe("itin-1");
  // Minted by the seam, not by a backend, and the prefix is what says so in a bug report.
  expect(created.id).toMatch(/^local-/);
  // Position 2, because the fixture opens on two segments and a create appends.
  expect(created.position).toBe(2);

  const record = await persistence.fetchItineraryRecord("itin-1");

  expect(record.segments.map((segment) => segment.id)).toEqual(["seg-a", "seg-b", created.id]);
  expect(record.count.segments).toBe(3);
});

test("measures what the geometry can answer and leaves the rest null", async () => {
  const persistence = session(fakeArea());

  const created = await persistence.createSegment("itin-1", {
    geojson: line,
    mode: "linestring",
    name: "Measured",
  });

  // Distance is a great-circle sum over the line, so it is a real number a rail can render.
  expect(created.distance).toBeGreaterThan(1000);
  expect(created.distance).toBeLessThan(3000);
  // The elevation four come off the z the coordinates carry: 1000 -> 1120 -> 1080.
  expect(created.ascent).toBeCloseTo(120);
  expect(created.descent).toBeCloseTo(40);
  expect(created.altitude_min).toBe(1000);
  expect(created.altitude_max).toBe(1120);
  // And the terrain reads stay absent, because a DEM sample is not something a client can invent.
  expect(created.gradient_max).toBeNull();
  expect(created.speed_info).toBeNull();
});

test("measures a recorded track longer than a call's argument list without throwing", async () => {
  // A day's GPX at one fix a second is tens of thousands of points, and a spread of that many
  // arguments overflows the call stack with a RangeError, so the elevation readings are folded
  // rather than spread. The track climbs to its middle and back down.
  const length = 300_000;
  const coordinates = Array.from({ length }, (_, index) => [
    6 + index * 1e-6,
    45.9,
    1000 + Math.min(index, length - 1 - index) / 1000,
  ]);
  const persistence = session(fakeArea());

  const created = await persistence.createSegment("itin-1", {
    geojson: { coordinates, type: "LineString" },
    mode: "linestring",
    name: "Long recording",
  });

  expect(created.altitude_min).toBe(1000);
  const peak = Math.floor((length - 1) / 2) / 1000;
  expect(created.altitude_max).toBeCloseTo(1000 + peak, 6);
  expect(created.ascent).toBeCloseTo(peak, 3);
});

test("leaves the elevation readings null for a line drawn without a z", async () => {
  const persistence = session(fakeArea());

  const created = await persistence.createSegment("itin-1", {
    geojson: {
      coordinates: [
        [6, 45.9],
        [6.01, 45.91],
      ],
      type: "LineString",
    },
    mode: "linestring",
    name: "Freehand",
  });

  expect(created.distance).toBeGreaterThan(0);
  expect(created.ascent).toBeNull();
  expect(created.altitude_max).toBeNull();
});

test("rolls the itinerary's own totals up from its segments", async () => {
  const persistence = session(fakeArea());

  const before = await persistence.fetchItineraryRecord("itin-1");
  await persistence.createSegment("itin-1", {
    geojson: line,
    mode: "linestring",
    name: "Added",
  });
  const after = await persistence.fetchItineraryRecord("itin-1");

  // The header has to agree with the rows: a seam that appended a segment and left the
  // itinerary's distance alone would leave the rail contradicting itself.
  expect(after.distance).toBeGreaterThan(before.distance ?? 0);
  expect(after.count.segments).toBe(before.count.segments + 1);
});

test("updates and deletes a segment, and renumbers the chain behind a delete", async () => {
  const persistence = session(fakeArea());

  const renamed = await persistence.updateSegment("itin-1", "seg-a", { name: "Renamed" });

  expect(renamed.name).toBe("Renamed");
  expect(renamed.revision).toBe(2);

  await persistence.deleteSegment("itin-1", "seg-a");
  const record = await persistence.fetchItineraryRecord("itin-1");

  expect(record.segments.map((segment) => segment.id)).toEqual(["seg-b"]);
  expect(record.segments[0]?.position).toBe(0);
});

test("inserts a segment ahead of the one a create names, and renumbers the chain", async () => {
  // A create that names `before_segment_id` lands inside the chain, as the API places it: the
  // segments behind it move down one place, and the new one takes the place it was drawn for.
  const persistence = session(fakeArea());
  const inserted = await persistence.createSegment("itin-1", {
    before_segment_id: "seg-b",
    geojson: line,
    mode: "linestring",
    name: "Between",
  });

  const record = await persistence.fetchItineraryRecord("itin-1");
  expect(record.segments.map((segment) => segment.id)).toEqual(["seg-a", inserted.id, "seg-b"]);
  expect(record.segments.map((segment) => segment.position)).toEqual([0, 1, 2]);
  expect(inserted.position).toBe(1);
  expect(record.count.segments).toBe(3);
});

test("inserts at the head of the chain ahead of its first segment", async () => {
  const persistence = session(fakeArea());
  const inserted = await persistence.createSegment("itin-1", {
    before_segment_id: "seg-a",
    geojson: line,
    mode: "linestring",
    name: "Approach",
  });

  expect(
    (await persistence.fetchItineraryRecord("itin-1")).segments.map((segment) => segment.id),
  ).toEqual([inserted.id, "seg-a", "seg-b"]);
});

test("refuses a create ahead of a segment the itinerary does not hold, and writes nothing", async () => {
  const persistence = session(fakeArea());

  await expect(
    persistence.createSegment("itin-1", {
      before_segment_id: "seg-gone",
      geojson: line,
      mode: "linestring",
      name: "Nowhere",
    }),
  ).rejects.toMatchObject({ name: "MountayaElementsNotFoundError" });
  expect(
    (await persistence.fetchItineraryRecord("itin-1")).segments.map((segment) => segment.id),
  ).toEqual(["seg-a", "seg-b"]);
});

test("refuses to delete an interior segment, as the API does, and keeps the chain whole", async () => {
  // The chain shrinks from its ends only. A seam that deleted from the middle would leave a gap
  // the API it stands in for never allows, and a surface would learn the rule from a demo wrongly.
  const persistence = session(fakeArea());
  const appended = await persistence.createSegment("itin-1", {
    geojson: line,
    mode: "linestring",
    name: "Third",
  });

  await expect(persistence.deleteSegment("itin-1", "seg-b")).rejects.toMatchObject({
    name: "SegmentDeleteNotEdgeError",
  });

  const record = await persistence.fetchItineraryRecord("itin-1");
  expect(record.segments.map((segment) => segment.id)).toEqual(["seg-a", "seg-b", appended.id]);

  // Either end still goes.
  await persistence.deleteSegment("itin-1", appended.id);
  await persistence.deleteSegment("itin-1", "seg-a");
  expect(
    (await persistence.fetchItineraryRecord("itin-1")).segments.map((segment) => segment.id),
  ).toEqual(["seg-b"]);
});

test("raises the itinerary's revision on every update, as the API does, even one that changes nothing", async () => {
  // A reader holding an older copy compares revisions, and so does the write-through's read-back:
  // an update that left the revision where it was reads as no change at all.
  const persistence = session(fakeArea());
  const before = (await persistence.fetchItineraryRecord("itin-1")).revision;

  const renamed = await persistence.updateItinerary("itin-1", { name: "Trail des Aravis" });
  const unchanged = await persistence.updateItinerary("itin-1", {});

  expect(renamed.revision).toBe(before + 1);
  expect(unchanged.revision).toBe(before + 2);
  expect((await persistence.fetchItineraryRecord("itin-1")).revision).toBe(before + 2);
});

test("creates, updates and deletes a waypoint", async () => {
  const persistence = session(fakeArea());

  const created = await persistence.createWaypoint("itin-1", {
    geojson: { coordinates: [6, 45.9], type: "Point" },
    mode: "point",
    name: "Aid station",
    position: 2,
  });

  expect(created.name).toBe("Aid station");

  const updated = await persistence.updateWaypoint("itin-1", created.id, { name: "Feed zone" });

  expect(updated.name).toBe("Feed zone");
  expect(updated.revision).toBe(2);

  await persistence.deleteWaypoint("itin-1", created.id);
  const record = await persistence.fetchItineraryRecord("itin-1");

  expect(record.waypoints.map((waypoint) => waypoint.id)).toEqual(["wp-a", "wp-b"]);
  expect(record.count.waypoints).toBe(2);
});

test("renames the itinerary", async () => {
  const persistence = session(fakeArea());

  const updated = await persistence.updateItinerary("itin-1", { name: "Trail des Aravis" });

  expect(updated.name).toBe("Trail des Aravis");
  expect((await persistence.fetchItineraryRecord("itin-1")).name).toBe("Trail des Aravis");
});

test("refuses the verbs a local session cannot mean, out loud", async () => {
  const persistence = session(fakeArea());

  // A silent no-op is the one outcome a reader cannot tell from a bug: the whole point of these
  // is that the refusal reaches the surface as a failure with the verb named in it.
  for (const call of [
    () => persistence.publishItinerary("itin-1"),
    () => persistence.mintItineraryShareLink("itin-1"),
    () => persistence.duplicateItinerary("itin-1", { name: "Copy", segment_ids: ["seg-a"] }),
    () => persistence.mergeSegment("itin-1", "seg-a"),
    () => persistence.splitSegment("itin-1", "seg-a", { fraction: 0.5 }),
    () => persistence.convertSegment("itin-1", "seg-a", { mode: "directions" }),
    () =>
      persistence.createSegmentGroup("itin-1", {
        color: "#111",
        name: "Climbs",
        segment_ids: ["seg-a"],
      }),
  ]) {
    await expect(call()).rejects.toMatchObject({ name: "StudioPersistenceRefusedError" });
  }

  await expect(persistence.publishItinerary("itin-1")).rejects.toThrow(/local studio session/);
});

test("answers a not-found for an itinerary the session was never given", async () => {
  const persistence = session(fakeArea());

  await expect(persistence.fetchItineraryRecord("itin-999")).rejects.toMatchObject({
    name: "MountayaElementsNotFoundError",
  });
});

test("namespaces the document it writes, so a host's own area cannot collide", async () => {
  const area = fakeArea();
  const persistence = session(area);

  await persistence.updateItinerary("itin-1", { name: "Named" });

  expect(area.setItem.mock.calls.every(([key]) => key === "mtya:persistence:test")).toBe(true);
});

test("two namespaces under one origin do not see each other's edits", async () => {
  vi.stubGlobal("localStorage", fakeArea());
  const seed = [makeItinerary()];
  const first = localStudioPersistence({ namespace: "tenant-a", seed });
  const second = localStudioPersistence({ namespace: "tenant-b", seed });

  await first.updateItinerary("itin-1", { name: "Ridgewell's copy" });

  // Which is what a page showing three tenants' studios needs: one reader's edits are not
  // another's, under the same origin and the same fixture.
  expect((await second.fetchItineraryRecord("itin-1")).name).toBe("Test itinerary");
});

test("survives a reload, because the document is what it reads on every call", async () => {
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  const seed = [makeItinerary()];

  await localStudioPersistence({ namespace: "keep", seed }).updateItinerary("itin-1", {
    name: "Still here",
  });

  // A second object over the same area is the reload: nothing is cached in the closure, so the
  // reader picks up where they left off.
  const reloaded = localStudioPersistence({ namespace: "keep", seed });

  expect((await reloaded.fetchItineraryRecord("itin-1")).name).toBe("Still here");
});

test("revives the dates it wrote, so a formatter downstream still has a Date", async () => {
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  const seed = [makeItinerary()];

  await localStudioPersistence({ namespace: "dates", seed }).updateItinerary("itin-1", {
    name: "Dated",
  });
  const record = await localStudioPersistence({ namespace: "dates", seed }).fetchItineraryRecord(
    "itin-1",
  );

  // `JSON.stringify` writes an instant as a string, so without the reviver this is a string TYPED
  // as a Date: no type error anywhere, and a `TypeError` in the first formatter that ran.
  expect(record.created_at).toBeInstanceOf(Date);
  expect(record.segments[0]?.created_at).toBeInstanceOf(Date);
});

test("keeps its writes for its own lifetime where there is no localStorage at all", async () => {
  // A worker, a Node render, a React Native runtime. `globalThis.localStorage` is undefined, so
  // every drawer method takes the `?.` branch and the session answers from what it wrote.
  const persistence = session(undefined);

  const created = await persistence.createSegment("itin-1", {
    geojson: line,
    mode: "linestring",
    name: "Still edits",
  });
  await persistence.updateItinerary("itin-1", { name: "Still named" });

  expect(created.name).toBe("Still edits");
  // Degrading means it forgets on reload, not on the next call: a write that answered as done
  // and that no read answers is the one outcome a reader cannot tell from a bug.
  const record = await persistence.fetchItineraryRecord("itin-1");
  expect(record.name).toBe("Still named");
  expect(record.segments.map((segment) => segment.id)).toEqual(["seg-a", "seg-b", created.id]);
  expect(
    (await session(undefined).fetchItineraryRecord("itin-1")).segments.map((segment) => segment.id),
  ).toEqual(["seg-a", "seg-b"]);
});

test("survives a localStorage whose ACCESS throws, which no typeof guard can catch", async () => {
  // Private-mode Safari and a blocked-cookies enterprise policy both do this: the property is
  // declared, and reading it throws. A `typeof localStorage === "undefined"` check is itself the
  // throwing expression, which is why the drawer wraps the property read in a try, not the call.
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  });

  try {
    const persistence = localStudioPersistence({ namespace: "denied", seed: [makeItinerary()] });

    const created = await persistence.createSegment("itin-1", {
      geojson: line,
      mode: "linestring",
      name: "Denied",
    });

    expect(created.name).toBe("Denied");
    expect(
      (await persistence.fetchItineraryRecord("itin-1")).segments.map((segment) => segment.id),
    ).toEqual(["seg-a", "seg-b", created.id]);
  } finally {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("survives a write that throws on a full quota, and reads back what it wrote", async () => {
  // The late failure: everything works until the origin fills up, and then one `setItem` throws
  // from inside a segment commit. The storage still holds the document of the write before it,
  // so the session answers from what it wrote and not from what the storage kept.
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);

  const persistence = localStudioPersistence({ namespace: "full", seed: [makeItinerary()] });
  await persistence.updateItinerary("itin-1", { name: "Kept" });

  area.setItem.mockImplementation(() => {
    throw new DOMException("QuotaExceededError", "QuotaExceededError");
  });

  const created = await persistence.createSegment("itin-1", {
    geojson: line,
    mode: "linestring",
    name: "Over quota",
  });
  const record = await persistence.fetchItineraryRecord("itin-1");

  expect(created.name).toBe("Over quota");
  expect(record.name).toBe("Kept");
  expect(record.segments.map((segment) => segment.id)).toEqual(["seg-a", "seg-b", created.id]);
});

test("returns to the storage once a write is kept again", async () => {
  // A quota that filled and was freed: the write after it lands, and from then on the document
  // is the storage's again, which is what lets a second mount of the namespace agree.
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  const seed = [makeItinerary()];
  const persistence = localStudioPersistence({ namespace: "freed", seed });
  const keep = area.setItem.getMockImplementation();

  area.setItem.mockImplementation(() => {
    throw new DOMException("QuotaExceededError", "QuotaExceededError");
  });
  await persistence.updateItinerary("itin-1", { name: "Unkept" });
  if (keep) area.setItem.mockImplementation(keep);
  await persistence.updateItinerary("itin-1", { description: "Kept again" });

  await expect(
    localStudioPersistence({ namespace: "freed", seed }).fetchItineraryRecord("itin-1"),
  ).resolves.toMatchObject({ description: "Kept again", name: "Unkept" });
});

test("the in-memory seam edits within its own lifetime and nothing beyond it", async () => {
  // The stated absence a kiosk, a shared terminal or a server render wires deliberately. Two
  // instances share nothing, which is what makes "gone when the object is" true rather than hoped.
  const seed = [makeItinerary()];
  const first = memoryStudioPersistence({ seed });
  await first.updateItinerary("itin-1", { name: "Only here" });

  expect((await first.fetchItineraryRecord("itin-1")).name).toBe("Only here");
  expect((await memoryStudioPersistence({ seed }).fetchItineraryRecord("itin-1")).name).toBe(
    "Test itinerary",
  );
});

test("the memory seam touches no storage at all, even where one exists", async () => {
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);

  await memoryStudioPersistence({ seed: [makeItinerary()] }).updateItinerary("itin-1", {
    name: "Nowhere",
  });

  expect(area.setItem).not.toHaveBeenCalled();
  expect(area.getItem).not.toHaveBeenCalled();
});

/** A session in memory under a clock the test moves, with predictable ids. */
const timedSession = (
  clock: Clock,
  seed: ReadonlyArray<ItineraryWithDetails> = [makeItinerary()],
) => memoryStudioPersistence({ clock, ids: sequentialStudioIds("id"), seed });

test("moves the itinerary's updated_at on every write, a segment's and a waypoint's included", async () => {
  // The contract reads `updated_at` as the itinerary's last change, counting changes to its
  // segments and waypoints. The seed opens at 2024-01-01, and each write below lands a day later
  // than the one before it.
  const clock = manualClock(Date.parse("2026-03-01T00:00:00Z"));
  const persistence = timedSession(clock);
  const day = 86_400_000;
  const writes: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
    ["updateItinerary", () => persistence.updateItinerary("itin-1", { name: "Renamed" })],
    [
      "createSegment",
      () => persistence.createSegment("itin-1", { geojson: line, mode: "linestring", name: "New" }),
    ],
    ["updateSegment", () => persistence.updateSegment("itin-1", "seg-b", { color: "#ff6600" })],
    ["deleteSegment", () => persistence.deleteSegment("itin-1", "seg-a")],
    [
      "createWaypoint",
      () =>
        persistence.createWaypoint("itin-1", {
          geojson: { coordinates: [6, 45.9], type: "Point" },
          mode: "point",
          position: 2,
        }),
    ],
    ["updateWaypoint", () => persistence.updateWaypoint("itin-1", "wp-a", { name: "Moved" })],
    ["deleteWaypoint", () => persistence.deleteWaypoint("itin-1", "wp-b")],
  ];

  expect((await persistence.fetchItineraryRecord("itin-1")).updated_at).toEqual(
    new Date("2024-01-01T00:00:00Z"),
  );

  for (const [verb, write] of writes) {
    clock.advance(day);
    await write();

    expect((await persistence.fetchItineraryRecord("itin-1")).updated_at, verb).toEqual(
      new Date(clock.now()),
    );
  }
});

test("refuses to delete a segment the chain does not hold, as updateSegment does", async () => {
  const persistence = session(fakeArea());

  await expect(persistence.deleteSegment("itin-1", "seg-nowhere")).rejects.toMatchObject({
    message: "local studio session holds no segment seg-nowhere",
    name: "MountayaElementsNotFoundError",
  });
  await expect(persistence.updateSegment("itin-1", "seg-nowhere", {})).rejects.toMatchObject({
    message: "local studio session holds no segment seg-nowhere",
    name: "MountayaElementsNotFoundError",
  });
  expect(
    (await persistence.fetchItineraryRecord("itin-1")).segments.map((segment) => segment.id),
  ).toEqual(["seg-a", "seg-b"]);
});

test("refuses to delete a waypoint the itinerary does not hold, as updateWaypoint does", async () => {
  const persistence = session(fakeArea());

  await expect(persistence.deleteWaypoint("itin-1", "wp-nowhere")).rejects.toMatchObject({
    message: "local studio session holds no waypoint wp-nowhere",
    name: "MountayaElementsNotFoundError",
  });
  expect((await persistence.fetchItineraryRecord("itin-1")).revision).toBe(1);
});

test("refuses a write under a clock that reads no instant, where it would stamp one", async () => {
  // A clock built on a start it could not parse reads NaN. A record stamped with it would carry
  // an Invalid Date, which throws where a formatter reads it and is stored as null, so the write
  // is refused here, naming the seam, with nothing written.
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  const clock: Clock = { after: () => () => undefined, now: () => Number.NaN };
  const persistence = localStudioPersistence({
    clock,
    namespace: "timeless",
    seed: [makeItinerary()],
  });

  for (const write of [
    () => persistence.createSegment("itin-1", { geojson: line, mode: "linestring", name: "New" }),
    () =>
      persistence.createWaypoint("itin-1", {
        geojson: { coordinates: [6, 45.9], type: "Point" },
        mode: "point",
        position: 2,
      }),
    () => persistence.updateItinerary("itin-1", { name: "Renamed" }),
    () => persistence.deleteSegment("itin-1", "seg-a"),
  ]) {
    const refusal = await write().then(
      () => null,
      (error: unknown) => error,
    );

    expect(refusal).toBeInstanceOf(MountayaElementsError);
    expect(refusal).toMatchObject({
      message:
        "local studio session: the clock seam reads no instant (NaN), so the write has no time " +
        "to carry. Hand the session a clock whose now() answers epoch milliseconds.",
    });
  }

  expect(area.setItem).not.toHaveBeenCalled();
  const record = await persistence.fetchItineraryRecord("itin-1");
  expect(record.name).toBe("Test itinerary");
  expect(record.segments.map((segment) => segment.id)).toEqual(["seg-a", "seg-b"]);
});

test("clears an itinerary's description on an explicit null, and on one that trims to nothing", async () => {
  const seed = [{ ...makeItinerary(), description: "Three days around the massif." }];
  const persistence = memoryStudioPersistence({ seed });

  expect((await persistence.updateItinerary("itin-1", {})).description).toBe(
    "Three days around the massif.",
  );
  expect(
    (await persistence.updateItinerary("itin-1", { description: null })).description,
  ).toBeNull();

  await persistence.updateItinerary("itin-1", { description: "Back" });
  expect(
    (await persistence.updateItinerary("itin-1", { description: "   " })).description,
  ).toBeNull();
});

test("clears a waypoint's amenities on an explicit null, and keeps them when the member is absent", async () => {
  const itinerary = makeItinerary();
  const seed = [
    {
      ...itinerary,
      waypoints: itinerary.waypoints.map((waypoint) =>
        waypoint.id === "wp-a" ? { ...waypoint, amenities: ["water" as const] } : waypoint,
      ),
    },
  ];
  const persistence = memoryStudioPersistence({ seed });

  expect(
    (await persistence.updateWaypoint("itin-1", "wp-a", { name: "Spring" })).amenities,
  ).toEqual(["water"]);
  expect(
    (await persistence.updateWaypoint("itin-1", "wp-a", { amenities: null })).amenities,
  ).toEqual([]);
});

/** A seed whose first segment carries the metrics a server measured over a line with no z. */
const measuredSeed = (): ItineraryWithDetails[] => {
  const itinerary = makeItinerary();

  return [
    {
      ...itinerary,
      segments: [
        {
          ...makeSegment("seg-a"),
          altitude_max: 1500,
          altitude_min: 1380,
          ascent: 120,
          descent: 15,
          distance: 4321,
          duration: 3600,
          speed: 4,
        },
        makeSegment("seg-b"),
      ],
    },
  ];
};

test("leaves a segment's metrics as they were on a write that carries no geometry", async () => {
  // The seeded line has no z, so a measure of it here answers no elevation and a great-circle
  // length. A rename, a recolor or a new start is no reason to measure: the numbers a server
  // computed stay, and the itinerary's totals with them.
  const persistence = memoryStudioPersistence({ seed: measuredSeed() });
  const before = await persistence.fetchItineraryRecord("itin-1");

  const renamed = await persistence.updateSegment("itin-1", "seg-a", { name: "Renamed" });
  await persistence.updateSegment("itin-1", "seg-a", { color: "#ff6600" });
  const after = await persistence.fetchItineraryRecord("itin-1");

  expect(renamed).toMatchObject({
    altitude_max: 1500,
    altitude_min: 1380,
    ascent: 120,
    descent: 15,
    distance: 4321,
    name: "Renamed",
  });
  expect(after.segments[0]).toMatchObject({ ascent: 120, color: "#ff6600", distance: 4321 });
  expect(after.ascent).toBe(120);
  expect(after.distance).toBe(4321);
  expect({ ascent: before.ascent, distance: before.distance }).toEqual({
    ascent: 120,
    distance: 4321,
  });
});

test("measures a segment again when an update carries a geometry", async () => {
  const persistence = memoryStudioPersistence({ seed: measuredSeed() });

  const reshaped = await persistence.updateSegment("itin-1", "seg-a", { geojson: line });

  expect(reshaped.ascent).toBeCloseTo(120);
  expect(reshaped.descent).toBeCloseTo(40);
  expect(reshaped.altitude_max).toBe(1120);
  expect(reshaped.distance).toBeGreaterThan(1000);
});

test("rescales a segment's duration when its own speed changes, and leaves it otherwise", async () => {
  // Duration is the one number a speed changes, in inverse proportion over a fixed line. The
  // activity's default speed is a catalog read, and this session is given none, so a change to
  // or from it (a null speed) leaves the duration as it is held.
  const persistence = memoryStudioPersistence({ seed: measuredSeed() });

  expect((await persistence.updateSegment("itin-1", "seg-a", { speed: 8 })).duration).toBe(1800);
  expect((await persistence.updateSegment("itin-1", "seg-a", { name: "Same pace" })).duration).toBe(
    1800,
  );
  expect((await persistence.updateSegment("itin-1", "seg-a", { speed: null })).duration).toBe(1800);
  expect((await persistence.updateSegment("itin-1", "seg-a", { speed: 6 })).duration).toBe(1800);
});

test("rescales a segment's duration across a change to or from the activity's default, where the session reads one", async () => {
  // A null speed is the activity's default. With that default to read, a change to it or from
  // it is a change between two known speeds, and the stored duration follows as the API's does.
  const defaultSpeed = vi.fn(() => 5);
  const persistence = memoryStudioPersistence({ defaultSpeed, seed: measuredSeed() });

  // From the segment's own 4 km/h to the default 5: 3600 s over the same line is 2880 s.
  expect((await persistence.updateSegment("itin-1", "seg-a", { speed: null })).duration).toBe(2880);
  // From the default 5 to its own 10.
  expect((await persistence.updateSegment("itin-1", "seg-a", { speed: 10 })).duration).toBe(1440);
  // To the default it already resolved to: nothing moves.
  expect((await persistence.updateSegment("itin-1", "seg-a", { speed: 10 })).duration).toBe(1440);

  expect(defaultSpeed).toHaveBeenCalledWith("activity-1");
  const stored = await persistence.fetchItineraryRecord("itin-1");
  expect(stored.segments[0]).toMatchObject({ duration: 1440, speed: 10 });
});

test("a speed set on a segment that holds a distance and no duration stores the distance over the speed", async () => {
  // What a segment drawn in a local session holds: a distance measured from its line, and no
  // duration. The editor's patch shows distance over speed, and the stored record holds the
  // same figure, so the read-back does not blank it.
  const persistence = memoryStudioPersistence({
    defaultSpeed: () => 5,
    seed: [
      {
        ...makeItinerary(),
        segments: [{ ...makeSegment("seg-a"), distance: 6000, duration: null, speed: null }],
      },
    ],
  });

  // 6000 m at 6 km/h is an hour.
  expect((await persistence.updateSegment("itin-1", "seg-a", { speed: 6 })).duration).toBe(3600);
  expect((await persistence.fetchItineraryRecord("itin-1")).segments[0]?.duration).toBe(3600);
});

test("reads the activity's default for a speed write alone", async () => {
  const defaultSpeed = vi.fn(() => 5);
  const persistence = memoryStudioPersistence({ defaultSpeed, seed: measuredSeed() });

  await persistence.updateSegment("itin-1", "seg-a", { name: "Renamed" });
  await persistence.updateSegment("itin-1", "seg-a", { color: "#ff6600" });

  expect(defaultSpeed).not.toHaveBeenCalled();
});

test.each([
  ["answers no default", () => null],
  ["answers zero", () => 0],
  ["answers no number", () => Number.NaN],
  [
    "throws",
    () => {
      throw new Error("the catalog is not loaded");
    },
  ],
])(
  "leaves the duration a segment holds where the default-speed read %s",
  async (_title, defaultSpeed) => {
    // A figure derived from a speed nobody read would be invented, and a failed catalog read is
    // no reason to refuse the write: the speed is saved and the duration stays.
    const persistence = memoryStudioPersistence({ defaultSpeed, seed: measuredSeed() });

    const cleared = await persistence.updateSegment("itin-1", "seg-a", { speed: null });

    expect(cleared).toMatchObject({ duration: 3600, speed: null });
    expect((await persistence.updateSegment("itin-1", "seg-a", { speed: 6 })).duration).toBe(3600);
  },
);

test("a speed set through the editor's own verb reads back the duration its patch showed", async () => {
  // The verb patches the open itinerary with a rescaled duration, then an untiled session reads
  // its record back over the patch. The two agree when the session resolves the default the
  // patch resolved: the stat does not return to the old duration beside the new speed.
  const cache = fakeStudioCache();
  cache.seed({ kind: "activities" }, [
    {
      ...directionsCatalog[0],
      children: directionsCatalog[0]?.children.map((activity) => ({
        ...activity,
        id: "activity-1",
      })),
    },
  ]);
  const defaultSpeed = (activityId: string): number | null => {
    const categories = cache.get({ kind: "activities" }) ?? [];

    return defaultSpeedForActivity(activityForId(categories, activityId)?.capabilities);
  };
  const persistence = memoryStudioPersistence({ defaultSpeed, seed: measuredSeed() });
  const ctx: StudioToolContext = {
    ...makeCtx(["authenticated", "editor"]),
    api: { cache, client: fakeStudioClient(), persistence },
  };
  ctx.ui.getState().setActiveItinerary(await persistence.fetchItineraryRecord("itin-1"));

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.segment.setSpeed", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
    speed: null,
  });

  expect(result.ok).toBe(true);
  // 3600 s at the segment's own 4 km/h, read at the catalog's default of 5.
  expect(ctx.ui.getState().activeItinerary?.segments[0]).toMatchObject({
    duration: 2880,
    speed: null,
  });
});

test("reads a seeded itinerary the stored document lacks from the seed", async () => {
  // A demo that ships a second itinerary after a visitor has drawn in the first: the document
  // their browser holds dates from the seed before it, and holds what they changed.
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  const first = makeItinerary();
  const second = { ...makeItinerary(), id: "itin-2", name: "Shipped later" };

  await localStudioPersistence({ namespace: "demo", seed: [first] }).updateItinerary("itin-1", {
    name: "The visitor's",
  });
  const reopened = localStudioPersistence({
    namespace: "demo",
    seed: [{ ...first, name: "Reworded since" }, second],
  });

  await expect(reopened.fetchItineraryRecord("itin-2")).resolves.toMatchObject({
    name: "Shipped later",
  });
  // The document wins for an itinerary both hold.
  await expect(reopened.fetchItineraryRecord("itin-1")).resolves.toMatchObject({
    name: "The visitor's",
  });
  // And a write to the new one lands beside the old one's, which stays as written.
  await reopened.updateItinerary("itin-2", { name: "Edited too" });
  await expect(reopened.fetchItineraryRecord("itin-1")).resolves.toMatchObject({
    name: "The visitor's",
  });
});

test("reads a seeded itinerary nobody wrote to from the seed as it stands", async () => {
  // The document holds what the session changed and nothing else, so a seed reworded between
  // two visits reaches a visitor who never edited that itinerary.
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  const first = makeItinerary();
  const second = { ...makeItinerary(), id: "itin-2", name: "As shipped" };

  await localStudioPersistence({ namespace: "demo", seed: [first, second] }).updateItinerary(
    "itin-1",
    { name: "The visitor's" },
  );

  await expect(
    localStudioPersistence({
      namespace: "demo",
      seed: [first, { ...second, name: "Reworded since" }],
    }).fetchItineraryRecord("itin-2"),
  ).resolves.toMatchObject({ name: "Reworded since" });
});

test("reads a directions segment written as tracks as one that holds its line", async () => {
  // A MultiLineString is a line, twice over. A reader of LineString leaves alone finds none, asks
  // the router for one and replaces the geometry the caller wrote.
  const route = vi.fn(async () => ({
    coordinates: [
      [0, 0],
      [1, 1],
    ],
    type: "LineString" as const,
  }));
  const tracks = {
    geometries: [
      {
        coordinates: [
          [
            [6.0, 45.9, 1000],
            [6.01, 45.91, 1100],
          ],
          [
            [6.2, 45.9, 2000],
            [6.21, 45.91, 1950],
          ],
        ],
        type: "MultiLineString" as const,
      },
      {
        coordinates: [
          [6.0, 45.9],
          [6.21, 45.91],
        ],
        type: "MultiPoint" as const,
      },
    ],
    type: "GeometryCollection" as const,
  };
  const persistence = memoryStudioPersistence({ route, seed: [makeItinerary()] });

  const created = await persistence.createSegment("itin-1", {
    geojson: tracks,
    mode: "directions",
    name: "Two tracks",
  });

  expect(route).not.toHaveBeenCalled();
  expect(created.geojson).toEqual(tracks);
  // Each track is measured by itself: the 900 m between the end of the first and the start of
  // the second is no climb, and the gap between them is no distance travelled.
  expect(created.ascent).toBeCloseTo(100);
  expect(created.descent).toBeCloseTo(50);
  expect(created.altitude_min).toBe(1000);
  expect(created.altitude_max).toBe(2000);
  expect(created.distance).toBeGreaterThan(2000);
  expect(created.distance).toBeLessThan(4000);
});
