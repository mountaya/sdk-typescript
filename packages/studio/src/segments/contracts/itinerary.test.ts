import { describe, expect, test } from "vite-plus/test";

import { DIRECTIONS_VIA_MAX, SEGMENT_MIN_VIAS } from "@mountaya/elements/geo";

import { SEGMENT_SPEED_MIN_KMH } from "../../itinerary/rules/import.js";
import { segmentGroupEditTargetSchema } from "../stores/segmentGroupEdit.js";
import { segmentSplitPickSchema } from "../stores/segmentSplit.js";
import { itinerarySegmentsToolContracts } from "./itinerary.js";

/**
 * The ceiling the Map Studio API puts on an identifier array, written here as the contract
 * states it so the group schemas are held to the number and not to the constant they read.
 * `scripts/check/contract/contract-checkout.test.mjs` reads the same number off the bundle.
 */
const IDENTIFIER_LIST_MAX = 256;

/** `count` distinct segment ids. */
const ids = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `seg-${index}`);

describe("a segment group's members", () => {
  test("are bounded by two and the contract's ceiling, on creation and on a new range", () => {
    const create = itinerarySegmentsToolContracts["studio.itinerary.group.create"].input;
    const setRange = itinerarySegmentsToolContracts["studio.itinerary.group.setRange"].input;
    const group = { color: "#ff8800", itineraryId: "itin-1", name: "Day 1" };

    expect(create.safeParse({ ...group, segmentIds: ids(IDENTIFIER_LIST_MAX) }).success).toBe(true);
    expect(create.safeParse({ ...group, segmentIds: ids(IDENTIFIER_LIST_MAX + 1) }).success).toBe(
      false,
    );
    expect(create.safeParse({ ...group, segmentIds: ids(1) }).success).toBe(false);

    const range = { groupId: "group-1", itineraryId: "itin-1" };
    expect(setRange.safeParse({ ...range, segmentIds: ids(IDENTIFIER_LIST_MAX) }).success).toBe(
      true,
    );
    expect(setRange.safeParse({ ...range, segmentIds: ids(IDENTIFIER_LIST_MAX + 1) }).success).toBe(
      false,
    );
  });
});

describe("a stored speed", () => {
  const group = { color: "#ff8800", itineraryId: "itin-1", name: "Day 1", segmentIds: ids(2) };

  test.each([
    ["studio.itinerary.group.create", group],
    ["studio.itinerary.group.update", { groupId: "group-1", itineraryId: "itin-1" }],
    ["studio.itinerary.segment.setSpeed", { itineraryId: "itin-1", segmentId: "seg-a" }],
  ] as const)("%s takes the contract's minimum and refuses a speed under it", (name, rest) => {
    const { input } = itinerarySegmentsToolContracts[name];

    // The API refuses a speed under its minimum, and a staged draft that held one would be
    // refused whole by the confirm, so the figure is refused where it is written.
    expect(input.safeParse({ ...rest, speed: SEGMENT_SPEED_MIN_KMH }).success).toBe(true);
    expect(input.safeParse({ ...rest, speed: 0.004 }).success).toBe(false);
    expect(input.safeParse({ ...rest, speed: 0 }).success).toBe(false);
    expect(input.safeParse({ ...rest, speed: null }).success).toBe(true);
  });
});

describe("a segment's colour", () => {
  test.each([
    ["studio.itinerary.segment.recolor", { itineraryId: "itin-1", segmentId: "seg-1" }],
    ["studio.itinerary.segment.editBegin", { mode: "directions", segmentId: "seg-1" }],
  ] as const)("is a hex colour on %s, and a colour by name is refused", (name, rest) => {
    const { input } = itinerarySegmentsToolContracts[name];

    expect(input.safeParse({ ...rest, color: "#ff8800" }).success).toBe(true);
    expect(input.safeParse({ ...rest, color: "tomato" }).success).toBe(false);
    expect(input.safeParse({ ...rest, color: "" }).success).toBe(false);
  });
});

describe("what a tool's description tells the agent", () => {
  const contracts = Object.entries(itinerarySegmentsToolContracts);

  test("holds no em dash, in any tool", () => {
    // A description is what the agent's manifest carries, so its punctuation is the product's.
    expect(contracts.length).toBeGreaterThan(20);
    expect(
      contracts
        .filter(([, contract]) => contract.description.includes("\u{2014}"))
        .map(([name]) => name),
    ).toEqual([]);
  });

  test("says the cancel closes the segment edit open when it runs, since it names none", () => {
    const { description, input } =
      itinerarySegmentsToolContracts["studio.itinerary.segment.editCancel"];

    // The verb takes no segment id, so which edit it closes is decided when its handler runs. A
    // caller that reads "the active segment edit" as the one it dispatched for is told otherwise.
    expect(description).toContain("open when the cancel runs");
    expect(description).toContain("names no segment");
    // With no edit open the handler still ends the map's edit and asks for the tiles again, so
    // the description claims no more than the session and the lock.
    expect(description).toContain("With none open it closes no session and gives no lock back");
    expect(description).not.toContain("changes nothing");
    expect(input.safeParse({}).success).toBe(true);
    expect(Object.keys(input.shape)).toEqual([]);
  });

  test("says when a commit answers that the edit is not closed", () => {
    const { description } = itinerarySegmentsToolContracts["studio.itinerary.segment.editCommit"];

    // The member is the contract's, and the sentence is how a model learns what false means.
    expect(description).toContain("Answers `closed`: false when");
    expect(description).toContain("the edit stays open on the change");
    // A new segment's edit stays open too, on the segment its create saved.
    expect(description).toContain(
      "for a new segment the edit then stands for the saved segment, under the id the API gave it",
    );
  });

  test.each([
    "studio.itinerary.segment.editBegin",
    "studio.itinerary.segment.editPropose",
  ] as const)("%s says it answers draft-open behind a showing draft surface", (name) => {
    const { description } = itinerarySegmentsToolContracts[name];

    // The proposal is the co-pilot's verb, so a run meets the code and reads it here.
    expect(description).toContain(
      "`draft-open` while the import or the suggest surface shows and it names the itinerary behind it: with no draft staged, or for a segment the staged draft does not hold",
    );
  });

  test.each([
    "studio.itinerary.segment.merge",
    "studio.itinerary.segment.split",
    "studio.itinerary.segment.setMode",
  ] as const)("%s says it answers edit-in-progress over an armed geometry edit", (name) => {
    const { description } = itinerarySegmentsToolContracts[name];

    // Each reshapes the chain an armed session reads, and a run that proposed an edit is the
    // caller that meets the code.
    expect(description).toContain(
      "Returns `edit-in-progress` while a segment's geometry edit is armed, on this segment or another",
    );
  });

  test("says an insert begun after the last segment, or on an empty chain, is an append", () => {
    const { description } = itinerarySegmentsToolContracts["studio.itinerary.segment.insertBegin"];

    // "Anchored", and never "named": the draw takes the anchor's place in the chain, not its name.
    expect(description).toContain(
      "Anchored on the last segment, or on null over an itinerary that holds no segment, the draw is an append: it is saved as the new last segment.",
    );
    expect(description).not.toContain("Named after the last segment");
  });

  test("says the one draw a staged draft takes is an append, which names no itinerary", () => {
    const { description, input } =
      itinerarySegmentsToolContracts["studio.itinerary.segment.insertBegin"];

    expect(description).toContain(
      "While a staged draft shows, the one draw it takes is that append, onto the draft's own chain",
    );
    expect(description).toContain("any other anchor returns `draft-open`");
    // A draft with no itinerary behind it has no id to name.
    expect(
      input.safeParse({ afterSegmentId: null, itineraryId: null, mode: "linestring" }).success,
    ).toBe(true);
  });

  test("says what a split answers for a segment or an itinerary the editor does not hold", () => {
    const { description } = itinerarySegmentsToolContracts["studio.itinerary.segment.split"];

    expect(description).toContain(
      "`not-found` for an itinerary that is not the one open, and for a segment the open itinerary does not hold",
    );
  });

  test("says a merge answers not-found for what the editor does not hold, as a split does", () => {
    const { description } = itinerarySegmentsToolContracts["studio.itinerary.segment.merge"];

    expect(description).toContain(
      "`not-found` for an itinerary that is not the one open, and for a segment the open itinerary does not hold",
    );
  });
});

describe("a slot a verb opens", () => {
  test("is parsed by the schema the slot is declared by", () => {
    // One declaration per slot and verb, so the two cannot drift apart.
    expect(itinerarySegmentsToolContracts["studio.itinerary.group.modal.open"].input).toBe(
      segmentGroupEditTargetSchema,
    );
    expect(itinerarySegmentsToolContracts["studio.itinerary.segment.splitPickBegin"].input).toBe(
      segmentSplitPickSchema,
    );
  });
});

describe("studio.itinerary.group.update", () => {
  test("refuses a patch that names no field to change", () => {
    const { input } = itinerarySegmentsToolContracts["studio.itinerary.group.update"];
    const group = { groupId: "group-1", itineraryId: "itin-1" };

    // A write that changes nothing would read to the agent as a successful edit.
    expect(input.safeParse(group).success).toBe(false);
    expect(input.safeParse({ ...group, name: "Day 1" }).success).toBe(true);
    expect(input.safeParse({ ...group, color: "#ff8800" }).success).toBe(true);
    expect(input.safeParse({ ...group, speed: null }).success).toBe(true);
  });
});

describe("a description that states the router's via range", () => {
  test.each([
    "studio.itinerary.segment.create",
    "studio.itinerary.segment.editPropose",
    "studio.itinerary.segment.insert",
    "studio.itinerary.segment.updateGeometry",
  ] as const)("%s states it from the constants that bound the schema", (name) => {
    expect(itinerarySegmentsToolContracts[name].description).toContain(
      `${SEGMENT_MIN_VIAS} to ${DIRECTIONS_VIA_MAX}`,
    );
  });

  test("the merge states the combined ceiling from the router's constant", () => {
    expect(itinerarySegmentsToolContracts["studio.itinerary.segment.merge"].description).toContain(
      `more than ${DIRECTIONS_VIA_MAX} combined vias`,
    );
  });
});
