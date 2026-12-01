import { describe, expect, it } from "vite-plus/test";

import { MountayaError } from "./errors.js";
import {
  buildDocument,
  documentFor,
  type FieldTree,
  MountayaSelectionError,
  type SelectionValue,
} from "./selection.js";

/**
 * The printer behind `select`, exercised directly against a hand-written tree.
 *
 * `data/selection.test.ts` runs the same printer over every generated tree, which is the
 * right shape for asking whether the catalog and the printer agree. It is the wrong shape
 * for asking what the printer does: a generated tree changes whenever the SDL does, so a
 * failure there names an operation rather than a rule, and a rule with no test of its own
 * survives only as long as some operation happens to exercise it.
 *
 * The parity of a rebuilt full selection with the generated document, byte for byte, stays
 * there for the same reason inverted: it needs the generated documents, and a regeneration is
 * what changes them. It is not repeated here.
 */

/**
 * A tree in the shape the generator emits, written by hand so the fixture is the constant
 * and the printer is the subject.
 *
 * Its keys are deliberately not alphabetical. Key order in a generated tree is the SDL's
 * field order and it is load-bearing: a tree sorted on the way past would still print
 * valid GraphQL, and every document would quietly stop matching the one the generator
 * prints. The ordering test below is what would notice.
 */
const sampleTree: FieldTree = {
  summary: true,
  totals: { duration: true, distance: true },
  segments: { mode: true, elevation: { min: true, max: true } },
};

/** The document `sampleTree` prints when every field is selected. */
const EVERYTHING =
  "query Route($input: RouteInput!) {\n" +
  "  route(input: $input) {\n" +
  "    summary\n" +
  "    totals {\n" +
  "      duration\n" +
  "      distance\n" +
  "    }\n" +
  "    segments {\n" +
  "      mode\n" +
  "      elevation {\n" +
  "        min\n" +
  "        max\n" +
  "      }\n" +
  "    }\n" +
  "  }\n" +
  "}\n";

/** Prints a selection against `sampleTree`, so the tests read as selection in, document out. */
const print = (selection: SelectionValue): string =>
  buildDocument("route", "RouteInput!", sampleTree, selection);

describe("documentFor", () => {
  it("returns the generated document verbatim when nothing was selected", () => {
    // Not "prints an equivalent document": returns those exact bytes. Every un-narrowed
    // call takes this path, so reprinting it would put a second printer between the catalog
    // and the wire, free to drift from it. The sentinel is not even valid GraphQL, which is
    // what makes the assertion about passthrough rather than about agreement.
    const sentinel = "not a document at all";

    expect(documentFor("route", "RouteInput!", sampleTree, sentinel, undefined)).toBe(sentinel);
  });

  it("prints from the tree as soon as a selection is present", () => {
    // The full document is still passed in, and is the thing NOT used: a narrowed call must
    // not be able to fall back to the full selection it was written to avoid.
    const sentinel = "not a document at all";
    const narrowed = documentFor("route", "RouteInput!", sampleTree, sentinel, { summary: true });

    expect(narrowed).not.toBe(sentinel);
    expect(narrowed).toBe(print({ summary: true }));
  });

  it("treats an empty selection as a selection, not as an omission", () => {
    // `{}` and `undefined` are one keystroke apart and mean opposite things. Reading `{}`
    // as "nothing was asked for" would send the full document (the heaviest possible
    // answer) to a caller who was trying to ask for less.
    expect(() => documentFor("route", "RouteInput!", sampleTree, EVERYTHING, {})).toThrow(
      MountayaSelectionError,
    );
  });

  it("prints the new document after a selection is edited between calls", () => {
    // `readonly` stops a caller writing to a selection it typed, and nothing more: a selection
    // built from a config object, or held in a variable typed mutable, is edited in place all the
    // same. A memo keyed by the object would answer the edited selection with the document
    // printed before the edit, and the call would ask the server for fields nobody wants.
    const selection: { summary?: true; totals?: true } = { summary: true };

    const first = documentFor("route", "RouteInput!", sampleTree, EVERYTHING, selection);
    selection.totals = true;
    const second = documentFor("route", "RouteInput!", sampleTree, EVERYTHING, selection);

    expect(first).not.toContain("totals");
    expect(second).toBe(print({ summary: true, totals: true }));
  });

  it("prints a selection once per content, however many objects spell it", () => {
    // The memo, observed through a getter: every read of `summary` is counted. A print reads it
    // while checking the selection and again while printing; a memo hit reads it once, to spell
    // the key. So the second call, a fresh object with the same content, is a hit.
    let reads = 0;
    const counted = (): SelectionValue => ({
      get summary() {
        reads += 1;

        return true as const;
      },
    });
    // A tree of its own, so no earlier test's print is in the memo for it.
    const tree: FieldTree = { ...sampleTree };

    const first = documentFor("route", "RouteInput!", tree, EVERYTHING, counted());
    const afterPrint = reads;
    const second = documentFor("route", "RouteInput!", tree, EVERYTHING, counted());

    expect(second).toBe(first);
    expect(reads - afterPrint).toBe(1);
    expect(afterPrint).toBeGreaterThan(1);
  });

  it("keeps the documents of two trees apart under one operation name", () => {
    // The document is a function of the tree as well as of the selection. Two trees answering
    // to one name happen wherever trees are built at runtime, as the conformance fixtures build
    // them, and a memo keyed on the name alone would answer one with the other's document.
    const other: FieldTree = { summary: { text: true } };

    expect(documentFor("route", "RouteInput!", sampleTree, EVERYTHING, { summary: true })).toBe(
      print({ summary: true }),
    );
    expect(documentFor("route", "RouteInput!", other, EVERYTHING, { summary: true })).toContain(
      "summary {\n      text\n    }",
    );
  });

  it("keeps one selection's documents apart for two operations", () => {
    // One selection object can be passed to two operations whose trees both accept it: a
    // caller narrowing `directions` and `analyzeGeometry` to the same analysis fields does
    // exactly this. Memoising on the selection alone would serve the first operation's
    // document to the second, and the server would answer for the wrong field.
    const selection = { summary: true } as const;

    expect(documentFor("route", "RouteInput!", sampleTree, EVERYTHING, selection)).toContain(
      "route(input: $input)",
    );
    expect(documentFor("legs", "LegsInput!", sampleTree, EVERYTHING, selection)).toContain(
      "legs(input: $input)",
    );
  });

  it("keeps a bounded number of documents per tree, and prints the oldest again once past it", () => {
    // A selection built at runtime can spell any number of contents, and a memo with no bound
    // keeps every document it ever printed. `bound` is the memo's own, in selection.ts.
    const bound = 256;
    const fields = Array.from({ length: 9 }, (_, bit) => `f${bit}`);
    const tree: FieldTree = Object.fromEntries(fields.map((field) => [field, true as const]));
    let reads = 0;
    // The fields whose bits are set in `n`, each read through a getter that counts the read.
    const counted = (n: number): SelectionValue =>
      Object.defineProperties(
        {},
        Object.fromEntries(
          fields
            .filter((_, bit) => ((n >> bit) & 1) === 1)
            .map((field) => [
              field,
              {
                enumerable: true,
                get: () => {
                  reads += 1;

                  return true;
                },
              },
            ]),
        ),
      );

    for (let n = 1; n <= bound + 1; n += 1) {
      documentFor("pick", "PickInput!", tree, EVERYTHING, counted(n));
    }

    // The newest is answered from the memo: spelling its key reads each of its two fields once.
    reads = 0;
    documentFor("pick", "PickInput!", tree, EVERYTHING, counted(bound + 1));
    expect(reads).toBe(2);

    // The oldest was let go to make room, so it is printed again, which reads its field more than
    // the key alone does.
    reads = 0;
    documentFor("pick", "PickInput!", tree, EVERYTHING, counted(1));
    expect(reads).toBeGreaterThan(1);
  });

  it.each([
    ["on a leaf", "summary"],
    ["under a composite", "totals"],
  ] as const)("refuses a selection that holds itself %s, as the printer does", (_where, field) => {
    // The key is spelled along the tree, as the document is printed, so the tree's depth bounds
    // both walks. Spelled from the selection alone, a selection that holds itself would recurse
    // until the stack gave out, and throw a RangeError outside the family a caller catches.
    const cyclic: Record<string, unknown> = {};
    cyclic[field] = cyclic;

    expect(() => documentFor("route", "RouteInput!", sampleTree, EVERYTHING, cyclic)).toThrow(
      MountayaSelectionError,
    );
  });

  it("refuses a selection nested deeper than the tree, however deep, as the printer does", () => {
    // A selection parsed from a model's answer nests as deep as the answer does.
    let deep: SelectionValue = { min: true };
    for (let level = 0; level < 200_000; level += 1) {
      deep = { segments: deep };
    }

    expect(() => documentFor("route", "RouteInput!", sampleTree, EVERYTHING, deep)).toThrow(
      MountayaSelectionError,
    );
  });

  it("throws for an invalid selection on every call, not only the first", () => {
    // A memo that stored the successful print and nothing else would be fine; one that
    // stored an entry before printing would let a selection naming a field the schema does
    // not have fail once and then succeed with whatever was left behind.
    const selection = { nope: true } as const;

    expect(() => documentFor("route", "RouteInput!", sampleTree, EVERYTHING, selection)).toThrow(
      MountayaSelectionError,
    );
    expect(() => documentFor("route", "RouteInput!", sampleTree, EVERYTHING, selection)).toThrow(
      MountayaSelectionError,
    );
  });
});

describe("buildDocument", () => {
  it("prints a nested selection at the depth the tree has it", () => {
    expect(print({ totals: { distance: true } })).toBe(
      "query Route($input: RouteInput!) {\n" +
        "  route(input: $input) {\n" +
        "    totals {\n" +
        "      distance\n" +
        "    }\n" +
        "  }\n" +
        "}\n",
    );
  });

  it("prints a leaf on its own, with no selection set", () => {
    // A leaf with braces after it is a GraphQL validation error, so this is the difference
    // between a document the server answers and one it refuses.
    expect(print({ summary: true })).toBe(
      "query Route($input: RouteInput!) {\n" +
        "  route(input: $input) {\n" +
        "    summary\n" +
        "  }\n" +
        "}\n",
    );
  });

  it("descends as far as the selection goes and no further", () => {
    expect(print({ segments: { elevation: { max: true } } })).toBe(
      "query Route($input: RouteInput!) {\n" +
        "  route(input: $input) {\n" +
        "    segments {\n" +
        "      elevation {\n" +
        "        max\n" +
        "      }\n" +
        "    }\n" +
        "  }\n" +
        "}\n",
    );
  });

  it("orders fields by the tree, whatever order the caller listed them in", () => {
    // Two callers asking for the same fields have to send the same bytes: the Data API
    // caches parsed documents by hash under automatic persisted queries, and a document
    // ordered by the caller's argument order would multiply cache entries for one logical
    // request.
    //
    // The second selection is assembled rather than written as a literal on purpose. As a
    // literal it is one key-sorting formatter pass away from being identical to the first,
    // at which point this test passes without comparing anything.
    const listed: SelectionValue = { summary: true, totals: true, segments: true };
    const reversed: SelectionValue = Object.fromEntries(Object.entries(listed).reverse());

    expect(Object.keys(reversed)).toEqual(["segments", "totals", "summary"]);
    expect(print(reversed)).toBe(print(listed));
    expect(print(reversed)).toBe(EVERYTHING);
  });

  it("takes the whole subtree when a composite is true", () => {
    // `true` on a composite is the short spelling of naming every field beneath it, at
    // every depth. A caller who wants a whole object should not have to restate its shape,
    // and the restatement is what would go stale when the SDL grows a field.
    expect(print({ totals: true })).toBe(print({ totals: { duration: true, distance: true } }));
    expect(print({ segments: true })).toBe(
      print({ segments: { mode: true, elevation: { min: true, max: true } } }),
    );
  });

  it("skips a member that is undefined rather than requesting it", () => {
    // A selection assembled from optional configuration is written `totals: flag ? true :
    // undefined`, so the key is present and the value is not. Reading presence as the
    // signal would request every optional field, which is the opposite of what `select` is
    // for.
    expect(print({ summary: true, totals: undefined })).toBe(print({ summary: true }));
  });

  it("skips an undefined member even when the tree has no such field", () => {
    // The undefined check comes before the field lookup, so an absent optional cannot be
    // reported as a typo. What is left is a selection that names nothing, and it fails as
    // exactly that.
    expect(() => print({ nowhere: undefined })).toThrow(
      /^route: a selection must name at least one field$/,
    );
  });
});

describe("a selection the tree cannot answer", () => {
  it("refuses an unknown field and names the ones that exist", () => {
    // Thrown before the request leaves, which is the only place the valid fields are still
    // known. The server's answer to the same mistake is a GraphQL validation error one
    // round trip later, naming the type rather than the selection.
    expect(() => print({ elevation: true })).toThrow(
      'route: unknown field "elevation"; valid fields are: summary, totals, segments',
    );
  });

  it("names the path it failed on, not just the field", () => {
    // `ascent` is a plausible field of several objects here. Without the path, the message
    // says a field is unknown without saying unknown to what.
    expect(() => print({ totals: { ascent: true } })).toThrow(
      'route.totals: unknown field "ascent"; valid fields are: duration, distance',
    );
  });

  it("refuses a sub-selection on a leaf", () => {
    // The leaf-ness comes from the tree rather than from the result type, which is the
    // whole reason the tree is what a selection is derived from: a GeoJSON leaf is an
    // object to TypeScript and a scalar to the server.
    expect(() => print({ summary: { text: true } })).toThrow(
      'route: field "summary" is a leaf and takes no sub-selection',
    );
  });

  it("refuses a selection that names nothing", () => {
    // An empty selection set is a syntax error in GraphQL, so the alternative to throwing
    // is sending a document the server cannot parse.
    expect(() => print({})).toThrow(/^route: a selection must name at least one field$/);
  });

  it("refuses an empty sub-selection, naming the composite it was empty at", () => {
    expect(() => print({ totals: {} })).toThrow(
      /^route\.totals: a selection must name at least one field$/,
    );
  });

  it("throws an error a caller catching the family will catch", () => {
    // Every failure here is a bug in the calling program rather than a platform failure,
    // and it still belongs to the one base class, because the code that catches around a
    // call catches `MountayaError` and would otherwise let this one through as unrelated.
    expect(() => print({})).toThrow(MountayaSelectionError);
    expect(() => print({})).toThrow(MountayaError);

    // And it says which one it is when it is logged rather than caught: the class declares its
    // own `name` as a literal, as every class of the family does, and without it the error would
    // print as "MountayaError".
    let reported = "";
    try {
      print({});
    } catch (error: unknown) {
      reported = error instanceof Error ? error.name : "";
    }

    expect(reported).toBe("MountayaSelectionError");
  });
});

describe("a selection built at runtime that is no selection", () => {
  /** Prints `selection` through the memoised path a Data API call takes. */
  const select = (selection: unknown): string =>
    documentFor("route", "RouteInput!", sampleTree, EVERYTHING, selection);

  it.each([
    ["null at the root", null, "route: a selection is an object naming fields"],
    ["an array at the root", ["summary"], "route: a selection is an object naming fields"],
    ["a string at the root", "summary", "route: a selection is an object naming fields"],
    [
      "null under a composite",
      { totals: null },
      "route.totals is null; select a field with true, or leave it out",
    ],
    [
      "false on a leaf",
      { summary: false },
      "route.summary is false; select a field with true, or leave it out",
    ],
    [
      "false on a composite",
      { totals: false },
      "route.totals is false; select a field with true, or leave it out",
    ],
    [
      "a number on a leaf",
      { totals: { duration: 1 } },
      "route.totals.duration is 1; select a field with true, or leave it out",
    ],
  ])("refuses %s with a selection error naming the path", (_label, selection, message) => {
    expect(() => select(selection)).toThrow(MountayaSelectionError);
    expect(() => select(selection)).toThrow(message);
  });

  it("names the valid fields when the root is no object", () => {
    expect(() => select(null)).toThrow("valid fields are: summary, totals, segments");
  });

  it("refuses a name every object inherits, rather than dropping it", () => {
    // `tree.toString` is Object.prototype's, so a lookup that is not an own member reads it as
    // a field and the printer, walking the tree's own members, never prints it.
    expect(() => select({ summary: true, toString: true })).toThrow(
      'route: unknown field "toString"',
    );
  });
});
