import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";

import ts from "@typescript/typescript6";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { DECLARATION_NEEDS, DOM, entriesOf, LEGS } from "../consumer-install.mjs";

/**
 * The declarations a headless consumer checks name the DOM library only where a list says so.
 *
 * A Node program that takes `@mountaya/client`, `@mountaya/studio` or a renderer-free entry of
 * `@mountaya/elements` compiles with no DOM library, and with `skipLibCheck: false` it checks every
 * declaration those entries reach. One `HTMLElement` in a type three imports away is then
 * `Cannot find name` in the consumer's build, against a file they cannot edit. Nothing inside this
 * repository notices: every program here names the DOM library, so the name resolves in silence.
 *
 * `scripts/check/consumer-install.mjs` holds the rule where a consumer meets it, in an installed
 * application, and it is outside `verify` because it reaches the registry. So a declaration that
 * names a DOM global passes every gate inside `verify`: `@mountaya/studio/strings` taking a label
 * type from `@mountaya/elements/search`, whose declarations reach the marker options and
 * `HTMLElement`, is the path such a name arrives by. This gate asks the same question of
 * the same entries from inside the root suite, with no network: it reads the built declarations
 * through the workspace's own links, where every peer is installed, so the one need it can
 * observe is the DOM library. The client and the ambient GeoJSON namespace stay the matrix's.
 *
 * ## What it compiles
 *
 * Every entry the matrix's `node` leg type-checks: each module entry of the packages that leg
 * names, less the entries that draw or name the renderer's types, which check only where a
 * renderer is installed. Each entry is a program of its own, under the options the leg's
 * scaffold states with the DOM library taken out, and read through both `types` targets: a module
 * that imports it and one that requires it. A program reports on the declarations the packages
 * ship and on nothing else: a dependency's own declarations are the dependency's to hold.
 *
 * ## What it holds
 *
 * `DECLARATION_NEEDS` in `scripts/check/consumer-install.mjs` states each entry whose declarations
 * name something its package does not bring. An entry that names a DOM global and is not stated
 * there with `DOM` fails, by the names and the declaration file that holds them. An entry stated
 * with `DOM` whose declarations check without it fails as stale, as it does in the matrix. Anything
 * else the compiler reports in a shipped declaration fails too: it is a declaration that does not
 * check in the one tree where everything it could need is installed.
 *
 * Runs from the root suite, after the builds, because it reads `dist`: an entry that resolves to
 * no declaration file fails as unbuilt rather than passing as empty.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** The scaffold whose compiler options a Node consumer of the matrix compiles under. */
const SCAFFOLD = join(ROOT, "tests", "install", "node");

/** A library name that is one of the DOM's. */
const DOM_LIBRARY = /^(?:lib\.)?dom(?:\.|$)/i;

/** A global name the DOM library declares, at the start of a line of that library. */
const DOM_DECLARATION =
  /^(?:interface|declare var|declare function|declare namespace|type)\s+([A-Za-z_$][\w$]*)/gm;

/** Every global name the installed DOM library declares. */
const domNames = () =>
  new Set(
    [
      ...readFileSync(join(dirname(ts.getDefaultLibFilePath({})), "lib.dom.d.ts"), "utf8").matchAll(
        DOM_DECLARATION,
      ),
    ].map((match) => match[1]),
  );

/**
 * The options a Node consumer compiles under, read from a scaffold's `tsconfig.json`, with every
 * DOM library taken out of `lib`.
 */
const headlessOptions = (scaffold) => {
  const { config } = ts.readConfigFile(join(scaffold, "tsconfig.json"), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(
    { compilerOptions: config.compilerOptions },
    ts.sys,
    scaffold,
  );

  return {
    ...options,
    lib: (options.lib ?? []).filter((name) => !DOM_LIBRARY.test(name)),
    noEmit: true,
  };
};

/**
 * A reader of declarations: one program an entry, sharing every parsed file between them.
 *
 * `shipped` answers whether a file is one a package of this repository ships, which is where a
 * program's diagnostics are read. `diagnosticsOf(specifier, from)` compiles a module that imports
 * the specifier and one that requires it, as files beside `from`, and answers each diagnostic of a
 * shipped declaration as `{ code, file, message }`, with whether the specifier resolved at all.
 */
const declarationReader = (options, shipped) => {
  const parsed = new Map();
  const host = ts.createCompilerHost(options);
  const fromDisk = host.getSourceFile.bind(host);
  let roots = new Map();

  host.fileExists = (file) => roots.has(file) || ts.sys.fileExists(file);
  host.readFile = (file) => roots.get(file) ?? ts.sys.readFile(file);
  host.getSourceFile = (file, languageVersion, ...rest) => {
    if (roots.has(file)) {
      return ts.createSourceFile(file, roots.get(file), languageVersion, true);
    }

    if (!parsed.has(file)) {
      parsed.set(file, fromDisk(file, languageVersion, ...rest));
    }

    return parsed.get(file);
  };

  return {
    diagnosticsOf: (specifier, from) => {
      roots = new Map([
        [join(from, "entry.ts"), `import * as entry from "${specifier}";\n\nexport { entry };\n`],
        [join(from, "entry.cts"), `import entry = require("${specifier}");\n\nexport = entry;\n`],
      ]);

      const program = ts.createProgram([...roots.keys()], options, host);
      const own = [...roots.keys()].flatMap((file) =>
        program.getSemanticDiagnostics(program.getSourceFile(file)),
      );

      return {
        diagnostics: program
          .getSourceFiles()
          .filter((source) => shipped(source.fileName))
          .flatMap((source) => program.getSemanticDiagnostics(source))
          .map((diagnostic) => ({
            code: diagnostic.code,
            file: diagnostic.file.fileName,
            message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
          })),
        // TS2307 and its kin on the root module: the specifier names no declaration file.
        resolved: own.every(({ code }) => code !== 2307 && code !== 7016 && code !== 2882),
      };
    },
  };
};

/**
 * What one entry's diagnostics say of the DOM library: the DOM globals its shipped declarations
 * name, each with the file that names it, and every other diagnostic, as the compiler words it.
 */
const judge = (diagnostics, names, pathOf = (file) => file) => {
  const dom = new Set();
  const other = [];

  for (const { code, file, message } of diagnostics) {
    const name = /^Cannot find name '([^']+)'/.exec(message)?.[1];

    if (name !== undefined && names.has(name)) {
      dom.add(`${name} in ${pathOf(file)}`);
    } else {
      other.push(`${pathOf(file)}: TS${String(code)} ${message.split("\n")[0]}`);
    }
  }

  return { dom: [...dom].sort(), other: [...new Set(other)].sort() };
};

/** The planted trees of this suite, removed when it ends. */
const planted = [];

afterAll(() => {
  for (const directory of planted) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("the reader", () => {
  /** A planted consumer: one package under `node_modules`, with the declarations given. */
  const plant = (declarations) => {
    const root = mkdtempSync(join(tmpdir(), "declaration-needs-"));
    const home = join(root, "node_modules", "@probe", "shapes");
    planted.push(root);

    mkdirSync(home, { recursive: true });
    writeFileSync(
      join(home, "package.json"),
      JSON.stringify({
        exports: {
          ".": { import: { types: "./index.d.ts" }, require: { types: "./index.d.cts" } },
        },
        name: "@probe/shapes",
        version: "1.0.0",
      }),
    );
    for (const [file, text] of Object.entries(declarations)) {
      writeFileSync(join(home, file), text);
    }
    writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));

    return root;
  };

  /** The planted package's diagnostics, judged, under a library list. */
  const read = (declarations, lib = ["lib.es2023.d.ts"]) => {
    const root = plant(declarations);
    const options = {
      lib,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      noEmit: true,
      skipLibCheck: false,
      strict: true,
      types: [],
    };
    const { diagnostics, resolved } = declarationReader(options, (file) =>
      file.includes(`${sep}@probe${sep}`),
    ).diagnosticsOf("@probe/shapes", root);

    return { ...judge(diagnostics, domNames(), (file) => file.split(sep).at(-1)), resolved };
  };

  const QUIET = "export interface Shape {\n  readonly sides: number;\n}\n";
  const NAMES_DOM =
    'import type { Marker } from "./chunk.js";\n\nexport interface Shape {\n  marker: Marker;\n}\n';
  const CHUNK = "export interface Marker {\n  render: () => HTMLElement;\n  at: DOMRect;\n}\n";

  it("finds a DOM global a declaration reaches through a chunk, under import and under require", () => {
    // The positive control: the name is found three files from the entry, and by its own file.
    expect(read({ "chunk.d.ts": CHUNK, "index.d.cts": QUIET, "index.d.ts": NAMES_DOM })).toEqual({
      dom: ["DOMRect in chunk.d.ts", "HTMLElement in chunk.d.ts"],
      other: [],
      resolved: true,
    });
    expect(
      read({
        "chunk.d.cts": CHUNK,
        "index.d.cts": 'import type { Marker } from "./chunk.cjs";\n\nexport type { Marker };\n',
        "index.d.ts": QUIET,
      }),
    ).toEqual({
      dom: ["DOMRect in chunk.d.cts", "HTMLElement in chunk.d.cts"],
      other: [],
      resolved: true,
    });
  });

  it("finds none where the declarations name none, or where the program names the library", () => {
    expect(read({ "index.d.cts": QUIET, "index.d.ts": QUIET })).toEqual({
      dom: [],
      other: [],
      resolved: true,
    });
    expect(
      read({ "chunk.d.ts": CHUNK, "index.d.cts": QUIET, "index.d.ts": NAMES_DOM }, [
        "lib.es2023.d.ts",
        "lib.dom.d.ts",
      ]),
    ).toEqual({ dom: [], other: [], resolved: true });
  });

  it("reports what is no DOM name as it is, and an entry with no declaration as unresolved", () => {
    expect(
      read({
        "index.d.cts": QUIET,
        "index.d.ts": "export declare const shape: Polygon;\nexport type Sides = Missing.Count;\n",
      }),
    ).toEqual({
      dom: [],
      other: [
        "index.d.ts: TS2304 Cannot find name 'Polygon'.",
        "index.d.ts: TS2503 Cannot find namespace 'Missing'.",
      ],
      resolved: true,
    });
    expect(read({ "index.d.cts": QUIET }).resolved).toBe(false);
  });

  it("reads a scaffold's options with the DOM library taken out, and nothing else", () => {
    const root = mkdtempSync(join(tmpdir(), "declaration-needs-"));
    planted.push(root);
    writeFileSync(
      join(root, "tsconfig.json"),
      '{\n  // A comment, as the scaffolds carry.\n  "compilerOptions": {\n' +
        '    "lib": ["ES2023", "DOM", "DOM.Iterable"],\n    "skipLibCheck": false,\n' +
        '    "strict": true\n  }\n}\n',
    );

    const options = headlessOptions(root);

    expect(options.lib).toEqual(["lib.es2023.d.ts"]);
    expect(options.skipLibCheck).toBe(false);
    expect(options.strict).toBe(true);
  });
});

/**
 * How long the walk may take. It builds two programs an entry over the declarations the packages
 * ship, and `mountaya/platform`'s `make test` runs these suites concurrently with its own; the
 * ceiling catches a walk that never ends.
 */
const WALK_TIMEOUT_MS = 180_000;

describe("the declarations a Node consumer checks", () => {
  it(
    "name the DOM library where DECLARATION_NEEDS states it, and nowhere else",
    () => {
      const leg = LEGS.find(({ name }) => name === "node");
      const entries = entriesOf(leg).filter(({ typed }) => typed);
      const names = domNames();
      const packages = `${join(ROOT, "packages")}${sep}`;
      const reader = declarationReader(headlessOptions(SCAFFOLD), (file) =>
        file.startsWith(packages),
      );
      const stated = new Set(
        DECLARATION_NEEDS.filter(({ needs }) => needs.includes(DOM)).map(({ entry }) => entry),
      );
      const unbuilt = [];
      const unstated = [];
      const stale = [];
      const unchecked = [];

      for (const { key, specifier } of entries) {
        const { diagnostics, resolved } = reader.diagnosticsOf(specifier, SCAFFOLD);
        const { dom, other } = judge(diagnostics, names, (file) => file.slice(ROOT.length + 1));

        if (!resolved) {
          unbuilt.push(key);
          continue;
        }

        if (dom.length > 0 && !stated.has(key)) {
          unstated.push(`${key}: ${dom.join(", ")}`);
        }

        if (dom.length === 0 && stated.has(key)) {
          stale.push(key);
        }

        if (other.length > 0) {
          unchecked.push(`${key}: ${other.slice(0, 4).join("; ")}`);
        }
      }

      const exempt = entries.filter(({ key }) => stated.has(key)).length;

      // Printed before the assertions, so a list that grows is something a reader SEES on a red
      // run as well as a green one.
      console.log(
        `declaration-needs: ${entries.length} checked, ${exempt} exempt (DECLARATION_NEEDS ${exempt})`,
      );

      // Positive controls: a leg that named no package, or a reader that judged nothing, would
      // report a clean tree. The library is found to declare the name the rule was written for.
      expect(entries.length, "the node leg types almost no entry").toBeGreaterThan(20);
      expect(names.has("HTMLElement"), "the DOM library declares no HTMLElement").toBe(true);

      expect(
        unbuilt,
        "these entries resolve to no declaration file. Build the packages: this gate reads dist",
      ).toEqual([]);

      expect(
        unstated,
        "these entries ship declarations that name a DOM global, which a Node program that checks " +
          "them has no library for. Take the type from a home that names no DOM type, or state " +
          "the need in DECLARATION_NEEDS of scripts/check/consumer-install.mjs with its reason",
      ).toEqual([]);

      expect(
        stale,
        "DECLARATION_NEEDS states the DOM library for these entries, and their declarations check " +
          "without it. Delete the need; the list only shrinks",
      ).toEqual([]);

      expect(
        unchecked,
        "these entries ship a declaration the compiler refuses for another reason, in a tree " +
          "where every peer is installed",
      ).toEqual([]);
    },
    WALK_TIMEOUT_MS,
  );
});
