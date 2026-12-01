import { expect, test } from "vite-plus/test";

import { buildSegmentEditCommitInput } from "./commit.js";

const COORDS: [number, number][] = [
  [6.5, 45.5],
  [6.6, 45.6],
];

test("a from-scratch directions edit (draftName set) builds a create carrying name + color and no segmentId", () => {
  const input = buildSegmentEditCommitInput({
    coordinates: COORDS,
    draftColor: "#fa5252",
    draftName: "Segment #1",
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "client-uuid",
  });

  // The create shape: the vias geometry, the name + color ride, and the client
  // segmentId is omitted so the sink POSTs a new segment.
  expect(input).toEqual({
    color: "#fa5252",
    itineraryId: "itin-1",
    mode: "directions",
    name: "Segment #1",
    vias: COORDS,
  });
  expect("segmentId" in input).toBe(false);
});

test("a from-scratch linestring edit (draftName set) builds a create with the line, name + color, and no segmentId", () => {
  const input = buildSegmentEditCommitInput({
    coordinates: COORDS,
    draftColor: "#2f9e44",
    draftName: "Segment #1",
    itineraryId: "itin-1",
    mode: "linestring",
    segmentId: "client-uuid",
  });

  expect(input).toEqual({
    color: "#2f9e44",
    itineraryId: "itin-1",
    line: COORDS,
    mode: "linestring",
    name: "Segment #1",
  });
  expect("segmentId" in input).toBe(false);
});

test("a from-scratch create with a null draftColor omits color but keeps the name", () => {
  const input = buildSegmentEditCommitInput({
    coordinates: COORDS,
    draftColor: null,
    draftName: "Segment #1",
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "client-uuid",
  });

  // A null draft color resolves to undefined so the wire shape carries no color (the API assigns
  // one) while the create still rides its name + vias.
  expect(input).toEqual({
    color: undefined,
    itineraryId: "itin-1",
    mode: "directions",
    name: "Segment #1",
    vias: COORDS,
  });
});

test("an existing directions edit (draftName null) builds an update keyed on segmentId with no name or color", () => {
  const input = buildSegmentEditCommitInput({
    coordinates: COORDS,
    draftColor: "#fa5252",
    draftName: null,
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
  });

  // The update shape: the segmentId rides so the sink PUTs, and neither the name
  // nor the color is sent (an existing segment keeps its own) even though a draft
  // color was present on the session.
  expect(input).toEqual({
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: COORDS,
  });
  expect("name" in input).toBe(false);
  expect("color" in input).toBe(false);
});

test("an existing linestring edit (draftName null) builds an update with the line keyed on segmentId", () => {
  const input = buildSegmentEditCommitInput({
    coordinates: COORDS,
    draftColor: null,
    draftName: null,
    itineraryId: "itin-1",
    mode: "linestring",
    segmentId: "seg-a",
  });

  expect(input).toEqual({
    itineraryId: "itin-1",
    line: COORDS,
    mode: "linestring",
    segmentId: "seg-a",
  });
  expect("name" in input).toBe(false);
  expect("color" in input).toBe(false);
});

test("a null itineraryId (import-draft edit) rides through both the create and the update shapes", () => {
  const create = buildSegmentEditCommitInput({
    coordinates: COORDS,
    draftColor: "#fa5252",
    draftName: "Segment #1",
    itineraryId: null,
    mode: "directions",
    segmentId: "client-uuid",
  });
  expect(create.itineraryId).toBeNull();

  const update = buildSegmentEditCommitInput({
    coordinates: COORDS,
    draftColor: null,
    draftName: null,
    itineraryId: null,
    mode: "directions",
    segmentId: "seg-a",
  });
  expect(update.itineraryId).toBeNull();
});
