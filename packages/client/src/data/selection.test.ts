import { describe, expect, it } from "vite-plus/test";

import {
  buildDocument,
  documentFor,
  type FieldTree,
  MountayaSelectionError,
  type Selected,
  type SelectionValue,
} from "../core/rules/selection.js";
import * as operations from "./operations.gen.js";
import type { DirectionsResult, TerrainSamplesResult } from "./schema.gen.js";
import * as trees from "./selection.gen.js";

type Method = (transport: unknown, input: unknown, options?: unknown) => Promise<unknown>;

/**
 * Every generated method and every generated tree, discovered rather than listed.
 *
 * Enumerating them by hand would make this suite pass for an operation added to the SDL and
 * never covered here, since the compiler cannot see a missing test case. Reading the modules
 * keeps coverage automatic, and treeByOperation is keyed by operation name so the pairing itself
 * is asserted rather than assumed.
 */
const methodByOperation = new Map<string, Method>(
  Object.entries(operations).filter(([name]) => name !== "bind") as [string, Method][],
);

const treeByOperation = new Map<string, FieldTree>(
  Object.entries(trees).map(([name, tree]) => [name.slice(0, -"Fields".length), tree as FieldTree]),
);

const OPERATION_NAMES = [...methodByOperation.keys()];

/**
 * The document a generated method sends.
 *
 * No export holds it (it is a string literal inside the method), so it is recovered by calling
 * the method with a transport that captures the body instead of sending it. That is the point:
 * the assertion is about what the method actually sends, not about a constant that happens to
 * sit beside it.
 *
 * A call sends the persisted-query hash and no document, so the miss is answered the way a
 * server that has never seen that hash answers it. That is the exchange every cold client
 * makes, and the registration it provokes is the request the document travels in.
 */
const documentSentBy = async (operation: string, select?: unknown): Promise<string> => {
  let sent = "";

  const notFound = new Response(
    JSON.stringify({
      errors: [
        { extensions: { code: "PERSISTED_QUERY_NOT_FOUND" }, message: "PersistedQueryNotFound" },
      ],
    }),
    { headers: { "Content-Type": "application/json" }, status: 200 },
  );

  const transport = {
    requestRaw: (request: { body: { query?: string } }) => {
      const { query } = request.body;
      if (query === undefined) {
        return Promise.resolve(notFound);
      }

      sent = query;

      return Promise.resolve(
        new Response(JSON.stringify({ data: { [operation]: {} } }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
      );
    },
  };

  const method = methodByOperation.get(operation);
  if (method === undefined) {
    throw new Error(`no generated method for ${operation}`);
  }

  await method(transport, {}, select === undefined ? undefined : { select });

  return sent;
};

describe("the default document", () => {
  it("has a tree for every operation and an operation for every tree", () => {
    expect([...treeByOperation.keys()].sort()).toStrictEqual([...OPERATION_NAMES].sort());
    expect(OPERATION_NAMES.length).toBeGreaterThan(0);
  });

  /**
   * The invariant that keeps the two printers honest.
   *
   * Rebuilding the FULL selection from the tree has to reproduce, byte for byte, the document
   * the generator wrote into the method. Nothing else in the suite sees a divergence: a tree
   * whose keys were reordered (by a formatter's key sorter, say) still prints valid GraphQL, and
   * every narrowed document would silently stop matching the un-narrowed one it is supposed to
   * be a subset of.
   */
  it.each(OPERATION_NAMES)("%s rebuilds from its tree byte for byte", async (name) => {
    const full = await documentSentBy(name);
    const tree = treeByOperation.get(name);
    if (tree === undefined) {
      throw new Error(`no selection tree for ${name}`);
    }

    // The input type is the one the document declares, recovered from the document itself
    // so this test cannot drift from the generator's spelling of it.
    const inputType = full.match(/\$input: ([^)]+)\)/)?.[1] ?? "";
    expect(inputType).not.toBe("");

    expect(buildDocument(name, inputType, tree, everything(tree))).toBe(full);
  });

  it("is returned verbatim rather than reprinted", () => {
    const sentinel = "query NotReallyAQuery { … }";

    expect(documentFor("matrix", "MatrixInput!", trees.matrixFields, sentinel, undefined)).toBe(
      sentinel,
    );
  });
});

describe("narrowing", () => {
  it("sends only what was asked for", async () => {
    const sent = await documentSentBy("directions", {
      routes: { distance: true, duration: true },
    });

    expect(sent).toBe(
      "query Directions($input: DirectionsInput!) {\n" +
        "  directions(input: $input) {\n" +
        "    routes {\n" +
        "      distance\n" +
        "      duration\n" +
        "    }\n" +
        "  }\n" +
        "}\n",
    );
  });

  it("drops the heavy fields the full selection carries", async () => {
    const sent = await documentSentBy("directions", { routes: { distance: true } });

    expect(sent).not.toContain("geometry");
    expect(sent).not.toContain("elevations");
    expect(sent).not.toContain("steps");
  });

  it("takes a whole subtree when a composite is true", async () => {
    const explicit = await documentSentBy("directions", {
      routes: {
        elevation: {
          altitude: { max: true, min: true },
          ascent: true,
          descent: true,
          gradient: { max: true, min: true },
        },
      },
    });
    const whole = await documentSentBy("directions", { routes: { elevation: true } });

    expect(whole).toBe(explicit);
  });

  /**
   * Two callers selecting the same fields must send the same bytes. The Data API caches
   * parsed documents by hash under automatic persisted queries, so a document whose field
   * order followed the caller's argument order would multiply cache entries for one
   * logical request.
   */
  it("orders fields by the tree, not by the caller", async () => {
    const forward = await documentSentBy("directions", {
      routes: { distance: true, duration: true, summary: true },
    });
    const reversed = await documentSentBy("directions", {
      routes: { summary: true, duration: true, distance: true },
    });

    expect(reversed).toBe(forward);
  });

  it("ignores a field explicitly set to undefined", async () => {
    const sent = await documentSentBy("matrix", { distances: undefined, durations: true });

    expect(sent).toContain("durations");
    expect(sent).not.toContain("distances");
  });
});

describe("a selection the schema cannot answer", () => {
  it("refuses an unknown field, and says what exists", () => {
    expect(() =>
      buildDocument("matrix", "MatrixInput!", trees.matrixFields, { distance: true }),
    ).toThrow(/unknown field "distance"; valid fields are: durations, distances/);
  });

  it("refuses a sub-selection on a leaf", () => {
    expect(() =>
      buildDocument("directions", "DirectionsInput!", trees.directionsFields, {
        routes: { geometry: { type: true } },
      }),
    ).toThrow(/"geometry" is a leaf/);
  });

  it("names the path it failed on, not just the field", () => {
    expect(() =>
      buildDocument("directions", "DirectionsInput!", trees.directionsFields, {
        routes: { elevations: true },
      }),
    ).toThrow(/directions\.routes: unknown field "elevations"/);
  });

  it("refuses an empty selection", () => {
    expect(() => buildDocument("matrix", "MatrixInput!", trees.matrixFields, {})).toThrow(
      MountayaSelectionError,
    );
  });

  it("refuses an empty sub-selection", () => {
    expect(() =>
      buildDocument("directions", "DirectionsInput!", trees.directionsFields, { routes: {} }),
    ).toThrow(/directions\.routes: a selection must name at least one field/);
  });
});

/**
 * The type-level half. These assertions compile or they do not; nothing runs.
 *
 * They exist because the runtime narrowing is only half the feature: a caller who selects two
 * fields and can still read a third off the result has been told a lie by the types, and would
 * find out at runtime with an `undefined`.
 */
/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

describe("the narrowed type", () => {
  it("keeps only what was selected, through arrays", () => {
    type Narrow = Selected<DirectionsResult, { routes: { distance: true; duration: true } }>;
    type Route = Narrow["routes"][number];

    const value: Narrow = { routes: [{ distance: 1, duration: 2 }] };

    expect(value.routes[0]?.distance).toBe(1);

    // The positive control: a narrow that kept NOTHING would refute every field below while
    // reading exactly like one that kept the right two.
    held<"distance" extends keyof Route ? true : false>(true);
    held<"duration" extends keyof Route ? true : false>(true);

    // And geometry was not selected, so it is not on the result. Written as a probe rather
    // than a suppressed property access: a suppression says only that the next line does not
    // compile, which is also what a typo in the property name would say.
    refuted<"geometry" extends keyof Route ? true : false>(false);
  });

  it("treats the GeoJSON scalar as a leaf", () => {
    // `geometry` is a GeoJSON object in the result type and a leaf in the tree. Selecting
    // it with `true` keeps its full type; a tree derived from the result type would have
    // offered to recurse into `coordinates`, which the server cannot answer.
    type Narrow = Selected<DirectionsResult, { routes: { geometry: true } }>;

    const value: Narrow = { routes: [{ geometry: { coordinates: [], type: "LineString" } }] };

    expect(value.routes[0]?.geometry.type).toBe("LineString");
  });

  it("recurses through a nested object", () => {
    type Narrow = Selected<TerrainSamplesResult, { count: true; samples: { elevation: true } }>;
    type Sample = Narrow["samples"][number];

    const value: Narrow = { count: 1, samples: [{ elevation: 1200 }] };

    expect(value.samples[0]?.elevation).toBe(1200);

    held<"elevation" extends keyof Sample ? true : false>(true);

    // aspect was not selected, so recursing into a nested object did not quietly widen it back.
    refuted<"aspect" extends keyof Sample ? true : false>(false);
  });

  it("rejects a field the operation does not have", () => {
    // The tree is the operation's own, so a field belonging to a DIFFERENT operation is not a
    // selectable key here, which is what makes a selection fail at the call site rather than at
    // the server. The pair is a near-miss on purpose: `distances` is one of matrix's fields and
    // `distance` is not, so this catches a tree that admitted any string as well as one that was
    // empty. Without the positive control, an empty tree would refute the singular for the wrong
    // reason and report the checking as working.
    held<"distances" extends keyof trees.MatrixSelection ? true : false>(true);
    refuted<"distance" extends keyof trees.MatrixSelection ? true : false>(false);
  });
});

/**
 * everything returns the selection that names every field in a tree, the explicit spelling of
 * the default. The round-trip test uses it rather than `undefined` so that the printer's
 * selection-walking path is what gets compared against the committed document, not its
 * take-everything shortcut.
 */
const everything = (tree: FieldTree): SelectionValue =>
  Object.fromEntries(
    Object.entries(tree).map(([name, node]) => [name, node === true ? true : everything(node)]),
  );
