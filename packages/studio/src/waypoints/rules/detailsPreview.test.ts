import { expect, test } from "vite-plus/test";

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import { MountayaElementsError } from "@mountaya/elements/errors";

import { draftFromWaypoint, type WaypointDetailsDraft } from "./detailsDraft.js";
import { previewWaypoint, type WaypointPreviewFields } from "./detailsPreview.js";

/** A saved waypoint with every details section unset, so a case states only what it edits. */
const waypoint: ItineraryWaypoint = {
  amenities: ["water"],
  color: "#2196f3",
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: "Saved line",
  geojson: { coordinates: [6, 45], type: "Point" },
  icon: "map-pin",
  id: "wp-a",
  itinerary_id: "itin-1",
  media: null,
  mode: "point",
  name: "Saved name",
  position: 0,
  properties: null,
  revision: 3,
  timing: null,
};

/** A details draft with everything empty. */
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

/** The fields of an edit in progress, with an empty draft and a typed identity. */
const fields = (over: Partial<WaypointPreviewFields> = {}): WaypointPreviewFields => ({
  color: "#e8590c",
  description: "",
  draft: emptyDraft(),
  icon: "droplet",
  name: "",
  ...over,
});

test("the preview carries the typed identity, trimmed as the save trims it", () => {
  const preview = previewWaypoint(
    waypoint,
    fields({ description: "  Cold spring  ", name: "  Source du Col  " }),
  );

  expect(preview.name).toBe("Source du Col");
  expect(preview.description).toBe("Cold spring");
  expect(preview.color).toBe("#e8590c");
  expect(preview.icon).toBe("droplet");
});

test("a blank name or description previews as unset, not as an empty string", () => {
  // The card reads null as "not set"; an empty string would render an empty heading.
  const preview = previewWaypoint(waypoint, fields({ description: "   ", name: "   " }));

  expect(preview.name).toBeNull();
  expect(preview.description).toBeNull();
});

test("a cleared section previews as null, and the amenities as the draft holds them", () => {
  const preview = previewWaypoint(waypoint, fields());

  // The draft is the whole truth about the waypoint once it is saved, so the saved amenities
  // and every section the author left empty read as the save will write them.
  expect(preview.amenities).toEqual([]);
  expect(preview.contact).toBeNull();
  expect(preview.media).toBeNull();
  expect(preview.properties).toBeNull();
  expect(preview.timing).toBeNull();
});

test("a half-typed row the save discards is not previewed", () => {
  const draft = emptyDraft({
    photos: [
      { caption: "Being typed", rowId: "row-1", url: "" },
      { caption: "", rowId: "row-2", url: " https://img.example/spring.jpg " },
    ],
  });

  const preview = previewWaypoint(waypoint, fields({ draft }));

  expect(preview.media).toEqual({
    links: [],
    photos: [{ caption: null, url: "https://img.example/spring.jpg" }],
  });
});

test("the cut-off previews as the draft's own instant, not as the string the save sends", () => {
  const cutoffAt = new Date("2026-07-01T16:00:00Z");

  const preview = previewWaypoint(
    waypoint,
    fields({ draft: emptyDraft({ cutoffAt, stopMinutes: 20 }) }),
  );

  expect(preview.timing).toEqual({ cutoff_at: cutoffAt, stop_duration: 1200 });
  expect(preview.timing?.cutoff_at).toBeInstanceOf(Date);
});

test("everything the edit does not touch is the saved waypoint's own", () => {
  const preview = previewWaypoint(waypoint, fields());

  expect(preview.id).toBe("wp-a");
  expect(preview.geojson).toBe(waypoint.geojson);
  expect(preview.revision).toBe(3);
  expect(preview.created_at).toBe(waypoint.created_at);
});

test("the preview refuses a cut-off that is no valid date with the package's error, as the save does", () => {
  const edit = fields({ draft: emptyDraft({ cutoffAt: new Date("not a date") }) });

  expect(() => previewWaypoint(waypoint, edit)).toThrow(MountayaElementsError);
});

test("the preview shows the stop duration the save sends, the stored seconds of an untouched field", () => {
  const saved = { ...waypoint, timing: { cutoff_at: null, stop_duration: 90 } };

  const preview = previewWaypoint(saved, fields({ draft: draftFromWaypoint(saved) }));

  expect(preview.timing?.stop_duration).toBe(90);
});
