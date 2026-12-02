import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { CARVE_OUTS, OUTSIDE_THE_CONVENTION, runLint } from "./lint-file-structure.mjs";

/**
 * A positive control per rule.
 *
 * The gate's own output is an empty list, and an empty list is what a scan that matched nothing
 * also produces. That failure mode is the expensive one: the rule reports a clean tree, nobody
 * looks again, and the convention decays underneath a green check. So every rule is shown a file
 * that breaks it and asked to say so by name.
 *
 * Run against a fixture tree in a temporary directory rather than against `packages/`, because
 * the real tree conforms — which is the point of the gate and makes it useless as a subject.
 */

/**
 * Builds a package-shaped fixture: a manifest publishing one entry, and whatever files a case
 * needs. `runLint(root)` takes a PACKAGE directory, so the fixture is one package.
 */
const fixture = (files) => {
  const root = mkdtempSync(join(tmpdir(), "mtya-layout-"));

  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      exports: { ".": { "@mountaya/source": "./src/index.ts" } },
      name: "@mountaya/fixture",
    }),
  );

  for (const [path, body] of Object.entries({ "src/index.ts": "export {};\n", ...files })) {
    const full = join(root, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, body);
  }

  return root;
};

/** The rules reported for a fixture, by name. */
const rulesFor = (files) => runLint(fixture(files)).map(({ rule }) => rule);

describe("lint-file-structure", () => {
  it("passes a tree that conforms", () => {
    // The floor. Every case below asserts that a rule FIRED, and a gate that fired on everything
    // would satisfy all of them while being useless.
    expect(
      rulesFor({
        "src/itinerary/components/SegmentRow.tsx": "export const SegmentRow = () => null;\n",
        "src/itinerary/components/SegmentRow.test.tsx": "export {};\n",
        "src/itinerary/rules/segmentChain.ts": "export const chain = 1;\n",
      }),
    ).toEqual([]);
  });

  it("names a file that is in no kind directory", () => {
    expect(rulesFor({ "src/itinerary/segmentChain.ts": "export const chain = 1;\n" })).toEqual([
      "kind-directory",
    ]);
  });

  it("names a barrel nothing publishes", () => {
    expect(rulesFor({ "src/itinerary/index.ts": "export {};\n" })).toEqual(["barrel-is-published"]);
  });

  it("names a directory that holds no file, at any depth", () => {
    // A file-driven walk cannot see a directory with no file in it, so this rule has a walk of
    // its own, and a directory of empty directories is as empty as the ones it holds.
    const root = fixture({});
    mkdirSync(join(root, "src", "itinerary", "rules"), { recursive: true });
    mkdirSync(join(root, "test"), { recursive: true });

    // A violation names its file from the repository, so each path is read from the
    // fixture's own directory on.
    const within = (file) =>
      file.slice(file.lastIndexOf(basename(root)) + basename(root).length + 1);

    expect(
      runLint(root)
        .map(({ file, rule }) => `${rule} ${within(file)}`)
        .sort(),
    ).toEqual([
      "no-empty-directory src/itinerary/",
      "no-empty-directory src/itinerary/rules/",
      "no-empty-directory test/",
    ]);
  });

  it("holds a package's shared test helpers to a flat directory of camelCase modules", () => {
    // `test/` is where a helper several domains share lives. A tree under it is a second
    // source tree no kind rule reaches, a suite there is one no reader of its subject finds,
    // and a helper is a module of functions whatever its extension.
    expect(rulesFor({ "test/renderHelpers.tsx": "export {};\n" })).toEqual([]);
    expect(rulesFor({ "test/itinerary/renderHelpers.tsx": "export {};\n" })).toEqual([
      "flat-test-helpers",
    ]);
    expect(rulesFor({ "test/segmentChain.test.ts": "export {};\n" })).toEqual([
      "test-beside-subject",
    ]);
    expect(rulesFor({ "test/RenderHelpers.tsx": "export {};\n" })).toEqual(["helper-camel-case"]);
  });

  it("reads a module under a package's own `scripts/` as it reads a shared helper", () => {
    // A package keeps its generators there as JavaScript. A TypeScript module added to the
    // directory is hand-written source, and is held to the helper rules: no other reaches it.
    expect(rulesFor({ "scripts/GenerateGlyphs.ts": "export {};\n" })).toEqual([
      "helper-camel-case",
    ]);
    expect(rulesFor({ "scripts/lib/glyphs.ts": "export {};\n" })).toEqual(["flat-test-helpers"]);
    expect(rulesFor({ "scripts/generateGlyphs.ts": "export {};\n" })).toEqual([]);
  });

  it("names a directory of a package that holds TypeScript and that no rule reads", () => {
    // The walk reads `src/`, `test/` and `scripts/`. A module in any other directory of a
    // package is held to nothing, so the directory is named unless the record says, by a
    // sentence, why the convention leaves it alone.
    expect(rulesFor({ "fixtures/replay/itinerary.ts": "export {};\n" })).toEqual([
      "outside-the-convention",
    ]);
    expect(rulesFor({ "bench/dates.bench.ts": "export {};\n" })).toEqual([]);
    // A directory that holds no TypeScript holds nothing a rule here could read, and neither
    // does one a tool writes or one that holds an ambient declaration alone.
    expect(rulesFor({ "fixtures/replay/itinerary.json": "{}\n" })).toEqual([]);
    expect(rulesFor({ "dist/index.d.ts": "export {};\n", "dist/chunk.ts": "" })).toEqual([]);
    expect(rulesFor({ "types/ambient.d.ts": "export {};\n" })).toEqual([]);
  });

  it("keeps every directory outside the convention for a module some package holds", () => {
    // An entry is a hole in the walk. One that names a directory no package holds a module in
    // is a hole nobody can point at a file for, and the sentence beside it argues for nothing.
    const packages = join(import.meta.dirname, "..", "..", "..", "packages");
    const holds = (directory) =>
      readdirSync(packages).some((pkg) => {
        const dir = join(packages, pkg, directory);

        return (
          statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true &&
          readdirSync(dir, { recursive: true }).some((name) => /\.tsx?$/.test(String(name)))
        );
      });

    expect(Object.keys(OUTSIDE_THE_CONVENTION).length).toBeGreaterThan(0);

    for (const [directory, reason] of Object.entries(OUTSIDE_THE_CONVENTION)) {
      expect(holds(directory), `no package holds a module under ${directory}/`).toBe(true);
      expect(reason.length, `${directory} is left out for no sentence`).toBeGreaterThan(60);
    }
  });

  it("names a component file that is neither PascalCase nor camelCase", () => {
    expect(
      rulesFor({ "src/itinerary/components/segment_row.tsx": "export const Row = () => null;\n" }),
    ).toEqual(["tsx-case"]);
  });

  it("leaves a barrel the manifest publishes alone", () => {
    // The inverse of the rule above, and the reason it is derived from `exports` rather than
    // from a path convention: `src/index.ts` is in no kind directory either, and is right.
    expect(rulesFor({})).toEqual([]);
  });

  it("names a kebab-cased file", () => {
    expect(rulesFor({ "src/itinerary/rules/segment-chain.ts": "export {};\n" })).toEqual([
      "no-kebab-case",
    ]);
  });

  it("names a file whose topic is a second dot segment", () => {
    expect(rulesFor({ "src/itinerary/rules/segment.chain.ts": "export {};\n" })).toEqual([
      "no-dotted-topic",
    ]);
  });

  it("names a PascalCase .ts file", () => {
    expect(rulesFor({ "src/itinerary/rules/SegmentChain.ts": "export {};\n" })).toEqual([
      "ts-camel-case",
    ]);
  });

  it("accepts either case on a .tsx, which may be a component or a hook", () => {
    expect(
      rulesFor({
        "src/itinerary/components/SegmentRow.tsx": "export {};\n",
        "src/itinerary/hooks/useSegmentRow.tsx": "export {};\n",
      }),
    ).toEqual([]);
  });

  it("names a test alone in a directory with nothing to test", () => {
    expect(rulesFor({ "src/itinerary/rules/segmentChain.test.ts": "export {};\n" })).toEqual([
      "test-with-its-subject",
    ]);
  });

  it("accepts a suite over several files in one directory", () => {
    // A suite that reads as one — three components of a control, both halves of a catalog —
    // stays one. Demanding a name-for-name subject would ask a reader to split it.
    expect(
      rulesFor({
        "src/controls/components/Compass.tsx": "export {};\n",
        "src/controls/components/Zoom.tsx": "export {};\n",
        "src/controls/components/controls.test.tsx": "export {};\n",
      }),
    ).toEqual([]);
  });

  it("accepts a gate over the whole package at the src root", () => {
    // `boundary.test.ts`, `packaging.test.ts`, `surface.test.ts`: suites whose subject is the
    // package, which have nowhere else to be.
    expect(rulesFor({ "src/boundary.test.ts": "export {};\n" })).toEqual([]);
  });

  /**
   * Every carve-out pattern, held to still being for something.
   *
   * The patterns are the rule's only holes, and a hole has the quietest failure mode in the file:
   * nothing reports it, the gate stays green, and the next file to land on a name one of them
   * happens to match bypasses every rule silently. A pattern for a kind of file the repository no
   * longer has is that hole with nobody watching it.
   *
   * Two of the three match nothing under any package's `src/` today and are RESERVED rather than
   * stale — which is the distinction this test exists to force somebody to state. The twin in
   * `mountaya/platform` carries the same three, and a pattern dropped here would have to be
   * dropped there too (`vendoring.test.mjs` records the pairing), so keeping them is cheaper than
   * re-deriving the argument the next time a framework writes a config into a source tree.
   */
  const RESERVED = {
    "/\\.config\\.(ts|cts|mts|tsx)$/":
      "config files live at a package root here, not under src — kept because the name belongs to whichever framework writes it, and the platform's twin has them inside its trees",
    "/\\.d\\.ts$/":
      "the one ambient declaration in this repository is each package's `scripts/readme-prelude.d.ts`, outside src — kept because `.d.ts` is a TypeScript convention no layout rule should be able to rename",
  };

  /** Every source file the gate actually walks, across every package. */
  const walked = (dir, acc = []) => {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === "dist") {
        continue;
      }

      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walked(full, acc);
      } else if (/\.tsx?$/.test(entry)) {
        acc.push(entry);
      }
    }

    return acc;
  };

  it("keeps every carve-out either exercised by a real file or recorded as reserved", () => {
    const packages = join(import.meta.dirname, "..", "..", "..", "packages");
    const names = readdirSync(packages)
      .map((pkg) => join(packages, pkg, "src"))
      .filter((src) => statSync(src).isDirectory())
      .flatMap((src) => walked(src));

    // The walk's control: a scan that found nothing would make every pattern look unexercised and
    // send a reader to delete all three.
    expect(names.length).toBeGreaterThan(200);

    const unexercised = CARVE_OUTS.filter((pattern) => !names.some((name) => pattern.test(name)))
      .map(String)
      .filter((pattern) => !(pattern in RESERVED));

    expect(
      unexercised,
      "Delete the pattern, or record it in RESERVED with what it is being kept for.",
    ).toEqual([]);

    // And the inverse: an entry claiming a pattern is reserved while a real file exercises it is a
    // note that has stopped being true, and the sentence it carries is now wrong.
    const spurious = Object.keys(RESERVED).filter((entry) =>
      CARVE_OUTS.some((pattern) => String(pattern) === entry && names.some((n) => pattern.test(n))),
    );

    expect(spurious).toEqual([]);

    // The record cannot name a pattern the list no longer holds either.
    const held = new Set(CARVE_OUTS.map(String));
    for (const entry of Object.keys(RESERVED)) {
      expect(held, `${entry} is recorded and is no longer a carve-out`).toContain(entry);
    }
  });

  it("carves out a config, a generated file and an ambient declaration", () => {
    // The platform's twin carves out the same three, and for the same reasons: a config file's
    // name belongs to its framework, a generated file is not hand-written, and `.d.ts` is a
    // TypeScript convention older than any of this.
    expect(
      rulesFor({
        "src/itinerary/segments.gen.ts": "export {};\n",
        "src/itinerary/shims.d.ts": "export {};\n",
        "src/itinerary/vite.config.ts": "export default {};\n",
      }),
    ).toEqual([]);
  });

  it("runs when it is started through a linked path", () => {
    // Node names a module by its real path, whatever path started it. A gate that compared the
    // two as text would take itself for an import the day it was started through a link (`/var`
    // and `/tmp` on macOS, a linked checkout anywhere), print nothing and exit 0: a pass by not
    // running. Either verdict opens with the gate's name, and silence is neither.
    const link = join(mkdtempSync(join(tmpdir(), "mtya-layout-link-")), "scripts");
    symlinkSync(import.meta.dirname, link, "dir");

    const { status, stderr, stdout } = spawnSync(
      process.execPath,
      [join(link, "lint-file-structure.mjs")],
      { encoding: "utf8" },
    );

    expect(`${stdout}${stderr}`).toMatch(/^lint-file-structure: /);
    expect(status).toBe(stderr === "" ? 0 : 1);
  });
});
