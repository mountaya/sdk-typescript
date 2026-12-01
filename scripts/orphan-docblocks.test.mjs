import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, describe, expect, it, test } from "vite-plus/test";

import { GROWN_FIX, ratchet, SHRINK_COMMAND, sizeOf } from "./lib/proseBaseline.mjs";
import {
  orphanKey as keyOf,
  moduleFindingsIn,
  orphanDocblocks,
  orphansIn,
  ORPHAN_SKIPS as SKIPS,
} from "./lib/proseRules.mjs";
import { parseModule } from "./lib/proseSources.mjs";

/**
 * Doc comments with no declaration of their own, across every module in the repository.
 *
 * The inverse of a rule the repository already has. A published prop with no doc comment fails
 * `generate-readme-props.mjs` by name; a doc comment with no prop fails nothing on its own, and
 * it is the worse of the two, because it does not go unread. TypeScript attaches EVERY
 * consecutive block to the next declaration, so an orphan left behind by a renamed or deleted
 * member silently becomes the documentation of whichever member follows it.
 *
 * An orphan in a published props interface reaches the generated README: a `seams` described as
 * "overrides for the studio's own sentences", a `theme` as "how the co-pilot's open
 * conversations survive a reload", each grammatical and plausible and wrong. An orphan in an
 * interface no README names (a provider's props, a modal's, a stage's) is invisible to the props
 * generator entirely, because it documents the interfaces a README names.
 *
 * Which is why this rule is at the ROOT and scans every package rather than living beside the
 * generator. The defect is not "a generated table is wrong"; it is "a doc comment is attached to
 * a member it was not written for", and a member's doc comment is what an editor shows on hover
 * whether or not any table is generated from it. A per-package rule would also be one copy of
 * the rule per package, which is the thing `packaging.test.mjs` exists to argue against.
 *
 * ## What it walks
 *
 * Every module `lib/proseSources.mjs` finds under the root: each package's sources, tests and
 * scripts, the root gates in `scripts/`, the browser and consumer suites in `tests/`, the
 * examples, and every config. A gate, a harness and an example rot the way a package's source
 * does, and an editor shows their blocks on hover all the same. The member rule reads generated
 * modules as well, because a generator that stacks two blocks over one member ships this same
 * defect and its fix belongs in the generator's inputs; the module-scope rule leaves them out.
 *
 * ## At module scope
 *
 * A module-scope block is judged by its first word, because the repository writes a docblock the
 * way Go writes one: it opens with the name of what it documents (`poiInfoSchema is one point of
 * interest...`). A block that opens with ANOTHER name is documenting something that is not under
 * it. Either the declaration it was written for sits elsewhere, and an editor shows the block on
 * hover over a neighbour while the declaration it names shows nothing; or nothing declares the
 * name at all, and the block describes something that is not there. A block with nothing at all
 * under it, at the end of a module, documents nothing.
 *
 * Two blocks over one declaration are allowed at module scope, where they are not inside a member
 * list: this repository writes section headers, a block introducing the declarations below it
 * followed by each declaration's own. A header that opens with a name is held to the rule too,
 * and the name has to be the declaration directly under it.
 *
 * `leadingName` states when a first word counts as a name: it is shaped like code (camelCase,
 * PascalCase with more than one word, CONSTANT_CASE), or it is declared at module scope somewhere
 * in the same package, meaning under the nearest manifest (a root gate's package is the
 * repository root). A sentence opening with "The" or "A" is prose, and so is a capitalised word
 * nothing declares, and so is the name of a naming convention, which is shaped like the names it
 * describes and names none of them.
 *
 * A suite's declarations are the exception to "somewhere in the same package". What a `*.test.*`
 * or a `*.spec.*` file declares at module scope is a helper of that file, so it is a name there
 * and a plain word in every other module: a `const renders` one suite gains does not turn a
 * block opening "renders once for each update" in another file into a finding. Where a word is a
 * name by a declaration alone, the failure says which declaration, so a finding that appears in
 * a file nobody edited points at the line that made it.
 *
 * Some shapes name another declaration and are still right, and the rule steps over each one:
 * `SKIPS` names them with the reason. Where it is unsure it passes the block, because a gate
 * that flags a correct docblock teaches its readers to ignore it.
 *
 * ## Why a baseline
 *
 * The tree carries such blocks today, and a gate that lands red is a gate somebody switches off.
 * `orphan-docblocks.baseline.json` holds them per file, keyed by the name a block opens with and
 * what it sits over, and `lib/proseBaseline.mjs` states the ratchet: a finding the baseline does
 * not hold fails, and a baseline entry the tree no longer carries fails as stale until
 * `SHRINK_COMMAND` removes it. Keyed by names rather than line numbers, so an edit above a block
 * does not move it out of its entry.
 *
 * ## What it does not check
 *
 * - Whether a block's CONTENT is true of its declaration. A block that opens with the right name
 *   and describes a shape the declaration no longer has (a "Zod-first" paragraph over a plain
 *   interface) passes.
 * - A block that opens with prose, whatever it goes on to name.
 * - A `//` comment, which no editor attaches to anything.
 * - A generated module's module-scope blocks, which its generator writes.
 */

const ROOT = join(import.meta.dirname, "..");
const PACKAGES = join(ROOT, "packages");
const BASELINE = join(import.meta.dirname, "orphan-docblocks.baseline.json");

/**
 * The rules over this tree, from `lib/proseRules.mjs`: every module under the root (`FILES`),
 * the ones a person writes (`AUTHORED`), each parsed once, and every module-scope finding.
 */
const { authored: AUTHORED, files: FILES, moduleFindings, parsed } = orphanDocblocks(ROOT);

/**
 * How long the walk may take, and why it is not the default five seconds.
 *
 * Not because the walk is slow. It parses every source file in the repository with the
 * TypeScript compiler, which takes a couple of seconds alone and six under load, and
 * `mountaya/platform`'s `make test` runs the backend, the frontend and this repository's
 * suites CONCURRENTLY. A tighter ceiling passes here and times out there, which is the worst shape
 * a gate can have: green on the machine that wrote it, red on the one that gates the merge, and a
 * failure message about a timeout rather than about a docblock.
 *
 * Generous on purpose. The ceiling exists to catch a walk that has genuinely stopped
 * terminating, not to pace this one.
 */
const ORPHAN_SCAN_TIMEOUT_MS = 60_000;

test(
  "no doc comment documents a member it was not written for",
  () => {
    let members = 0;
    const orphans = FILES.flatMap((path) => {
      const read = orphansIn(parsed().get(path));
      members += read.members;

      return read.found.map(({ line, summary }) => `${path}:${line}: ${summary}`);
    });

    console.log(`orphan-docblocks (members): ${members} checked, 0 exempt`);

    // A positive control: a walk that found no files would assert nothing, and this rule is
    // exactly the kind that passes forever once its input goes empty. The walk reaches past the
    // packages' sources, and into the generated modules this rule reads.
    expect(FILES.length).toBeGreaterThan(500);
    for (const place of [/^packages\/[^/]+\/src\//, /^scripts\//, /^tests\//, /^examples\//]) {
      expect(
        FILES.some((path) => place.test(path)),
        `the walk reached nothing under ${place}`,
      ).toBe(true);
    }
    expect(FILES.some((path) => path.endsWith(".gen.ts"))).toBe(true);

    expect(
      orphans,
      "a doc comment with no member of its own is attached to the next one and becomes its " +
        "documentation. Delete it, or restore the member it belonged to",
    ).toEqual([]);
  },
  ORPHAN_SCAN_TIMEOUT_MS,
);

/** The planted trees of this suite, removed when it ends. */
const planted = [];

afterAll(() => {
  for (const directory of planted) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("a module-scope doc comment", () => {
  const PATH = "packages/probe/src/rules/probe.ts";

  /** The synthetic module's package declares each of `declared` here. */
  const ELSEWHERE = "packages/probe/src/rules/elsewhere.ts:1";

  /** The findings of a synthetic module, with each declared name sitting at {@link ELSEWHERE}. */
  const read = (text, { declared = [], path = PATH, skips = SKIPS } = {}) =>
    moduleFindingsIn(
      path,
      parseModule(path, text),
      new Map(declared.map((name) => [name, ELSEWHERE])),
      skips,
    );

  /** The findings in a synthetic module, as `line key`. */
  const findingsIn = (text, options) =>
    read(text, options).map((finding) => `${finding.line} ${keyOf(finding)}`);

  it("is found when it opens with another declaration's name, by name and line", () => {
    expect(
      findingsIn(
        "export const x = 1;\n\n" +
          "/** poiInfoSchema is one point of interest. */\n" +
          "export interface PoiInfo {\n  name: string;\n}\n",
      ),
    ).toEqual(["3 poiInfoSchema over PoiInfo"]);
  });

  it("is found heading a stack when it names something other than the declaration under it", () => {
    expect(
      findingsIn(
        'import { z } from "zod";\n\n' +
          "/** ItineraryEmphasis is the focus state the tiles render under. */\n" +
          "/** ContextMenuZone is one zone as the menu shows it. */\n" +
          "export interface ContextMenuZone {\n  id: string;\n}\n" +
          "export type ItineraryEmphasis = z.infer<typeof schema>;\n",
      ),
    ).toEqual(["3 ItineraryEmphasis over ContextMenuZone"]);
  });

  it("is found at the end of a module, whatever it opens with", () => {
    expect(
      findingsIn(
        "export const a = 1;\n\n/** The bands are re-exported for the renderer. */\n\n" +
          "/** makeCollection builds one collection. */\n",
      ),
    ).toEqual([
      '3 "The bands are re-exported for the renderer." over nothing',
      "5 makeCollection over nothing",
    ]);
  });

  it("opens with a name only when the word is shaped like code or declared in the package", () => {
    const over = (lead, declared = []) =>
      findingsIn(`export const x = 1;\n/** ${lead} is a thing. */\nexport const target = 1;\n`, {
        declared,
      });

    for (const lead of ["poiInfoSchema", "PoiInfo", "POI_INFO", "`poiInfoSchema`", "poiInfo()"]) {
      expect(over(lead), lead).toHaveLength(1);
    }

    expect(over("Camera", ["Camera"]), "a word the package declares").toHaveLength(1);

    for (const lead of [
      "The",
      "A",
      "Camera",
      "`count`",
      "MapClient's",
      "MapClient.onMove",
      "{@link Camera}",
      "@mountaya/elements",
      "PascalCase",
      "`lowerCamelCase`",
      "CONSTANT_CASE",
    ]) {
      expect(over(lead), lead).toEqual([]);
    }
  });

  it("says which declaration made a plain word a name, and nothing for a word shaped like code", () => {
    const namedBy = (text, options) => read(text, options).map((finding) => finding.namedBy);

    // By a declaration elsewhere in the package, and by one in the module itself.
    expect(
      namedBy("export const x = 1;\n/** Camera is a thing. */\nexport const target = 1;\n", {
        declared: ["Camera"],
      }),
    ).toEqual([ELSEWHERE]);
    expect(
      namedBy("const renders = 0;\n\n/** renders counts each update. */\nconst probe = renders;\n"),
    ).toEqual([`${PATH}:1`]);

    // A word shaped like code is a name by its shape, whoever declares it.
    expect(
      namedBy("export const x = 1;\n/** poiInfoSchema is a thing. */\nexport const target = 1;\n", {
        declared: ["poiInfoSchema"],
      }),
    ).toEqual([null]);
  });

  it("reads a suite's module-scope name as a name in that suite and in no other module", () => {
    const root = mkdtempSync(join(tmpdir(), "orphan-docblocks-"));
    planted.push(root);

    for (const [path, text] of Object.entries({
      "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
      "packages/probe/package.json": JSON.stringify({ name: "@probe/probe" }),
      // A suite's helper, documented by its own block and misread by the block under it.
      "packages/probe/src/first.test.ts":
        "/** renders counts each update. */\nconst renders = 0;\n\n" +
        "/** renders is read once the store settles. */\nexport const settled = renders;\n",
      // The same word opening a sentence in another suite, and in a source module.
      "packages/probe/src/rules/counted.ts":
        "export const Camera = 1;\n\n/** renders once for each update. */\nexport const draw = 1;\n",
      "packages/probe/src/second.test.ts":
        "export const x = 1;\n\n/** renders once for each update. */\nconst probe = 2;\n\n" +
        "/** Camera frames the probe. */\nconst framed = probe;\n",
    })) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    expect(
      orphanDocblocks(root)
        .moduleFindings()
        .map(
          ({ line, namedBy, path, ...finding }) =>
            `${path}:${line} ${keyOf(finding)} by ${namedBy}`,
        ),
    ).toEqual([
      "packages/probe/src/first.test.ts:4 renders over settled by packages/probe/src/first.test.ts:2",
      "packages/probe/src/second.test.ts:6 Camera over framed by packages/probe/src/rules/counted.ts:1",
    ]);
  });

  it("reads a module in any syntax the repository writes, by the same rule", () => {
    const text =
      "export const x = 1;\n\n/** PACKAGE_ENTRIES maps each package to its entries. */\n" +
      "const packageEntries = () => [];\n";

    for (const path of [
      "scripts/probe.mjs",
      "packages/probe/scripts/probe.js",
      "tests/browser/fixtures/probe.ts",
      "examples/probe/src/Probe.tsx",
    ]) {
      expect(findingsIn(text, { path }), path).toEqual(["3 PACKAGE_ENTRIES over packageEntries"]);
    }
  });

  it("reads a suite's subject from a spec or a kebab-case file name", () => {
    const text = "export const x = 1;\n/** SnapAgreement holds the magnet. */\nconst y = 2;\n";

    expect(findingsIn(text, { path: "tests/browser/specs/snap-agreement.spec.ts" })).toEqual([]);
    expect(findingsIn(text, { path: "tests/browser/specs/other.spec.ts" })).toEqual([
      "2 SnapAgreement over y",
    ]);
  });

  for (const skip of SKIPS) {
    it(`passes ${skip.name}, and not the defect beside it`, () => {
      expect(skip.reason.length, `${skip.name} needs a reason, not a label`).toBeGreaterThanOrEqual(
        60,
      );
      expect(skip.reason, `${skip.name} is not a sentence`).toMatch(/\.$/);

      expect(findingsIn(skip.passes.text, skip.passes)).toEqual([]);
      expect(findingsIn(skip.fails.text, skip.fails)).toEqual([skip.fails.finding]);

      // The skip decides the passing case: without it, the same module is a finding.
      expect(
        findingsIn(skip.passes.text, {
          ...skip.passes,
          skips: SKIPS.filter((other) => other !== skip),
        }),
      ).toHaveLength(1);
    });
  }

  it(
    "names the declaration under it across the tree, or is held in the baseline",
    () => {
      const findings = moduleFindings();
      const counts = {};
      for (const finding of findings) {
        const key = keyOf(finding);
        counts[finding.path] ??= {};
        counts[finding.path][key] = (counts[finding.path][key] ?? 0) + 1;
      }

      const { baseline, grown, over, stale } = ratchet(BASELINE, counts);
      const checked = AUTHORED.length;

      // Printed before the assertions, so a growing baseline is something a reader SEES on a
      // red run as well as a green one.
      console.log(
        `orphan-docblocks (module scope): ${checked} checked, ${sizeOf(baseline).occurrences} exempt`,
      );

      // The walk's control: a walk that parsed nothing would find nothing and report a clean
      // tree. The rule's own control is the planted modules above.
      expect(checked, "the walk found almost no modules").toBeGreaterThan(500);

      expect(grown, GROWN_FIX).toEqual([]);

      expect(
        over.flatMap(({ key, path }) =>
          findings
            .filter((finding) => finding.path === path && keyOf(finding) === key)
            .map(
              (finding) =>
                `${path}:${finding.line} ${key}` +
                (finding.namedBy === null
                  ? ""
                  : ` (${finding.lead} is a name because ${finding.namedBy} declares it)`),
            ),
        ),
        "these doc comments open with a name that is not the declaration under them. Move each " +
          "to the declaration it names, rename its first word to the declaration it documents, " +
          "or delete it when what it names is gone. Where a finding says which declaration made " +
          "its first word a name, renaming that declaration is the other way out",
      ).toEqual([]);

      expect(
        stale.map(
          ({ allowed, count, key, path }) => `${path}: ${key} (baseline ${allowed}, now ${count})`,
        ),
        `these baseline entries describe no finding. Shrink them with ${SHRINK_COMMAND}; the ` +
          "baseline only shrinks",
      ).toEqual([]);
    },
    ORPHAN_SCAN_TIMEOUT_MS,
  );
});

/**
 * Every published entry point opens with a doc comment.
 *
 * The inverse defect to the ones above, and it lives here because it is the same defect seen
 * from the other side: a doc comment that is not where a reader needs it. An orphan is a
 * paragraph attached to the wrong declaration; a bare barrel is the paragraph that was never
 * written, in the one file a consumer opens FIRST.
 *
 * A barrel's docblock is not decoration. It is where an entry point says what it is FOR, what
 * it costs to import, and what deliberately is not in it, which is the only place that argument
 * can be read without reverse-engineering the export list. A barrel with no comment is a barrel
 * that compiles, so nothing else says when an entry point opens on none.
 *
 * Derived from each manifest's `exports`, so an entry point added tomorrow is covered the day
 * it exists rather than on the day someone remembers this file. A stylesheet and a manifest are
 * not modules and have nothing to document.
 */
test("every published entry point opens with a doc comment", () => {
  const bare = [];
  let checked = 0;

  for (const pkg of readdirSync(PACKAGES)) {
    const manifestPath = join(PACKAGES, pkg, "package.json");
    const { exports: map } = JSON.parse(readFileSync(manifestPath, "utf8"));

    for (const [subpath, entry] of Object.entries(map ?? {})) {
      // `@mountaya/source` is the condition that points at the file a reader opens; an asset
      // entry is a string rather than a conditions object and has no source to read.
      const source =
        typeof entry === "object" && entry !== null ? entry["@mountaya/source"] : undefined;
      if (source === undefined) {
        continue;
      }

      checked += 1;
      const text = readFileSync(join(PACKAGES, pkg, source), "utf8");
      if (!text.trimStart().startsWith("/**")) {
        bare.push(`@mountaya/${pkg}${subpath.slice(1)}: ${source}`);
      }
    }
  }

  // The derivation's control: a walk that resolved no entry points would report every package
  // documented, which is exactly what this rule must not be able to do.
  expect(checked).toBeGreaterThan(20);
  expect(bare, "an entry point with no paragraph is one nobody can decide whether to take").toEqual(
    [],
  );
});
