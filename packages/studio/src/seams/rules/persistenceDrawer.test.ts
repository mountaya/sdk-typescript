import { runInNewContext } from "node:vm";

import { afterEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";

import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { localPersistenceDrawer, memoryPersistenceDrawer } from "./persistenceDrawer.js";

/**
 * What the local drawer hands back after a reload: every record with the types it was written
 * with. The instants are `Date`s again, and nothing else is, whatever a string field holds.
 *
 * And what it does where the storage is not there to keep anything: the three environments
 * `storage.test.ts` models for `localStudioStorage`, held here for the drawer, with the two
 * documents a drawer can find and cannot read.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A real-enough `localStorage`, since this package runs in node. */
const fakeArea = () => {
  const held = new Map<string, string>();

  return {
    getItem: vi.fn((key: string) => held.get(key) ?? null),
    held,
    removeItem: vi.fn((key: string) => void held.delete(key)),
    setItem: vi.fn((key: string, value: string) => void held.set(key, value)),
  };
};

/** A timestamp written as text, where the contract declares text. */
const TIMESTAMP_TEXT = "2026-01-15T08:00:00Z";

/** A string shaped like a timestamp that names no day at all. */
const NO_SUCH_DAY = "2026-02-30T00:00:00Z";

/** The fixture itinerary, with timestamp-shaped text in three of its string fields. */
const withTimestampText = (): ItineraryWithDetails => {
  const itinerary = makeItinerary();
  const [first, ...segments] = itinerary.segments;
  const [waypoint, ...waypoints] = itinerary.waypoints;
  if (first === undefined || waypoint === undefined) {
    throw new Error("the fixture itinerary holds a segment and a waypoint");
  }

  return {
    ...itinerary,
    description: NO_SUCH_DAY,
    segments: [{ ...first, name: TIMESTAMP_TEXT }, ...segments],
    waypoints: [
      {
        ...waypoint,
        properties: [{ key: "opens", label: "Opens", value: TIMESTAMP_TEXT }],
      },
      ...waypoints,
    ],
  };
};

/** Whether a value is a `Date`, of this realm or of another, by the tag every realm gives one. */
const isDateOfAnyRealm = (value: unknown): value is Date =>
  Object.prototype.toString.call(value) === "[object Date]";

/** reloaded writes the records through one drawer and reads them back through another. */
const reloaded = (records: Record<string, ItineraryWithDetails>) => {
  vi.stubGlobal("localStorage", fakeArea());
  localPersistenceDrawer("reload").write(records);

  return localPersistenceDrawer("reload").read();
};

test("reads every instant back as the Date it was written as", () => {
  const itinerary = withTimestampText();
  const record = reloaded({ [itinerary.id]: itinerary })?.[itinerary.id];

  expect(record?.created_at).toBeInstanceOf(Date);
  expect(record?.created_at.getTime()).toBe(itinerary.created_at.getTime());
  expect(record?.segments[0]?.created_at).toBeInstanceOf(Date);
  expect(record?.segments[0]?.created_at.getTime()).toBe(
    itinerary.segments[0]?.created_at.getTime(),
  );
});

test("reads text that looks like a timestamp back as the text it was written as", () => {
  // The contract types a segment name and a waypoint property value as strings, and a reader
  // calls string methods on them: a Date there breaks the first `.trim()`.
  const itinerary = withTimestampText();
  const record = reloaded({ [itinerary.id]: itinerary })?.[itinerary.id];

  expect(record?.segments[0]?.name).toBe(TIMESTAMP_TEXT);
  expect(record?.waypoints[0]?.properties?.[0]?.value).toBe(TIMESTAMP_TEXT);
});

test("never rolls a string naming no real day into another day", () => {
  const itinerary = withTimestampText();
  const record = reloaded({ [itinerary.id]: itinerary })?.[itinerary.id];

  expect(record?.description).toBe(NO_SUCH_DAY);
});

test("reads a record map stored bare as an empty drawer, since its instants are plain strings", () => {
  // Nothing in such a document tells an instant from a string shaped like one, so the session
  // opens on its seed rather than on records whose dates are strings typed as Dates.
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  const itinerary = makeItinerary();
  area.held.set("mtya:persistence:bare", JSON.stringify({ [itinerary.id]: itinerary }));

  expect(localPersistenceDrawer("bare").read()).toBeNull();
});

test("reads a drawer never written as empty", () => {
  vi.stubGlobal("localStorage", fakeArea());

  expect(localPersistenceDrawer("never").read()).toBeNull();
});

test("reads an instant that held no time back as a Date that holds none", () => {
  // An Invalid Date serializes to `null`. Written bare, it reads back as a null typed as a
  // Date, and the first formatter that asks it for its time throws.
  const itinerary: ItineraryWithDetails = { ...makeItinerary(), updated_at: new Date(Number.NaN) };
  const record = reloaded({ [itinerary.id]: itinerary })?.[itinerary.id];

  expect(record?.updated_at).toBeInstanceOf(Date);
  expect(record?.updated_at.getTime()).toBeNaN();
  // The control: a member that is null where the contract allows one stays null.
  expect(record?.description).toBeNull();
});

test("reads a Date of another realm back as a Date", () => {
  // A record built in a frame or a worker holds that realm's `Date`, which is no instance of
  // this one's. Written as the bare string its `toJSON` gives, it reads back as a string typed
  // as a Date.
  const foreign: unknown = runInNewContext("new Date(Date.UTC(2026, 0, 15, 8))");
  if (!isDateOfAnyRealm(foreign)) {
    throw new Error("the other realm answered no Date");
  }
  expect(foreign instanceof Date).toBe(false);

  const itinerary: ItineraryWithDetails = { ...makeItinerary(), created_at: foreign };
  const record = reloaded({ [itinerary.id]: itinerary })?.[itinerary.id];

  expect(record?.created_at).toBeInstanceOf(Date);
  expect(record?.created_at.getTime()).toBe(Date.UTC(2026, 0, 15, 8));
});

test("keeps nothing and never throws where there is no localStorage at all", () => {
  // A worker and Node: the global is absent.
  vi.stubGlobal("localStorage", undefined);
  const drawer = localPersistenceDrawer("absent");
  const itinerary = makeItinerary();

  expect(() => {
    drawer.write({ [itinerary.id]: itinerary });
  }).not.toThrow();
  expect(drawer.read()).toBeNull();
});

test("keeps nothing and never throws where reading the localStorage property itself throws", () => {
  // A private-mode Safari window and a blocked-cookies policy: the property read is the throw,
  // which no `typeof` guard is ahead of.
  const access = vi.fn(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: access });
  const drawer = localPersistenceDrawer("blocked");
  const itinerary = makeItinerary();

  try {
    expect(() => {
      drawer.write({ [itinerary.id]: itinerary });
    }).not.toThrow();
    expect(drawer.read()).toBeNull();
    expect(access).toHaveBeenCalledTimes(2);
  } finally {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("never throws on a write the storage refuses, and reads what it still holds", () => {
  // A full quota: `setItem` throws long after everything else worked.
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  const drawer = localPersistenceDrawer("full");
  const first = makeItinerary();
  drawer.write({ [first.id]: first });
  area.setItem.mockImplementation(() => {
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  });

  expect(() => {
    drawer.write({ [first.id]: { ...first, name: "Refused" } });
  }).not.toThrow();
  expect(drawer.read()?.[first.id]?.name).toBe(first.name);
});

test("reads a storage whose read throws as an empty drawer", () => {
  const area = fakeArea();
  area.getItem.mockImplementation(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });
  vi.stubGlobal("localStorage", area);

  expect(localPersistenceDrawer("unreadable").read()).toBeNull();
});

test.each([
  ["text that is no JSON", "{ not json"],
  ["a JSON value that is no document", "42"],
  ["null", "null"],
  ["a document of another version", JSON.stringify({ records: {}, version: 2 })],
  ["a document whose records are no object", JSON.stringify({ records: "none", version: 1 })],
  ["an empty string", ""],
])("reads %s as an empty drawer", (_title, stored) => {
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  area.held.set("mtya:persistence:other", stored);

  expect(localPersistenceDrawer("other").read()).toBeNull();
});

test("writes one versioned document under the namespace's own key", () => {
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  const itinerary = makeItinerary();

  localPersistenceDrawer("tenant-a").write({ [itinerary.id]: itinerary });

  expect([...area.held.keys()]).toEqual(["mtya:persistence:tenant-a"]);
  expect(JSON.parse(area.held.get("mtya:persistence:tenant-a") ?? "null")).toMatchObject({
    records: { [itinerary.id]: { created_at: { $instant: "2024-01-01T00:00:00.000Z" } } },
    version: 1,
  });
  expect(localPersistenceDrawer("tenant-b").read()).toBeNull();
});

test("the memory drawer answers null before a write, and what was written after it", () => {
  const area = fakeArea();
  vi.stubGlobal("localStorage", area);
  const drawer = memoryPersistenceDrawer();
  const itinerary = makeItinerary();
  const records = { [itinerary.id]: itinerary };

  expect(drawer.read()).toBeNull();

  drawer.write(records);

  // The same object: nothing is serialized, so a Date stays the Date it is.
  expect(drawer.read()).toBe(records);
  // Another drawer holds nothing of it, and neither does any storage.
  expect(memoryPersistenceDrawer().read()).toBeNull();
  expect(area.setItem).not.toHaveBeenCalled();
  expect(area.getItem).not.toHaveBeenCalled();
});
