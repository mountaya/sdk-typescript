// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { expect, test } from "vite-plus/test";

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import {
  draftFromWaypoint,
  WAYPOINT_SECTIONS,
  type WaypointDetailsDraft,
  waypointDetailsForm,
  waypointSavePlan,
} from "@mountaya/studio";

import { useWaypointSectionEntries } from "./useWaypointSectionEntries.js";

const waypoint = (over: Partial<ItineraryWaypoint> = {}): ItineraryWaypoint => ({
  amenities: [],
  color: "#2196f3",
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  geojson: { coordinates: [6, 45], type: "Point" },
  icon: "droplet",
  id: "wp-a",
  itinerary_id: "itin-1",
  media: null,
  mode: "point",
  name: "Mountain Spring",
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
  ...over,
});

/** The draft a saved waypoint opens on, with the members a case states moved. */
const draft = (
  over: Partial<WaypointDetailsDraft> = {},
  saved: Partial<ItineraryWaypoint> = {},
): WaypointDetailsDraft => ({ ...draftFromWaypoint(waypoint(saved)), ...over });

/** The rows the hook answers for a form, keyed by section. */
const entriesOf = (
  details: WaypointDetailsDraft,
  { descriptionInvalid = false, nameInvalid = false } = {},
) => {
  const { result } = renderHook(() =>
    useWaypointSectionEntries({ descriptionInvalid, draft: details, nameInvalid }),
  );

  return Object.fromEntries(
    result.current.map((entry) => [
      entry.id,
      { count: entry.count, invalid: entry.invalid === true },
    ]),
  );
};

test("the rows are the editor's sections, every one of them, in their own order", () => {
  // An author reaches a section that is still empty to fill it in, so an empty one is listed.
  const { result } = renderHook(() =>
    useWaypointSectionEntries({ descriptionInvalid: false, draft: draft(), nameInvalid: false }),
  );

  expect(result.current.map((entry) => entry.id)).toEqual(
    WAYPOINT_SECTIONS.map((section) => section.id),
  );
});

test("a waypoint that records nothing counts nothing in any section", () => {
  expect(Object.values(entriesOf(draft())).map((entry) => entry.count)).toEqual([0, 0, 0, 0, 0, 0]);
});

test("each section counts what it records", () => {
  const entries = entriesOf(
    draft({}, {
      amenities: ["water", "toilets", "wifi"],
      contact: {
        address: null,
        booking_url: null,
        email: "hut@refuge.test",
        opening_hours: "Jun–Sep",
        phone: null,
        website: null,
      },
      media: {
        links: [{ label: "Topo", url: "https://refuge.test/topo" }],
        photos: [{ caption: null, url: "https://refuge.test/a.jpg" }],
      },
      properties: [{ format: "text", key: "bib-check", label: "Bib check", value: "Mandatory" }],
      timing: { cutoff_at: new Date("2027-08-28T21:30:00Z"), stop_duration: 900 },
    } as Partial<ItineraryWaypoint>),
  );

  expect(entries.amenities?.count).toBe(3);
  expect(entries.timing?.count).toBe(2);
  expect(entries.contact?.count).toBe(2);
  expect(entries.media?.count).toBe(2);
  expect(entries.properties?.count).toBe(1);
  // The section that names and marks the waypoint is never empty, and states no figure.
  expect(entries.appearance?.count).toBe(0);
});

test("a contact line of white space alone is no line", () => {
  expect(entriesOf(draft({ address: "   ", phone: "+33 4 50 00 00 00" })).contact?.count).toBe(1);
});

test("the section that names the waypoint is marked while its name or its line is refused", () => {
  expect(entriesOf(draft(), { nameInvalid: true }).appearance?.invalid).toBe(true);
  expect(entriesOf(draft(), { descriptionInvalid: true }).appearance?.invalid).toBe(true);
  expect(entriesOf(draft()).appearance?.invalid).toBe(false);
});

test("a section is marked by a field of its own, and by no other section's", () => {
  // A web address is typed in two sections, and each is marked by its own.
  const contact = entriesOf(draft({ website: "refuge.test" }));
  expect(contact.contact?.invalid).toBe(true);
  expect(contact.media?.invalid).toBe(false);

  const media = entriesOf(draft({ links: [{ label: "Topo", rowId: "r1", url: "refuge.test" }] }));
  expect(media.media?.invalid).toBe(true);
  expect(media.contact?.invalid).toBe(false);

  const photo = entriesOf(draft({ photos: [{ caption: "", rowId: "r1", url: "javascript:1" }] }));
  expect(photo.media?.invalid).toBe(true);

  expect(entriesOf(draft({ phone: "call the hut" })).contact?.invalid).toBe(true);
  expect(entriesOf(draft({ email: "marie" })).contact?.invalid).toBe(true);
  expect(entriesOf(draft({ bookingUrl: "data:text/html,x" })).contact?.invalid).toBe(true);
});

test("a custom field marks its section by its key and by a value its format refuses", () => {
  const key = entriesOf(
    draft({
      properties: [
        { format: "text", key: "Water Source", label: "Water", rowId: "r1", value: "yes" },
      ],
    }),
  );
  expect(key.properties?.invalid).toBe(true);

  const value = entriesOf(
    draft({
      properties: [{ format: "number", key: "beds", label: "Beds", rowId: "r1", value: "many" }],
    }),
  );
  expect(value.properties?.invalid).toBe(true);

  const fine = entriesOf(
    draft({
      properties: [{ format: "number", key: "beds", label: "Beds", rowId: "r1", value: "42" }],
    }),
  );
  expect(fine.properties?.invalid).toBe(false);
});

test("an empty field is not a field to correct", () => {
  const entries = entriesOf(
    draft({
      links: [{ label: "", rowId: "r1", url: "" }],
      photos: [{ caption: "", rowId: "r2", url: "  " }],
      properties: [{ format: "number", key: "", label: "", rowId: "r3", value: "" }],
    }),
  );

  expect(Object.values(entries).some((entry) => entry.invalid)).toBe(false);
});

test("a section is marked exactly while the save plan withholds the save for a field", () => {
  // The rows say WHERE the field that withholds a save stands, so they hold for the forms the
  // plan refuses and for no other.
  const saved = waypoint();
  const drafts: WaypointDetailsDraft[] = [
    draft(),
    draft({ phone: "call the hut" }),
    draft({ email: "marie" }),
    draft({ website: "refuge.test" }),
    draft({ bookingUrl: "javascript:alert(1)" }),
    draft({ photos: [{ caption: "", rowId: "r1", url: "refuge.test/a.jpg" }] }),
    draft({ links: [{ label: "Topo", rowId: "r1", url: "refuge.test" }] }),
    draft({
      properties: [{ format: "text", key: "Water Source", label: "W", rowId: "r1", value: "y" }],
    }),
    draft({
      properties: [{ format: "distance", key: "detour", label: "D", rowId: "r1", value: "far" }],
    }),
    draft({ phone: "+33 4 50 00 00 00", website: "https://refuge.test" }),
  ];

  for (const details of drafts) {
    const plan = waypointSavePlan("itin-1", saved, { ...waypointDetailsForm(saved), details });
    const marked = Object.values(entriesOf(details)).some((entry) => entry.invalid);

    expect(marked, JSON.stringify(details)).toBe(plan.refusal !== null);
  }
});
