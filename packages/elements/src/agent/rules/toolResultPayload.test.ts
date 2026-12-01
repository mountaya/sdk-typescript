import { expect, test } from "vite-plus/test";

import {
  buildToolResultPayload,
  MAX_TOOL_RESULT_DATA_BYTES,
  type ToolResultPayload,
} from "./toolResultPayload.js";

const bytes = (payload: ToolResultPayload): number =>
  new TextEncoder().encode(JSON.stringify(payload.data)).length;

/**
 * cellsOf reads the `cells` collection out of a payload's data, and fails the case when the data
 * holds none.
 */
const cellsOf = (data: unknown): unknown[] => {
  if (
    typeof data !== "object" ||
    data === null ||
    !("cells" in data) ||
    !Array.isArray(data.cells)
  ) {
    throw new Error("the payload's data carries no `cells` collection");
  }

  return data.cells;
};

/**
 * demGrid builds a payload shaped like a terrain sample: a root carrying counts
 * plus one long collection, which is the case trimming has to get right.
 */
const demGrid = (cells: number): Record<string, unknown> => ({
  cells: Array.from({ length: cells }, (_, index) => ({
    elevation: 1_000 + index,
    point: [6.8712 + index / 10_000, 45.9231],
    slope: 30 + (index % 15),
  })),
  count: cells,
  coveredCount: cells,
  resolutionMeters: 9.55,
  zoom: 14,
});

test("a payload that fits crosses the wire untouched", () => {
  const data = demGrid(4);
  const payload = buildToolResultPayload("Sampled 4 cells.", data);

  expect(payload.data).toEqual(data);
  expect(payload.truncated).toBeUndefined();
  expect(payload.summary).toBe("Sampled 4 cells.");
});

test("an oversized payload is trimmed by collection, not by bytes", () => {
  const data = demGrid(400);
  const payload = buildToolResultPayload("Sampled a 20x20 grid.", data);

  expect(payload.truncated).toBe(true);
  expect(payload.truncatedField).toBe("cells");
  expect(payload.total).toBe(400);
  expect(payload.returned).toBeGreaterThan(0);
  expect(payload.returned).toBeLessThan(400);
  expect(bytes(payload)).toBeLessThanOrEqual(MAX_TOOL_RESULT_DATA_BYTES);

  // The result stays valid JSON of the shape the model already knows, and the
  // sibling fields that describe coverage survive the trim.
  expect(cellsOf(payload.data)).toHaveLength(payload.returned ?? Number.NaN);
  expect(payload.data).toMatchObject({ coveredCount: 400, zoom: 14 });
});

test("the reported count matches what was actually sent", () => {
  const payload = buildToolResultPayload("Sampled.", demGrid(400));

  // A count the model cannot trust is worse than no count: it would reason about
  // a sampling density that never crossed the wire.
  expect(cellsOf(payload.data)).toHaveLength(payload.returned ?? Number.NaN);
  expect(payload.total).toBe(400);
});

test("a bare oversized array is trimmed in place", () => {
  const data = Array.from({ length: 500 }, (_, index) => ({ id: `overlay-${index}` }));
  const payload = buildToolResultPayload("500 overlays available.", data);

  expect(payload.truncated).toBe(true);
  expect(payload.total).toBe(500);
  expect(Array.isArray(payload.data)).toBe(true);
  expect(payload.data).toHaveLength(payload.returned ?? Number.NaN);
  expect(bytes(payload)).toBeLessThanOrEqual(MAX_TOOL_RESULT_DATA_BYTES);
});

test("an oversized payload with no collection is dropped rather than mangled", () => {
  const payload = buildToolResultPayload("Read a blob.", { note: "x".repeat(8_000) });

  // Half a string is not a smaller answer, it is a wrong one. The model is told
  // the payload was withheld so it re-reads something narrower.
  expect(payload.truncated).toBe(true);
  expect(payload.data).toBeUndefined();
  expect(payload.summary).toBe("Read a blob.");
});

test("a record whose non-collection keys already blow the budget is dropped, collection or not", () => {
  // The collection is trimmable but trimming it changes nothing: the sibling scalar
  // alone is over the cap, so emptying `samples` would still ship an oversized
  // payload, reported as trimmed to zero, which reads as "the grid was empty"
  // rather than "this did not fit".
  const payload = buildToolResultPayload("Read a profile.", {
    note: "x".repeat(8_000),
    samples: [{ elevation: 1_000 }, { elevation: 1_100 }],
  });

  expect(payload.truncated).toBe(true);
  expect(payload.data).toBeUndefined();
  expect(payload.returned).toBeUndefined();
  expect(payload.truncatedField).toBeUndefined();
  expect(payload.summary).toBe("Read a profile.");
});

test("every branch that returns data returns data within the cap", () => {
  // The cap is only a cap if it holds on every shape, so the bound is asserted
  // across all of them at once rather than one branch at a time.
  const shapes: unknown[] = [
    demGrid(400),
    Array.from({ length: 500 }, (_, index) => ({ id: `overlay-${index}` })),
    { note: "x".repeat(8_000) },
    { note: "x".repeat(8_000), samples: [{ elevation: 1_000 }] },
    { blob: "x".repeat(8_000), cells: Array.from({ length: 200 }, (_, index) => index) },
  ];

  for (const data of shapes) {
    const payload = buildToolResultPayload("Read.", data);
    if (payload.data !== undefined) {
      expect(bytes(payload)).toBeLessThanOrEqual(MAX_TOOL_RESULT_DATA_BYTES);
    }
  }
});

test("a tool that returns no data sends only its summary", () => {
  const payload = buildToolResultPayload("Map fitted to bounds.", undefined);

  expect(payload).toEqual({ summary: "Map fitted to bounds." });
});

test("trimming never mutates the caller's data", () => {
  const data = demGrid(400);
  buildToolResultPayload("Sampled.", data);

  expect(data.cells).toHaveLength(400);
});

/** cyclic builds a record that holds itself, which JSON refuses to serialize. */
const cyclic = (): Record<string, unknown> => {
  const record: Record<string, unknown> = { name: "loop" };
  record.self = record;

  return record;
};

test.each([
  ["a bigint", { count: 10n }],
  ["a cycle", cyclic()],
  [
    "a value whose toJSON throws",
    {
      toJSON: () => {
        throw new Error("not serializable");
      },
    },
  ],
  ["an oversized collection holding a bigint", { cells: Array.from({ length: 2_000 }, () => 1n) }],
])("data JSON refuses to serialize (%s) is dropped and reported, never thrown", (_label, data) => {
  // A tool's data is the tool's business and reaches here unvalidated. One that cannot cross
  // the wire is withheld like one that does not fit: the model is told so, and the run reads on.
  expect(buildToolResultPayload("Counted the cells.", data)).toEqual({
    summary: "Counted the cells.",
    truncated: true,
  });
});

test("data that is dropped leaves the state delta beside the summary", () => {
  expect(buildToolResultPayload("Counted.", { count: 10n }, { selection: "seg-a" })).toEqual({
    state: { selection: "seg-a" },
    summary: "Counted.",
    truncated: true,
  });
});

test.each([
  ["a function", () => 1],
  ["a symbol", Symbol("data")],
])("data JSON has no text for (%s) is sent as absent", (_label, data) => {
  expect(buildToolResultPayload("Done.", data)).toEqual({ summary: "Done." });
});
