import { describe, expect, it } from "vite-plus/test";

import { type NullableMask, withAbsentNulls } from "./nullMask.js";

/** `value` frozen at every depth, so a write anywhere inside it throws in strict mode. */
const deepFrozen = <T>(value: T): T => {
  if (typeof value === "object" && value !== null) {
    for (const member of Object.values(value)) {
      deepFrozen(member);
    }

    Object.freeze(value);
  }

  return value;
};

describe("withAbsentNulls", () => {
  it("writes null at a member the mask marks, left out, and keeps one the value states", () => {
    const mask: NullableMask = { base_url: true, model: true };

    expect(withAbsentNulls({ model: "m" }, mask)).toEqual({ base_url: null, model: "m" });
    expect(withAbsentNulls({ base_url: "https://a.test", model: null }, mask)).toEqual({
      base_url: "https://a.test",
      model: null,
    });
  });

  it("reads each element of a list, and a member that is nullable and holds a mask of its own", () => {
    const step: NullableMask = { exit_number: true };
    const mask: NullableMask = { segments: [{ steps: [true, [step]] }] };
    const answer = { segments: [{ id: "a" }, { id: "b", steps: [{ from_index: 0 }] }] };

    expect(withAbsentNulls(answer, mask)).toEqual({
      segments: [
        { id: "a", steps: null },
        { id: "b", steps: [{ exit_number: null, from_index: 0 }] },
      ],
    });
  });

  it("reads an object of a union by its own variant's mask, and one the build does not know as it arrived", () => {
    const mask: NullableMask = [
      "object",
      { itinerary: { description: true }, zone: { name: true } },
    ];

    expect(withAbsentNulls({ object: "itinerary" }, mask)).toEqual({
      description: null,
      object: "itinerary",
    });
    expect(withAbsentNulls({ object: "zone" }, mask)).toEqual({ name: null, object: "zone" });
    expect(withAbsentNulls({ object: "collection" }, mask)).toEqual({ object: "collection" });
    expect(withAbsentNulls({ object: "toString" }, mask)).toEqual({ object: "toString" });
  });

  it("leaves a value whose shape differs from its mask as it arrived", () => {
    const mask: NullableMask = { members: [{ name: true }] };

    expect(withAbsentNulls("text", mask)).toBe("text");
    expect(withAbsentNulls(null, mask)).toBeNull();
    expect(withAbsentNulls({ members: "none" }, mask)).toEqual({ members: "none" });
    expect(withAbsentNulls([{}], mask)).toEqual([{}]);
    expect(withAbsentNulls({ a: 1 }, undefined)).toEqual({ a: 1 });
  });

  it("never writes to the value, copying only the objects and lists above a member it writes", () => {
    const mask: NullableMask = { place: { note: true }, segments: [{ steps: true }] };
    const place = { name: "Hut" };
    const kept = { id: "a", steps: [] };
    const value = deepFrozen({ place, segments: [kept, { id: "b" }], untouched: { id: "c" } });

    const written = withAbsentNulls(value, mask) as typeof value;

    expect(written).toEqual({
      place: { name: "Hut", note: null },
      segments: [kept, { id: "b", steps: null }],
      untouched: { id: "c" },
    });
    expect(written).not.toBe(value);
    expect(written.place).not.toBe(place);
    expect(written.segments[0]).toBe(kept);
    expect(written.untouched).toBe(value.untouched);
    expect(value.place).toEqual({ name: "Hut" });
  });

  it("answers a value that leaves out no member its mask marks as itself", () => {
    const mask: NullableMask = { place: { note: true }, segments: [{ steps: true }] };
    const value = deepFrozen({ place: { note: null }, segments: [{ steps: [] }] });

    expect(withAbsentNulls(value, mask)).toBe(value);
  });
});
