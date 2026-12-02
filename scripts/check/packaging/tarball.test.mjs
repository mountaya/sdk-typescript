/**
 * What each package actually ships, read out of npm rather than reasoned about.
 *
 * `packaging.test.mjs` asserts the manifest: the `exports` map, `files`, the pinning policy,
 * the Node floor. This asserts the TARBALL, and the two are not the same question. `files` is a
 * promise npm keeps loosely (a named path that does not exist is dropped without a warning, a
 * named directory carries everything inside it including whatever a tool wrote there), so a
 * manifest can be entirely correct while its bytes are wrong.
 *
 * The defects this suite exists for pass `publint`, `attw` and the packaging gate alike: agent
 * memory notes under `src/.claude/`, test fixtures that import a test runner, a `.d.ts` banner that
 * references Google Maps types the package does not depend on. Each is a fact about what
 * `files: ["src"]` sweeps up rather than about what the manifest says.
 *
 * The rules below are the ones whose failure is invisible from inside the repository:
 *
 *   - no `.claude/**`: agent scratch space is not a deliverable;
 *   - no stray `.md`: README and CHANGELOG are documentation, and everything else is a note;
 *   - the licence texts present: `files` promises them, and npm drops a promise it cannot keep;
 *   - nothing importing a test runner: a specifier no manifest here declares, so it resolves in
 *     this checkout and fails in a consumer's;
 *   - no `*TestHelpers.*`: the fixtures live in `test/`, outside `files`, and a copy back
 *     inside `src` is how that would quietly undo itself;
 *   - every `exports` target present: the one that makes an entry point real;
 *   - no `/// <reference` directive in a shipped declaration: see below.
 *
 * A reference directive in a `.d.ts`, `.d.cts` or `.d.mts` is honoured by every consumer's
 * compiler that reads the file, so `/// <reference types="google.maps" />` puts a global `google`
 * namespace into the program of anyone who imports the package, whether or not they draw a Street
 * View, and a `path` or `lib` directive widens their program the same way. Nothing inside this
 * repository notices: every types package a directive names is installed here, so it resolves in
 * silence, and the directive exists only once a build has written it. The rule keeps no list: no
 * packed declaration carries a directive, and one that appears fails by its package, its file
 * and its line.
 *
 * Runs from the root suite, AFTER the builds, because `files` names `dist`: run against an
 * unbuilt tree every `exports` target is missing and the rule over them reports the whole map.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vite-plus/test";

import { LICENCE_FILES } from "../../lib/licenceFiles.mjs";

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** Every workspace package, read from disk so a new directory is governed without an edit here. */
const packages = readdirSync(join(ROOT, "packages"))
  .filter((name) => statSync(join(ROOT, "packages", name)).isDirectory())
  .map((name) => {
    const dir = join(ROOT, "packages", name);

    return { dir, manifest: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) };
  })
  .sort((a, b) => (a.manifest.name < b.manifest.name ? -1 : 1));

/**
 * `npm pack --dry-run` computes the file list without writing a tarball, which is the whole
 * list and none of the cost. One invocation does every package in a few seconds, and one call
 * for all of them is what keeps this suite cheap enough to leave in the default run rather than
 * behind a flag nobody sets.
 *
 * Each workspace is NAMED rather than swept with `--workspaces`, which is the difference
 * between "every package" and "everything npm links". `examples/*` are workspaces too (that
 * is how they resolve the packages from the repository instead of the registry), and a bare
 * `--workspaces` packs them, which is a tarball of a demo application held to the publishing
 * rules of a published package. The list comes from `packages/` on disk, so a new package still
 * joins without an edit here.
 */
const packed = new Map();

beforeAll(() => {
  const raw = execFileSync(
    "npm",
    [
      "pack",
      "--dry-run",
      "--json",
      ...packages.map(({ manifest }) => `--workspace=${manifest.name}`),
    ],
    {
      cwd: ROOT,
      encoding: "utf8",
      // npm writes its progress to stderr and the JSON to stdout; inheriting stderr would
      // interleave that into the suite's own output for no benefit.
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 64 * 1024 * 1024,
    },
  );

  for (const entry of JSON.parse(raw)) {
    packed.set(
      entry.name,
      entry.files.map((file) => file.path),
    );
  }
}, 120_000);

/** Whether a packed path is a file a patch tool or an editor left behind rather than a deliverable. */
const isLeftover = (file) => /(\.(orig|rej|bak|swp)|~)$/.test(file);

it("reads a merge or editor leftover by its suffix, and nothing that only contains one", () => {
  expect(
    [
      "src/compose/engines/mountayaMap.ts.orig",
      "src/compose/engines/mountayaMap.ts.rej",
      "src/index.ts.bak",
      "src/.index.ts.swp",
      "src/index.ts~",
    ].filter(isLeftover),
  ).toHaveLength(5);
  expect(
    ["src/origin/rules/origin.ts", "dist/orig.js", "src/rejected.ts", "README.md"].filter(
      isLeftover,
    ),
  ).toEqual([]);
});

/** Every `exports` target that names a real file, flattened out of the condition tree. */
const exportTargets = (node, into = []) => {
  if (typeof node === "string") {
    if (node.startsWith("./")) {
      into.push(node.slice(2));
    }

    return into;
  }

  for (const value of Object.values(node ?? {})) {
    exportTargets(value, into);
  }

  return into;
};

it("packed every workspace package", () => {
  // The control. Everything below is "this list does not contain X", so a `packed` map this
  // suite failed to fill would report a spotless tarball for every package at once.
  expect([...packed.keys()].sort()).toEqual(packages.map(({ manifest }) => manifest.name));

  for (const [name, files] of packed) {
    expect(files.length, name).toBeGreaterThan(5);
  }
});

for (const { dir, manifest } of packages) {
  describe(`${manifest.name} tarball`, () => {
    const files = () => packed.get(manifest.name) ?? [];

    it("carries no agent scratch space", () => {
      expect(files().filter((file) => file.split("/").includes(".claude"))).toEqual([]);
    });

    it("carries no merge or editor leftover", () => {
      // A patch tool that cannot apply cleanly leaves the file it would have replaced beside it
      // as `.orig` and the hunks it refused as `.rej`, and an editor leaves `.bak`, `.swp` and
      // `~` copies. Under `src` each one ships, since `files` names the whole directory, and the
      // `.orig` of a large module is a second, older copy of the source in every install.
      expect(files().filter(isLeftover), manifest.name).toEqual([]);
    });

    it("carries no documentation but the README and the changelog", () => {
      // A `.md` under `src` is a note somebody left for themselves. It is small, and that is
      // exactly why nobody notices it: the tarball does not get meaningfully bigger, it just
      // stops being only code.
      const stray = files().filter(
        (file) => file.endsWith(".md") && !/^(README|CHANGELOG)\.md$/.test(file),
      );

      expect(stray, manifest.name).toEqual([]);
    });

    it("carries the licence texts it promises", () => {
      for (const file of LICENCE_FILES) {
        expect(files(), manifest.name).toContain(file);
      }
    });

    it("ships nothing that imports a test runner", () => {
      // Read from disk rather than from the tarball, because `npm pack --dry-run` reports paths
      // and not contents. The paths are the authority on WHAT ships; this opens each one to ask
      // what it says.
      const importing = files().filter((file) => {
        const full = join(dir, file);

        return (
          /\.(tsx?|jsx?|cts|mts)$/.test(file) &&
          existsSync(full) &&
          /from ["'](?:vitest|vite-plus)(\/[^"']*)?["']/.test(readFileSync(full, "utf8"))
        );
      });

      expect(importing, manifest.name).toEqual([]);
    });

    it("ships no test fixture", () => {
      // The reciprocal of the boundary rule next door. Fixtures live in `test/`, which `files`
      // does not name; one written back under `src` would ship, and the name is the only thing
      // that makes it recognisable from out here.
      expect(files().filter((file) => /TestHelpers\.[cm]?[jt]sx?$/.test(file))).toEqual([]);
    });

    it("ships every file its exports map points at", () => {
      // The rule that makes an entry point real. `exports` is resolved by the CONSUMER against
      // the tarball's contents, so a target `files` leaves out is an import that throws on
      // their machine and resolves on ours, where the same path exists in the working tree.
      const targets = [...new Set(exportTargets(manifest.exports))];

      // The extraction's control: an `exports` map this walk flattened to nothing would assert
      // nothing at all.
      expect(targets.length, manifest.name).toBeGreaterThan(1);

      expect(
        targets.filter((target) => !files().includes(target)),
        `${manifest.name} exports targets its tarball does not carry`,
      ).toEqual([]);
    });
  });
}

/**
 * The reference directives a declaration file carries, each as its line reads.
 *
 * Read by line rather than through `ts.preProcessFile`, which reports only the directives at the
 * top of the file: the rule is that a shipped declaration carries none, and a directive a
 * compiler would skip is still one somebody meant a compiler to read.
 */
const referenceDirectivesIn = (text) =>
  (text.match(/^[ \t]*\/\/\/[ \t]*<reference\b[^\n]*/gm) ?? []).map((line) => line.trim());

/** Whether a packed path is a declaration file, in any module flavour. */
const isDeclaration = (file) => /\.d\.[cm]?ts$/.test(file);

/**
 * The reference directives a set of shipped declarations carries, each as
 * `<package> <packed path> <directive>`, sorted. `declarations` holds `{ file, name, text }` per
 * declaration file, and a directive a file repeats is reported once.
 */
const directivesCarried = (declarations) =>
  declarations
    .flatMap(({ file, name, text }) =>
      [...new Set(referenceDirectivesIn(text))].map((directive) => `${name} ${file} ${directive}`),
    )
    .sort();

describe("the shipped declarations", () => {
  it("read a reference directive by its line, and nothing that only mentions one", () => {
    expect(
      referenceDirectivesIn(
        '/// <reference types="google.maps" />\nexport declare const at: number;\n',
      ),
    ).toEqual(['/// <reference types="google.maps" />']);
    expect(
      referenceDirectivesIn(
        '/// <reference path="./globals.d.ts" />\n  ///<reference lib="dom" />\nexport {};\n',
      ),
    ).toEqual(['/// <reference path="./globals.d.ts" />', '///<reference lib="dom" />']);

    // A docblock or a plain comment that quotes a directive is documentation, not a directive.
    expect(referenceDirectivesIn('/**\n * /// <reference types="x" />\n */\nexport {};\n')).toEqual(
      [],
    );
    expect(referenceDirectivesIn('// <reference types="x" />\nexport {};\n')).toEqual([]);
  });

  it("report every directive by its package, its file and its line", () => {
    const directive = '/// <reference types="google.maps" />';

    expect(
      directivesCarried([
        { file: "dist/index.d.ts", name: "@probe", text: `${directive}\nexport {};\n` },
        // Two directives on one file, one of them written twice.
        {
          file: "dist/index.d.cts",
          name: "@probe",
          text:
            '/// <reference lib="dom" />\n/// <reference types="node" />\n' +
            '/// <reference lib="dom" />\nexport {};\n',
        },
        // A chunk is named by the path npm packs, hash and all.
        { file: "dist/chunk-Cc4k641X.d.mts", name: "@probe", text: `${directive}\n` },
        { file: "dist/clean.d.ts", name: "@probe", text: "export {};\n" },
      ]),
    ).toEqual([
      `@probe dist/chunk-Cc4k641X.d.mts ${directive}`,
      '@probe dist/index.d.cts /// <reference lib="dom" />',
      '@probe dist/index.d.cts /// <reference types="node" />',
      `@probe dist/index.d.ts ${directive}`,
    ]);
  });

  it("carry no reference directive", () => {
    const declarations = [];

    for (const { dir, manifest } of packages) {
      const shipped = (packed.get(manifest.name) ?? []).filter(isDeclaration);

      // The walk's control: every package here publishes types, so a package with no declaration
      // in its file list is a pack this suite failed to read, and it would pass the rule unread.
      expect(shipped.length, `${manifest.name} ships no declaration file`).toBeGreaterThan(0);

      for (const file of shipped) {
        declarations.push({
          file,
          name: manifest.name,
          text: readFileSync(join(dir, file), "utf8"),
        });
      }
    }

    console.log(`tarball (reference directives): ${declarations.length} checked, 0 exempt`);

    expect(
      directivesCarried(declarations),
      "these shipped declarations carry a reference directive, which adds an ambient global to " +
        "every consumer's program. Delete the directive (a dts.banner of the build is the usual source), " +
        "and let the declaration name the types it needs through an import",
    ).toEqual([]);
  });
});
