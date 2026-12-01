import { expect, test } from "vite-plus/test";

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import { MountayaElementsError } from "@mountaya/elements/errors";

import {
  draftFromWaypoint,
  type LinkDraft,
  nextPropertyKey,
  type PhotoDraft,
  type PropertyDraft,
  patchFromDraft,
  type WaypointDetailsDraft,
} from "./detailsDraft.js";

/**
 * The row builders mint the React key the form carries, so a case states only the fields
 * it is about. The ids are sequential rather than random: a snapshot of a patch must not change
 * between runs, and `patchFromDraft` is expected never to let one reach the wire anyway.
 */
let rowCounter = 0;
const rowId = () => {
  rowCounter += 1;

  return `row-${rowCounter}`;
};
const photo = (over: Partial<PhotoDraft> = {}): PhotoDraft => ({
  caption: "",
  rowId: rowId(),
  url: "",
  ...over,
});
const link = (over: Partial<LinkDraft> = {}): LinkDraft => ({
  label: "",
  rowId: rowId(),
  url: "",
  ...over,
});
const property = (over: Partial<PropertyDraft> = {}): PropertyDraft => ({
  format: "text",
  key: "",
  label: "",
  rowId: rowId(),
  value: "",
  ...over,
});

const waypoint = (over: Partial<ItineraryWaypoint> = {}): ItineraryWaypoint => ({
  amenities: [],
  color: "#2196f3",
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  geojson: { coordinates: [6, 45], type: "Point" },
  icon: "map-pin",
  id: "wp-a",
  itinerary_id: "itin-1",
  media: null,
  mode: "point",
  name: "Refuge",
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
  ...over,
});

/** The dialog's working state with everything empty, so a case states only what it exercises. */
const emptyDraft = (over: Partial<WaypointDetailsDraft> = {}): WaypointDetailsDraft => ({
  address: "",
  amenities: [],
  bookingUrl: "",
  cutoffAt: null,
  email: "",
  links: [],
  openingHours: "",
  phone: "",
  photos: [],
  properties: [],
  stopMinutes: null,
  website: "",
  ...over,
});

test("a waypoint that declares nothing opens a form with every field empty", () => {
  expect(draftFromWaypoint(waypoint())).toEqual(emptyDraft());
});

test("a waypoint served without the five columns at all still opens", () => {
  // An itinerary from a deployment older than the fields carries none of the keys. The form has to
  // open on it: reading `.length` off an absent list is what would otherwise take out the whole
  // dialog rather than one section of it.
  const {
    amenities: _a,
    contact: _c,
    media: _m,
    properties: _p,
    timing: _t,
    ...legacy
  } = waypoint();

  expect(draftFromWaypoint(legacy as ItineraryWaypoint)).toEqual(emptyDraft());
});

test("durations read as whole minutes, and write back as the seconds the contract stores", () => {
  const draft = draftFromWaypoint(
    waypoint({
      timing: {
        cutoff_at: null,
        stop_duration: 900,
      },
    }),
  );

  expect(draft.stopMinutes).toBe(15);

  expect(patchFromDraft(draft).timing).toEqual({
    cutoff_at: null,
    stop_duration: 900,
  });
});

test("a duration reads as whole minutes, and minutes the author enters are stored as whole minutes", () => {
  // 1,230 s is twenty and a half minutes, and reads as 21; a stored count under half a minute
  // reads as 0 rather than as an empty field.
  const stop = (stop_duration: number) =>
    draftFromWaypoint(waypoint({ timing: { cutoff_at: null, stop_duration } })).stopMinutes;
  expect(stop(1_230)).toBe(21);
  expect(stop(1_170)).toBe(20);
  expect(stop(29)).toBe(0);

  // A fractional minute typed into the field is rounded before it becomes seconds, so 12.4
  // minutes stores 720 s rather than 744.
  expect(patchFromDraft(emptyDraft({ stopMinutes: 12.4 })).timing?.stop_duration).toBe(720);
  expect(patchFromDraft(emptyDraft({ stopMinutes: 0 })).timing?.stop_duration).toBe(0);
});

/** The draft a waypoint storing `stop_duration` seconds opens as. */
const draftStoring = (stop_duration: number): WaypointDetailsDraft =>
  draftFromWaypoint(waypoint({ timing: { cutoff_at: null, stop_duration } }));

test("a stop duration the author did not touch goes back as it was stored, whole minutes or not", () => {
  // The contract stores whole seconds, and another writer may store any of them: opening the
  // form and saving it must not rewrite ninety seconds as two minutes.
  for (const stored of [90, 1_230, 29, 900, 0]) {
    expect(patchFromDraft(draftStoring(stored)).timing?.stop_duration, `${stored} s`).toBe(stored);
  }
});

test("editing another field leaves the stored stop duration as it was", () => {
  const draft = { ...draftStoring(90), phone: "+33 4 50 53 00 00" };

  expect(patchFromDraft(draft).timing?.stop_duration).toBe(90);
});

test("a minutes field the author edits is stored as the whole minutes it shows", () => {
  // Ninety seconds shows as 2. Three minutes is an edit, and so is clearing the field.
  expect(patchFromDraft({ ...draftStoring(90), stopMinutes: 3 }).timing?.stop_duration).toBe(180);
  expect(patchFromDraft({ ...draftStoring(90), stopMinutes: 0 }).timing?.stop_duration).toBe(0);
  expect(patchFromDraft({ ...draftStoring(90), stopMinutes: null }).timing).toBeNull();
});

test("a minutes field edited back to what it showed is no edit", () => {
  const opened = draftStoring(90);
  const edited = { ...opened, stopMinutes: 5 };
  const restored = { ...edited, stopMinutes: opened.stopMinutes };

  expect(patchFromDraft(restored).timing?.stop_duration).toBe(90);
});

test("a draft built by hand, with no stored duration, stores its minutes", () => {
  expect(emptyDraft().storedStopSeconds).toBeUndefined();
  expect(patchFromDraft(emptyDraft({ stopMinutes: 2 })).timing?.stop_duration).toBe(120);
});

test("a cut-off that is no valid date is refused with the package's error, and never sent as a cleared one", () => {
  const draft = emptyDraft({ cutoffAt: new Date("") });

  expect(() => patchFromDraft(draft)).toThrow(MountayaElementsError);
  expect(() => patchFromDraft(draft)).toThrow(/cut-off/);
});

test("a cut-off instant round-trips as the RFC 3339 string the contract takes", () => {
  const cutoffAt = new Date("2026-08-28T21:30:00.000Z");
  const draft = draftFromWaypoint(waypoint({ timing: { cutoff_at: cutoffAt } }));

  expect(draft.cutoffAt).toEqual(cutoffAt);
  expect(patchFromDraft(draft).timing?.cutoff_at).toBe("2026-08-28T21:30:00.000Z");
});

test("a section the author emptied clears wholesale rather than storing an object of nulls", () => {
  // The tool replaces each named field, so a cleared section has to go out as null: an object whose
  // every member is null reads back as a contact that exists and says nothing.
  const patch = patchFromDraft(emptyDraft());

  expect(patch.contact).toBeNull();
  expect(patch.timing).toBeNull();
  expect(patch.media).toBeNull();
  expect(patch.properties).toBeNull();
});

test("every field is always named, so an untouched section is still rewritten", () => {
  // The form is the whole truth about the waypoint when it closes, not a diff. Omitting a
  // section the author did not touch would leave a phone number they had just cleared exactly
  // where it was, because the tool merges nothing.
  const patch = patchFromDraft(emptyDraft());

  expect(Object.keys(patch).sort()).toEqual([
    "amenities",
    "contact",
    "media",
    "properties",
    "timing",
  ]);
});

test("a contact field holding only whitespace clears rather than storing spaces", () => {
  const patch = patchFromDraft(emptyDraft({ phone: "   ", website: " https://hut.example " }));

  expect(patch.contact).toEqual({
    address: null,
    booking_url: null,
    email: null,
    opening_hours: null,
    phone: null,
    website: "https://hut.example",
  });
});

test("a half-filled media row is dropped rather than refused", () => {
  // The empty row at the bottom of a list is the one the author is about to type into. Failing
  // the save on it would make adding a photo impossible without filling it first.
  const patch = patchFromDraft(
    emptyDraft({
      links: [
        link({ label: "Booking", url: "https://hut.example/book" }),
        link(),
        link({ label: "No address" }),
      ],
      photos: [photo({ caption: "The terrace", url: "https://hut.example/a.jpg" }), photo()],
    }),
  );

  expect(patch.media).toEqual({
    links: [{ label: "Booking", url: "https://hut.example/book" }],
    photos: [{ caption: "The terrace", url: "https://hut.example/a.jpg" }],
  });
});

test("a photo keeps its optional caption as an explicit null when it has none", () => {
  const patch = patchFromDraft(
    emptyDraft({ photos: [photo({ url: "https://hut.example/a.jpg" })] }),
  );

  expect(patch.media?.photos).toEqual([{ caption: null, url: "https://hut.example/a.jpg" }]);
});

test("a custom field with no key or no label is dropped, and the rest keep their format", () => {
  const patch = patchFromDraft(
    emptyDraft({
      properties: [
        property({ format: "duration", key: "bag-drop", label: "Bag drop", value: "1800" }),
        property({ label: "Unnamed", value: "x" }),
        property({ key: "no-label", value: "x" }),
      ],
    }),
  );

  expect(patch.properties).toEqual([
    { format: "duration", key: "bag-drop", label: "Bag drop", value: "1800" },
  ]);
});

test("a saved waypoint's custom field with no declared format opens as plain text", () => {
  const draft = draftFromWaypoint(
    waypoint({ properties: [{ key: "note", label: "Note", value: "Bring cash" }] }),
  );

  expect(draft.properties).toEqual([
    // The row key is minted per open and is not part of what the waypoint said, so it is matched
    // as "some string" rather than pinned to a value the next open will not produce.
    { format: "text", key: "note", label: "Note", rowId: expect.any(String), value: "Bring cash" },
  ]);
});

test("every repeatable row opens with a key of its own", () => {
  // Deleting the first of three photos must not leave the second row's DOM node (its focus, its
  // selection, its IME composition) bound to what is now the third photo's value. React reconciles
  // a controlled input by key, and the array index is not one.
  const draft = draftFromWaypoint(
    waypoint({
      media: {
        links: [{ label: "Book", url: "https://hut.example/b" }],
        photos: [
          { url: "https://hut.example/a.jpg" },
          { url: "https://hut.example/b.jpg" },
          { url: "https://hut.example/c.jpg" },
        ],
      },
    }),
  );

  const ids = [...draft.photos, ...draft.links].map((row) => row.rowId);
  expect(new Set(ids).size).toBe(4);
});

test("a row key never reaches the wire", () => {
  // The contract admits no such property, and a rejected save is how the author would find out.
  const patch = patchFromDraft(
    emptyDraft({
      links: [link({ label: "Book", url: "https://hut.example/b" })],
      photos: [photo({ url: "https://hut.example/a.jpg" })],
      properties: [property({ key: "note", label: "Note", value: "x" })],
    }),
  );

  const rows = [
    ...(patch.media?.photos ?? []),
    ...(patch.media?.links ?? []),
    ...(patch.properties ?? []),
  ];
  expect(rows).toHaveLength(3);
  expect(rows.every((row) => !("rowId" in row))).toBe(true);
});

test("a proposed key steps past the ones already taken", () => {
  // A duplicate key is REFUSED by the tool rather than deduped, which is the right call and a
  // poor thing to discover on Save.
  expect(nextPropertyKey([])).toBe("field-1");
  expect(nextPropertyKey([property({ key: "field-2" }), property({ key: "field-3" })])).toBe(
    "field-4",
  );
});

test("the services list survives the round trip in the order it was chosen", () => {
  const draft = draftFromWaypoint(waypoint({ amenities: ["water", "hot-meal", "toilets"] }));

  expect(patchFromDraft(draft).amenities).toEqual(["water", "hot-meal", "toilets"]);
});

test("clearing every service sends an empty list, not null", () => {
  // Null and `[]` mean the same thing to the API, and `[]` is what the form actually holds: sending
  // null would be the form claiming a state it has no way to express.
  expect(patchFromDraft(emptyDraft()).amenities).toEqual([]);
});
