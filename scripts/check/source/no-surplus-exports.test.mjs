import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { authoredFiles } from "../../lib/proseSources.mjs";
import {
  entryPoints,
  exportsIn,
  importsOf,
  packageDirs,
  packageFiles,
  publicSurface,
  resolveSpecifier,
  starTargets,
  surplusExports,
  unreadExports,
} from "../../lib/publicSurface.mjs";

/**
 * No `export` keyword that nothing needs.
 *
 * `AGENTS.md` has said "every published symbol is API" and "an accidental export is a support
 * obligation at the next major" since it was written, and **nothing enforced it**. The linter's
 * `no-unused-vars` stops at the module boundary — putting `export` on a dead symbol is
 * exactly what silences it — so the keyword was the one way to make an unused declaration
 * invisible to every gate in the repository. There were a hundred and twenty-six.
 *
 * The cost is not bytes. The bundler drops what no entry point reaches and the tarball never grew.
 * The cost is that `export` stops meaning anything: a reader deciding whether they may change
 * a symbol looks at the keyword, and when a quarter of them are load-bearing and the rest are
 * decoration the keyword answers nothing and the answer has to be re-derived by hand, every
 * time, by whoever is least able to afford being wrong about it.
 *
 * What makes this checkable rather than a matter of taste is that "needed" has three precise
 * forms and a symbol must fail all three — reachable from an entry point, imported by name,
 * or living in a module something reaches wholesale. {@link surplusExports} is where each is
 * decided; this file is the policy and the list of the ones argued past it.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/**
 * The exports that keep the keyword without a consumer, each valued by the sentence saying why.
 *
 * Keyed `"path Name"` and valued by prose, so a reason is mandatory BY SHAPE: there is no way
 * to add an entry here without writing one, which is the property that stops the list becoming
 * a place to put things. The length floor is deliberate — "needed" or "used by tests" is not a
 * reason, it is the absence of one, and a sentence that short means nobody checked.
 *
 * Empty today, and that is the honest state rather than an oversight: every one of the hundred
 * and twenty-six was resolved instead of excused — four published beside the subject they
 * document, two deleted as dead, the rest de-exported.
 */
const EXEMPT = {};

/**
 * How long the walk may take, and why it is not the default five seconds.
 *
 * It parses every TypeScript file in the repository with the compiler, twice over — once to
 * read what each module exports and once to resolve what every other module imports. That is a
 * couple of seconds alone and several more under load, and `mountaya/platform`'s `make test`
 * runs the backend, the frontend and these suites CONCURRENTLY. `orphan-docblocks.test.mjs`
 * learned this the expensive way: green on the machine that wrote it, red on the one that gates
 * the merge, reporting a timeout rather than the rule it was written for.
 */
const SURPLUS_SCAN_TIMEOUT_MS = 60_000;

test(
  "no symbol carries an export keyword nothing needs",
  () => {
    const { checked, entryPoints: entries, surplus } = surplusExports(ROOT);

    // Positive controls. This rule is exactly the kind that passes forever once its input goes
    // empty: a walk that resolved no entry points, or stopped recognising `export`, reports a
    // clean tree in the same words a clean tree reports itself.
    expect(checked, "the walk found almost no exports: it is broken, not the tree").toBeGreaterThan(
      3_000,
    );
    expect(entries, "the walk resolved almost no entry points").toBeGreaterThan(40);

    const offenders = surplus
      .map(({ file, name, shape }) => ({ key: `${file} ${name}`, shape }))
      .filter(({ key }) => EXEMPT[key] === undefined)
      .map(({ key, shape }) => `${key} (${shape})`);

    expect(
      offenders.sort(),
      "these carry `export` and nothing reaches them: no entry point publishes them and no " +
        "module imports them by name. Drop the keyword, publish the symbol on the barrel that " +
        "publishes its subject, or add an entry to EXEMPT saying why it must stay",
    ).toEqual([]);

    // The other direction, which is the half a gate like this usually omits: an exemption that
    // has stopped describing a real surplus is a sentence arguing for something that is no
    // longer true, and it would sit here being believed.
    const live = new Set(surplus.map(({ file, name }) => `${file} ${name}`));
    expect(
      Object.keys(EXEMPT)
        .filter((key) => !live.has(key))
        .sort(),
      "these EXEMPT entries name symbols that are no longer surplus: the export is reachable " +
        "again, or the symbol is gone. Delete the entry",
    ).toEqual([]);

    for (const [key, reason] of Object.entries(EXEMPT)) {
      expect(
        reason.length,
        `${key} is exempt for a sentence too short to be a reason: say what makes the keyword load-bearing`,
      ).toBeGreaterThan(80);
    }

    // Printed on every run, green or red, so a quietly growing exemption list is something a
    // reader SEES rather than something they would have to go and count.
    console.log(`no-surplus-exports: ${checked} checked, ${Object.keys(EXEMPT).length} exempt`);
  },
  SURPLUS_SCAN_TIMEOUT_MS,
);

/**
 * The trees outside `packages/` whose modules are an application's, each valued by why the rule
 * below leaves it alone.
 *
 * An application's module is read by the framework or the bundler that loads it, by a convention
 * no import states: Next takes a layout's `metadata` by its name, and a bundle's entry is whatever
 * its last statement leaves standing. "Nothing imports this" is true of every such export and
 * says nothing about it.
 */
const APPLICATIONS = {
  examples:
    "Each example is an application a bundler or `node` loads from its entry, and Next reads a " +
    "page's and a layout's exports by the names its convention gives them.",
  "tests/install":
    "Each scaffold is the application a leg of the consumer-install matrix builds, loaded from " +
    "its entry by the leg's own bundler.",
};

/**
 * The directories outside `packages/` whose modules are compiled and never imported, each
 * valued by the sentence saying why. A key ends in the slash that closes the directory's name.
 */
const COMPILED_NOT_READ = {
  "tests/consumer/exact/":
    "Each module is what a consumer compiling with `exactOptionalPropertyTypes` writes against " +
    "one package. Nothing runs it and nothing imports it: `optional-members.test.mjs` compiles " +
    "it for its diagnostics, and the keyword is what keeps a declaration nothing reads from " +
    "being reported as an unused local.",
};

test(
  "no module of a suite outside the packages carries an export keyword nothing imports",
  () => {
    const authored = authoredFiles(ROOT);
    const trees = readdirSync(join(ROOT, "tests"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `tests/${entry.name}`)
      .filter((tree) => authored.some((path) => path.startsWith(`${tree}/`)))
      .filter((tree) => APPLICATIONS[tree] === undefined);
    const isModule = (path) => /\.(?:mts|tsx?)$/.test(path) && !path.endsWith(".d.ts");
    const judged = authored.filter(
      (path) =>
        isModule(path) &&
        trees.some((tree) => path.startsWith(`${tree}/`)) &&
        !Object.keys(COMPILED_NOT_READ).some((directory) => path.startsWith(directory)),
    );
    // A root suite reads a harness by its path, so its imports spare what they name.
    const readers = authored.filter((path) => /^scripts\/.+\.mjs$/.test(path));

    const { checked, surplus } = unreadExports(
      ROOT,
      judged.map((path) => join(ROOT, path)),
      readers.map((path) => join(ROOT, path)),
    );
    const found = surplus.map(({ file, name }) => `${file} ${name}`);

    // The walk's controls: the suites outside the packages are more than one tree, and their
    // helpers export enough that a reader which found almost nothing is a broken one.
    expect(trees.length, "the walk found almost no tree under tests/").toBeGreaterThan(1);
    expect(checked, "the walk found almost no exports under tests/").toBeGreaterThan(40);

    expect(
      found.sort(),
      "these carry `export` and no module imports them: drop the keyword, and delete what is " +
        "then reported as unused",
    ).toEqual([]);

    for (const [key, reason] of [
      ...Object.entries(APPLICATIONS),
      ...Object.entries(COMPILED_NOT_READ),
    ]) {
      expect(
        reason.length,
        `${key} is left out for a sentence too short to be a reason`,
      ).toBeGreaterThan(80);
      expect(
        authored.some((path) => path.startsWith(key.endsWith("/") ? key : `${key}/`)),
        `${key} is left out of the rule and holds no file: delete the entry`,
      ).toBe(true);
    }

    console.log(
      `no-surplus-exports (suites): ${checked} checked, 0 exempt over ${trees.join(", ")}`,
    );
  },
  SURPLUS_SCAN_TIMEOUT_MS,
);

/**
 * The exports of a module under `scripts/` that keep the keyword with nothing in this repository
 * to import them, each valued by the sentence saying what holds it there. The list only shrinks:
 * an entry for an export a module reads, or for one that is gone, fails the suite.
 */
const AWAITING_TWIN = {
  "scripts/check/readme/lib/consumerSnippets.mjs declaresOnly":
    "The documentation application of `mountaya/platform` keeps a copy of this module, and " +
    "its identity gate holds the two byte for byte. The keyword leaves both copies in one " +
    "change, and this entry with it.",
};

test(
  "no module under a scripts directory carries an export keyword nothing imports",
  () => {
    // A script is a gate, a generator or a rule one of them shares, and it publishes nothing:
    // no manifest names it. So an export there is needed only where a module imports it, which
    // is a suite beside it, another script or a package's own suite reading a rule by its path.
    const authored = authoredFiles(ROOT);
    const isScript = (path) => /^(?:packages\/[^/]+\/)?scripts\/.+\.mjs$/.test(path);
    const isModule = (path) => /\.(?:mjs|mts|tsx?)$/.test(path) && !path.endsWith(".d.ts");
    const judged = authored.filter(isScript);
    const readers = authored.filter((path) => isModule(path) && !isScript(path));

    const { checked, surplus } = unreadExports(
      ROOT,
      judged.map((path) => join(ROOT, path)),
      readers.map((path) => join(ROOT, path)),
    );
    const found = surplus.map(({ file, name }) => `${file} ${name}`);

    // The walk's controls. Every script names its neighbours by a `.mjs` path, so a reader that
    // resolved none would report every export of the tree, and one that found no module would
    // report none.
    expect(judged.length, "the walk found almost no module under scripts/").toBeGreaterThan(40);
    expect(checked, "the walk found almost no exports under scripts/").toBeGreaterThan(100);
    expect(found.length, "the walk resolved almost no `.mjs` specifier").toBeLessThan(checked / 4);

    expect(
      found.filter((key) => AWAITING_TWIN[key] === undefined).sort(),
      "these carry `export` and no module imports them: drop the keyword, and delete what is " +
        "then reported as unused",
    ).toEqual([]);
    expect(
      Object.keys(AWAITING_TWIN)
        .filter((key) => !found.includes(key))
        .sort(),
      "these AWAITING_TWIN entries name an export a module reads, or one that is gone. Delete " +
        "the entry",
    ).toEqual([]);

    for (const [key, reason] of Object.entries(AWAITING_TWIN)) {
      expect(
        reason.length,
        `${key} is kept for a sentence too short to be a reason`,
      ).toBeGreaterThan(80);
    }

    console.log(
      `no-surplus-exports (scripts): ${checked} checked, ${Object.keys(AWAITING_TWIN).length} exempt`,
    );
  },
  SURPLUS_SCAN_TIMEOUT_MS,
);

test("the rule reads a script through the `.mjs` specifier that names it", () => {
  const { checked, surplus } = withModules(
    {
      "packages/fixture/src/rules/names.test.ts":
        'import { shared } from "../../../../scripts/lib/rules.mjs";\nconsume(shared);\n',
      "scripts/gate.test.mjs":
        'import { read } from "./lib/rules.mjs";\n' +
        'import * as walk from "./lib/walk.mjs";\n' +
        "consume(read, walk.files);\n",
      "scripts/lib/rules.mjs":
        "export const read = 1;\nexport const shared = 2;\nexport const neverRead = 3;\n",
      "scripts/lib/walk.mjs": "export const files = 1;\nexport const neverWalked = 2;\n",
    },
    (dir) =>
      unreadExports(
        dir,
        ["gate.test.mjs", "lib/rules.mjs", "lib/walk.mjs"].map((name) =>
          join(dir, "scripts", name),
        ),
        [join(dir, "packages", "fixture", "src", "rules", "names.test.ts")],
      ),
  );

  // A rule a suite beside it imports, one a package's suite reads by its path and a member a
  // namespace is read through keep the keyword. What no specifier leads to does not.
  expect(surplus.map(({ file, name, shape }) => `${file} ${name} (${shape})`).sort()).toEqual([
    "scripts/lib/rules.mjs neverRead (declaration)",
    "scripts/lib/walk.mjs neverWalked (declaration)",
  ]);
  expect(checked).toBe(5);
});

test("the rule for a tree with no entry point spares what a module imports, and nothing else", () => {
  const { checked, surplus } = withModules(
    {
      "scripts/harness.test.mjs": 'import { RELOAD_VARIABLE } from "../tests/harness.ts";\n',
      "tests/harness.ts":
        'export const RELOAD_VARIABLE = "RELOAD";\n' +
        "export interface HarnessPage {\n  readonly url: string;\n}\n" +
        "export const open = (): HarnessPage => ({ url: RELOAD_VARIABLE });\n" +
        "export const neverRead = 1;\n" +
        'export { served } from "./served.js";\n' +
        "export default open;\n",
      "tests/reached.ts": "export const one = 1;\nexport const other = 2;\n",
      "tests/served.ts": "export const served = 1;\n",
      "tests/spec.ts":
        'import { open } from "./harness.js";\n' +
        'import * as reached from "./reached.js";\n' +
        "consume(open, reached);\n",
    },
    (dir) =>
      unreadExports(
        dir,
        ["harness.ts", "reached.ts", "served.ts", "spec.ts"].map((name) =>
          join(dir, "tests", name),
        ),
        [join(dir, "scripts", "harness.test.mjs")],
      ),
  );

  // A helper a spec imports, a constant a root suite reads by a `.ts` path and a declaration
  // another module re-exports keep the keyword. A companion type, a constant and a re-export
  // nothing names do not, and a module reached whole is spared whole. The default export is
  // judged by nobody.
  expect(surplus.map(({ file, name, shape }) => `${file} ${name} (${shape})`).sort()).toEqual([
    "tests/harness.ts HarnessPage (declaration)",
    "tests/harness.ts neverRead (declaration)",
    "tests/harness.ts served (re-export)",
  ]);
  expect(checked).toBe(8);
});

test("the reader recognises the export shapes the rule is stated over", () => {
  // The predicate's control. A matcher exercised only against the tree it walks is a matcher
  // nobody has tested: it reports whatever it reports, and a clean tree and a broken reader are
  // the same output. Each line here is a shape the rule above depends on telling apart.
  expect([...exportsIn("export const X = 1;\n").local.keys()]).toEqual(["X"]);
  expect([...exportsIn("export function X(): void {}\n").local.keys()]).toEqual(["X"]);
  expect([...exportsIn("export class X {}\n").local.keys()]).toEqual(["X"]);
  expect([...exportsIn("export interface X {\n  a: 1;\n}\n").local.keys()]).toEqual(["X"]);
  expect([...exportsIn("export type X = 1;\n").local.keys()]).toEqual(["X"]);

  // A declaration without the keyword is not an export, which is the whole repair this gate
  // asks for — a reader that counted these would demand a fix and then fail it.
  expect([...exportsIn("const X = 1;\n").local.keys()]).toEqual([]);
  expect([...exportsIn("// export const X = 1;\n").local.keys()]).toEqual([]);
  expect([...exportsIn("/** export const X = 1; */\n").local.keys()]).toEqual([]);

  // A re-export is a different shape and is reported as one: on a barrel it publishes, and
  // three directories down it is the thing this gate removes.
  expect([...exportsIn('export { X } from "./x.js";\n').reexported.keys()]).toEqual(["X"]);
  expect([...exportsIn('export type { X } from "./x.js";\n').reexported.keys()]).toEqual(["X"]);
  expect([...exportsIn("export { X };\n").reexported.keys()]).toEqual(["X"]);
  expect([...exportsIn('export { X as Y } from "./x.js";\n').reexported.keys()]).toEqual(["Y"]);
  expect(exportsIn('export { X as Y } from "./x.js";\n').reexported.get("Y")?.original).toBe("X");

  // And the two star forms, which reachability turns on: the wholesale one contributes no name
  // of its own, and the namespace one contributes exactly one.
  expect(exportsIn('export * from "./x.js";\n').stars).toEqual(["./x.js"]);
  expect([...exportsIn('export * from "./x.js";\n').local.keys()]).toEqual([]);
  expect(exportsIn('export * as ns from "./x.js";\n').stars).toEqual(["./x.js"]);
  expect([...exportsIn('export * as ns from "./x.js";\n').local.keys()]).toEqual(["ns"]);
});

/** A package of modules under a directory of its own, removed when `read` has answered. */
const withModules = (files, read) => {
  const dir = mkdtempSync(join(tmpdir(), "mtya-surplus-"));

  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), text);
    }

    return read(dir);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

test("the reader names what a module loaded by `await import()` is read for", () => {
  // A module bound whole, `const loaded = await import("./x.js")`, says which of its symbols
  // are needed by the members it is read through, exactly as `import * as` does. The binding's
  // own declaration is no use of it: read as one, it would widen every such module to "every
  // export is used" and the rule would judge nothing in it.
  const target = "export const used = 1;\nexport const neverRead = 2;\n";
  const namesRead = (reader) =>
    withModules({ "reader.ts": reader, "target.ts": target }, (dir) =>
      importsOf(join(dir, "reader.ts"))
        .map(({ name }) => name)
        .sort(),
    );

  expect(namesRead('const loaded = await import("./target.js");\nloaded.used;\n')).toEqual([
    "used",
  ]);
  expect(
    namesRead(
      'const loaded = await import("./target.js");\n' +
        "type Shape = typeof loaded.used;\n" +
        "export const read = (): Shape => loaded.used;\n",
    ),
  ).toEqual(["used"]);

  // Passed on, spread or indexed, the binding is read for names no syntax states, and the
  // module widens.
  for (const passedOn of ["consume(loaded);", "const copy = { ...loaded };", "loaded[key];"]) {
    expect(
      namesRead(`const loaded = await import("./target.js");\n${passedOn}\n`),
      passedOn,
    ).toEqual(["*"]);
  }

  // The two shapes that name their members where they are loaded.
  expect(namesRead('const { used } = await import("./target.js");\n')).toEqual(["used"]);
  expect(namesRead('(await import("./target.js")).used;\n')).toEqual(["used"]);
});

test("the reader names what each form of import takes, and widens a module a mock names", () => {
  const read = (reader) =>
    withModules(
      {
        "dir/index.ts": "export const inDirectory = 1;\n",
        "reader.ts": reader,
        "target.ts": "export const used = 1;\nexport default used;\n",
      },
      (dir) =>
        importsOf(join(dir, "reader.ts"))
          .map(({ file, name }) => `${file.slice(dir.length + 1)} ${name}`)
          .sort(),
    );

  expect(read('import { used } from "./target.js";\n')).toEqual(["target.ts used"]);
  // A renamed import takes the name the module declares, not the one the reader gave it.
  expect(read('import { used as mine } from "./target.js";\n')).toEqual(["target.ts used"]);
  expect(read('import used from "./target.js";\n')).toEqual(["target.ts default"]);
  expect(read('import * as target from "./target.js";\ntarget.used;\n')).toEqual([
    "target.ts used",
  ]);
  expect(read('import * as target from "./target.js";\nconsume(target);\n')).toEqual([
    "target.ts *",
  ]);
  expect(read('export { used as published } from "./target.js";\n')).toEqual(["target.ts used"]);
  // A mock names a module and never a symbol, so every export of it is spared.
  // Written in two halves, so that no gate takes this text for a mock of this suite's own.
  expect(read(`${"vi"}.mock("./target.js", () => ({ used: 2 }));\n`)).toEqual(["target.ts *"]);
  // A script is named by the extension it has on the disk, since nothing builds it.
  expect(
    withModules({ "lib/rules.mjs": "export const used = 1;\n", "reader.mjs": "" }, (dir) =>
      resolveSpecifier(join(dir, "reader.mjs"), "./lib/rules.mjs")?.slice(dir.length + 1),
    ),
  ).toBe("lib/rules.mjs");
  // A directory names its `index`, and a bare specifier names nothing of this tree.
  expect(read('import { inDirectory } from "./dir";\nimport { useState } from "react";\n')).toEqual(
    ["dir/index.ts inDirectory"],
  );
});

test("the surface follows a name to its declaration, through a rename, a local re-export and a star", () => {
  const { file, surface } = withModules(
    {
      "package.json": JSON.stringify({
        exports: { ".": { "@mountaya/source": "./src/index.ts" } },
        name: "@mountaya/fixture",
      }),
      "src/a.ts": "export const declared = 1;\nexport const unpublished = 2;\n",
      "src/b.ts": 'import { local } from "./c.js";\nexport { local };\n',
      "src/c.ts": "export const local = 3;\n",
      "src/generated.gen.ts": "export const operation = 4;\n",
      "src/index.ts":
        'export { declared as renamed } from "./relay.js";\n' +
        'export { local } from "./b.js";\n' +
        'export * as operations from "./generated.gen.js";\n' +
        'export { looped } from "./loop.js";\n',
      "src/loop.ts": 'export { looped } from "./loopBack.js";\n',
      "src/loopBack.ts": 'export { looped } from "./loop.js";\n',
      "src/relay.ts": 'export { declared } from "./a.js";\n',
    },
    (dir) => {
      // The walk names a module by the path it was reached by, which a temporary directory
      // spells through a link on macOS.
      const root = realpathSync(dir);

      return {
        file: resolveSpecifier(join(root, "src", "index.ts"), "./relay.js")?.slice(root.length + 1),
        surface: [...publicSurface(root)]
          .map((key) => key.slice(root.length + 1).replace("\u0000", " "))
          .sort(),
      };
    },
  );

  expect(file).toBe("src/relay.ts");
  // Every link of a chain is public, the declaration and each module it passes through. Two
  // barrels that re-export each other end where the walk has been, and a namespace star makes
  // every name of its module public.
  expect(surface).toEqual([
    "src/a.ts declared",
    "src/b.ts local",
    "src/c.ts local",
    "src/generated.gen.ts *",
    "src/generated.gen.ts operation",
    "src/index.ts local",
    "src/index.ts looped",
    "src/index.ts operations",
    "src/index.ts renamed",
    "src/loop.ts looped",
    "src/loopBack.ts looped",
    "src/relay.ts declared",
  ]);
});

test("a package's files are its sources, its shared test helpers and its scripts", () => {
  const files = withModules(
    {
      "scripts/generate.ts": "",
      "scripts/notes.md": "",
      "src/index.ts": "",
      "src/rules/a.test.ts": "",
      "test/helpers.tsx": "",
    },
    (dir) =>
      packageFiles(dir)
        .map((file) => file.slice(dir.length + 1))
        .sort(),
  );

  expect(files).toEqual([
    "scripts/generate.ts",
    "src/index.ts",
    "src/rules/a.test.ts",
    "test/helpers.tsx",
  ]);
});

test("an entry point whose source is not where its manifest says is refused by name", () => {
  // An entry left out of the walk publishes nothing as far as the walk knows, so every symbol
  // behind it reads as surplus, or the package reads as clean with one barrel fewer.
  const manifest = (entry) =>
    JSON.stringify({
      exports: { ".": { "@mountaya/source": "./src/index.ts" }, "./geo": entry },
      name: "@mountaya/fixture",
    });

  expect(() =>
    withModules(
      {
        "package.json": manifest({ "@mountaya/source": "./src/geo/indx.ts" }),
        "src/geo/index.ts": "export {};\n",
        "src/index.ts": "export {};\n",
      },
      entryPoints,
    ),
  ).toThrow("@mountaya/fixture ./geo names ./src/geo/indx.ts, which is not on the disk");
  expect(() =>
    withModules(
      {
        "package.json": manifest({ import: "./dist/geo/index.js" }),
        "src/index.ts": "export {};\n",
      },
      entryPoints,
    ),
  ).toThrow("@mountaya/fixture ./geo names no module under `@mountaya/source`");

  // A published file is no entry point, and names no source.
  expect(
    withModules(
      {
        "package.json": JSON.stringify({
          exports: {
            ".": { "@mountaya/source": "./src/index.ts" },
            "./package.json": "./package.json",
            "./styles.css": "./dist/styles.css",
          },
          name: "@mountaya/fixture",
        }),
        "src/index.ts": "export {};\n",
      },
      (dir) => entryPoints(dir).map(({ subpath }) => subpath),
    ),
  ).toEqual(["."]);
});

test("the count is of the exports the rule judged, and of no other", () => {
  // The count is the walk's positive control, so it counts what the walk answered for: a
  // declaration of a hand-written module, and a re-export of one that is no barrel. A generated
  // module is skipped by the rule and a barrel's re-export is the publication itself, and a
  // count that held either would stay above its floor with the judged half gone.
  const { checked, surplus } = withModules(
    {
      "packages/fixture/package.json": JSON.stringify({
        exports: { ".": { "@mountaya/source": "./src/index.ts" } },
        name: "@mountaya/fixture",
      }),
      "packages/fixture/src/index.ts": 'export { published } from "./rules/names.js";\n',
      "packages/fixture/src/rules/names.gen.ts":
        "export const generated = 1;\nexport const alsoGenerated = 2;\n",
      "packages/fixture/src/rules/names.ts":
        "export const published = 1;\n" +
        "export const surplus = 2;\n" +
        'export { generated } from "./names.gen.js";\n',
    },
    surplusExports,
  );

  expect(surplus.map(({ name, shape }) => `${name} (${shape})`).sort()).toEqual([
    "generated (re-export)",
    "surplus (declaration)",
  ]);
  expect(checked).toBe(3);
});

test("no hand-written module is published through a star", () => {
  // The walk above follows NAMED re-exports. A star publishes names it cannot enumerate, so the
  // completeness of the whole gate rests on where the stars point — and today every one of them
  // is in `@mountaya/client`'s two root barrels over a `*.gen.ts`, which the rule skips anyway.
  //
  // That is a property of the tree rather than a rule anyone wrote down, which is exactly the
  // kind of assumption that rots quietly. A star aimed at a hand-written module would publish
  // symbols this gate would then report as surplus — or worse, spare symbols it should report —
  // and the failure would look like a clean run.
  const stars = starTargets(ROOT);

  expect(stars.length, "the star walk found none at all, which means it is broken").toBeGreaterThan(
    0,
  );
  expect(
    stars.filter(({ target }) => !target.endsWith(".gen.ts")).sort(),
    "a star now points at a hand-written module, so the reachability walk is no longer " +
      "complete: republish those names explicitly, or teach the walk to follow a star",
  ).toEqual([]);
});

test("the walk reads source, never a build", () => {
  // The root gates run as plain vitest, outside the task graph, so nothing orders this suite against
  // a build — the arrangement `vitest.config.mts` declares the `@mountaya/source` condition for.
  // A walk that reached into `dist/` would be reading whatever the last build happened to leave
  // there, and would report a tree nobody edited.
  const walked = packageDirs(ROOT).flatMap(packageFiles);

  expect(walked.length).toBeGreaterThan(500);
  expect(walked.filter((file) => file.includes(`${"dist"}/`))).toEqual([]);
  expect(
    packageDirs(ROOT)
      .flatMap(entryPoints)
      .filter(({ barrel }) => barrel.includes("/dist/")),
  ).toEqual([]);
});
