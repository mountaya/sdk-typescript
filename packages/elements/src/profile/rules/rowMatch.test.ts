import { describe, expect, it } from "vite-plus/test";

import { rowAt, rowStandsFor } from "./rowMatch.js";

const ROWS = [
  { from: 0, id: "s1", to: 500 },
  { from: 500, id: "group:g1", memberIds: ["s2", "s3"], to: 1200 },
  { from: 1200, id: "s4", to: 1800 },
];

describe("rowStandsFor", () => {
  it("answers to the row's own id and to every member it stands for", () => {
    expect(rowStandsFor(ROWS[0] ?? { id: "" }, "s1")).toBe(true);
    expect(rowStandsFor(ROWS[1] ?? { id: "" }, "s3")).toBe(true);
    expect(rowStandsFor(ROWS[1] ?? { id: "" }, "group:g1")).toBe(true);
  });

  it("answers to nothing else, and never to no id", () => {
    expect(rowStandsFor(ROWS[1] ?? { id: "" }, "s4")).toBe(false);
    expect(rowStandsFor(ROWS[0] ?? { id: "" }, null)).toBe(false);
    expect(rowStandsFor(ROWS[0] ?? { id: "" }, undefined)).toBe(false);
  });
});

describe("rowAt", () => {
  it("answers the row as given, the later of two at the meter they share", () => {
    expect(rowAt(ROWS, 500)).toBe(ROWS[1]);
    expect(rowAt(ROWS, 499)).toBe(ROWS[0]);
  });

  it("keeps the last row at the itinerary's end, and answers none past it", () => {
    expect(rowAt(ROWS, 1800)).toBe(ROWS[2]);
    expect(rowAt(ROWS, 1801)).toBeNull();
  });

  it("never answers a row of no length", () => {
    const rows = [
      { from: 0, id: "s1", to: 500 },
      { from: 500, id: "transfer", to: 500 },
      { from: 500, id: "s2", to: 900 },
    ];

    expect(rowAt(rows, 500)?.id).toBe("s2");
  });
});
