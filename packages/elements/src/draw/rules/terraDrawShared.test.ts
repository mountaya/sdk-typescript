import type { Position } from "geojson";
import type { GeoJSONStoreGeometries, TerraDraw, TerraDrawEventListeners } from "terra-draw";
import { afterEach, describe, expect, expectTypeOf, test, vi } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import {
  applyHeldWrite,
  copyPositions,
  drawIdStrategy,
  isProgrammaticChange,
  updateDrawGeometry,
} from "./terraDrawShared.js";

/** uuidV4 is the shape of a version 4 UUID: the version nibble 4, the variant bits 10. */
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** refuted compiles only when the probe it is handed reads `false`. */
const refuted = <T extends false>(_probe: T): void => {};

describe("drawIdStrategy", () => {
  test("mints a drawn shape's id on a page with no crypto.randomUUID", () => {
    // A browser exposes `crypto.randomUUID` in a secure context only, so a studio served over
    // plain HTTP from anything but localhost has `crypto` and no generator. TerraDraw asks for an
    // id the moment a user draws a point, a line, a box or a zone, and an unguarded call throws a
    // TypeError out of its pointer handler.
    const runtime = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: runtime.getRandomValues.bind(runtime) });

    const first = drawIdStrategy.getId();
    const second = drawIdStrategy.getId();

    expect(first).toMatch(uuidV4);
    expect(second).toMatch(uuidV4);
    expect(second).not.toBe(first);
  });

  test("admits the caller's own ids, a string or a number, and nothing else", () => {
    // A seeded shape lives under the id its host gave it, and TerraDraw refuses everything but a
    // version 4 UUID unless its strategy says otherwise.
    expect(drawIdStrategy.isValidId("segment-1")).toBe(true);
    expect(drawIdStrategy.isValidId(7)).toBe(true);
    expect(drawIdStrategy.isValidId(undefined as never)).toBe(false);
  });
});

describe("isProgrammaticChange", () => {
  test("reads a store-API write, which TerraDraw tags with an api origin, as programmatic", () => {
    expect(isProgrammaticChange({ origin: "api" })).toBe(true);
    expect(isProgrammaticChange({ origin: "api", target: "geometry" })).toBe(true);
  });

  test("reads a change with no origin, or no context at all, as interactive", () => {
    expect(isProgrammaticChange(undefined)).toBe(false);
    expect(isProgrammaticChange({})).toBe(false);
    expect(isProgrammaticChange({ target: "properties" })).toBe(false);
  });

  test("reads a null context, which only a JavaScript caller can pass, as interactive", () => {
    // The type has no null, so this is a value the compiler never sees. Read with `in`, it
    // throws a TypeError from a listener of every change the engine hears.
    expect(isProgrammaticChange(null as never)).toBe(false);
  });

  test.each([
    ["a string", "api"],
    ["a number", 1],
    ["a boolean", true],
    ["a symbol", Symbol("api")],
    ["a bigint", 1n],
  ])(
    "reads %s for a context, which only a JavaScript caller can pass, as interactive",
    (_kind, context) => {
      // `in` throws on every primitive, as it does on null.
      expect(isProgrammaticChange(context as never)).toBe(false);
    },
  );

  test("takes the context TerraDraw hands a change listener, and nothing wider", () => {
    // The library types the context through its listener table, so a handler written against
    // that table can pass it straight on and a value that is no change context does not compile.
    type ChangeContext = Parameters<TerraDrawEventListeners["change"]>[2];

    expectTypeOf(isProgrammaticChange).parameter(0).toEqualTypeOf<ChangeContext>();
    refuted<unknown extends Parameters<typeof isProgrammaticChange>[0] ? true : false>(false);
  });
});

/** A TerraDraw whose geometry write throws what a case hands it, and holds nothing else. */
const drawThatThrows = (thrown: unknown): TerraDraw => {
  const draw: Pick<TerraDraw, "updateFeatureGeometry"> = {
    updateFeatureGeometry: () => {
      throw thrown;
    },
  };

  return draw as TerraDraw;
};

describe("updateDrawGeometry", () => {
  const subject = { engine: "TestEngine", shape: "line" };
  const geometry: GeoJSONStoreGeometries = { coordinates: [0, 0], type: "Point" };
  const write = (thrown: unknown) => () =>
    updateDrawGeometry(drawThatThrows(thrown), "shape-1", geometry, subject);

  test("states the library's verdict on a geometry as this package's refusal, with its cause", () => {
    const verdict = new Error("Feature validation failed: Feature has invalid coordinates");

    expect(write(verdict)).toThrow(MountayaElementsError);
    expect(write(verdict)).toThrow(
      "TestEngine: TerraDraw refuses the line (Feature has invalid coordinates).",
    );
    expect(write(verdict)).toThrow(expect.objectContaining({ cause: verdict }));
  });

  test("rethrows an error that is no verdict as it came, never as a refusal", () => {
    // The write fires its `change` synchronously, so a listener of the engine's draft throws
    // through here. Wrapped, a host's own fault would read as a shape the library refused.
    const listenersFault = new TypeError("a draft listener's own fault");
    const missing = new Error("No feature with id shape-1 present in store");

    for (const thrown of [listenersFault, missing]) {
      let caught: unknown;
      try {
        write(thrown)();
      } catch (error) {
        caught = error;
      }

      expect(caught).toBe(thrown);
      expect(caught).not.toBeInstanceOf(MountayaElementsError);
    }
  });

  test("rethrows what is no Error as it came", () => {
    expect(write("Feature validation failed: a string, which states no verdict")).toThrow(
      "Feature validation failed: a string, which states no verdict",
    );
    expect(write("thrown as text")).not.toThrow(MountayaElementsError);
  });
});

describe("applyHeldWrite", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("runs the write, and reports nothing for one that lands", () => {
    const surfaced: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });
    const write = vi.fn();

    applyHeldWrite(write);

    expect(write).toHaveBeenCalledTimes(1);
    expect(surfaced).toEqual([]);
  });

  test("never throws, and hands a refusal to the runtime on a microtask", () => {
    const surfaced: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });
    const refusal = new MountayaElementsError("TestEngine: TerraDraw refuses the line.");

    expect(() =>
      applyHeldWrite(() => {
        throw refusal;
      }),
    ).not.toThrow();

    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(refusal);
  });
});

describe("copyPositions", () => {
  test("answers the same positions in a list of the caller's own", () => {
    const held: Position[] = [
      [6, 45],
      [7, 46, 1200],
    ];

    const copy = copyPositions(held);

    expect(copy).toEqual(held);
    expect(copy).not.toBe(held);
  });

  test("copies each position, so a change to one reaches nothing the engine holds", () => {
    const held: Position[] = [
      [6, 45],
      [7, 46],
    ];

    const copy = copyPositions(held);
    copy.push([99, 99]);
    copy[0]?.fill(0);

    expect(held).toEqual([
      [6, 45],
      [7, 46],
    ]);
  });
});
