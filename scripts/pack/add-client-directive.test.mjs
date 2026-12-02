import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it, test } from "vite-plus/test";

import {
  carriesDirective,
  DIRECTIVE_FREE,
  directivesOf,
  loadedChunks,
  staleKeysOf,
} from "./add-client-directive.mjs";

/**
 * `scripts/pack/add-client-directive.mjs`, run as a React package's build runs it, over a `dist`
 * this suite writes.
 *
 * The script is the last step of a build and checks its own output, so a real build holds it
 * for the chunks that build happens to emit. What a real build never shows is a refusal: a
 * directive-free chunk that loads client code, a key that describes no file, a directory with
 * nothing to mark. Each is planted here, since a refusal that stopped firing would leave every
 * build green.
 */

const SCRIPT = join(import.meta.dirname, "add-client-directive.mjs");

/** The package the script's table leaves two chunks of unmarked, and one it leaves none of. */
const WITH_DIRECTIVE_FREE = "@mountaya/client-react";
const ALL_MARKED = "@mountaya/elements-react";

/** The directive-free chunks of {@link WITH_DIRECTIVE_FREE}, from its package root. */
const directiveFreePaths = Object.keys(DIRECTIVE_FREE)
  .filter((key) => key.startsWith(`${WITH_DIRECTIVE_FREE} `))
  .map((key) => key.slice(WITH_DIRECTIVE_FREE.length + 1))
  .sort();

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

/**
 * A package directory holding a manifest and the files given, keyed by their path from it.
 * `run` starts the script there, as `npm run build` does.
 */
const packageWith = (name, files) => {
  const root = mkdtempSync(join(tmpdir(), "add-client-directive-"));

  roots.push(root);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name }));

  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  return {
    read: (path) => readFileSync(join(root, path), "utf8"),
    root,
    run: () => spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: "utf8" }),
  };
};

/** A `dist` as a build of {@link WITH_DIRECTIVE_FREE} leaves it, with `query.js` as given. */
const builtWith = (queryModule, extra = {}) =>
  packageWith(WITH_DIRECTIVE_FREE, {
    "dist/chunk-AAAA.cjs": '"use strict";\nexports.shared = 1;\n',
    "dist/chunk-AAAA.js": "export const shared = 1;\n",
    "dist/index.cjs": '"use strict";\nconst shared = require("./chunk-AAAA.cjs");\n',
    "dist/index.js": 'import { shared } from "./chunk-AAAA.js";\nexport const root = shared;\n',
    "dist/query.cjs": '"use strict";\nexports.keys = () => ["itinerary"];\n',
    "dist/query.js": queryModule,
    ...extra,
  });

test("the table's two chunks are the ones this suite builds a package around", () => {
  // Every planted layout below writes these two paths. A table that named others would leave
  // each case failing as stale, for a reason no case states.
  expect(directiveFreePaths).toEqual(["dist/query.cjs", "dist/query.js"]);
});

describe("a build's chunks", () => {
  it("carry the directive, every one but the directive-free, and the run says how many", () => {
    const query = 'export const keys = () => ["itinerary"];\n';
    const { read, run } = builtWith(query);
    const result = run();

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(
      'add-client-directive: 4 chunk(s) carry "use client", 2 exempt (4 marked this run)\n',
    );

    expect(read("dist/index.js")).toBe(
      '"use client";\nimport { shared } from "./chunk-AAAA.js";\nexport const root = shared;\n',
    );
    // A CommonJS chunk keeps its own prologue under the directive.
    expect(read("dist/index.cjs").startsWith('"use client";\n"use strict";\n')).toBe(true);
    expect(read("dist/chunk-AAAA.js").startsWith('"use client";\n')).toBe(true);
    expect(read("dist/chunk-AAAA.cjs").startsWith('"use client";\n')).toBe(true);
    // The directive-free pair is byte for byte what the build wrote.
    expect(read("dist/query.js")).toBe(query);
    expect(read("dist/query.cjs")).toBe('"use strict";\nexports.keys = () => ["itinerary"];\n');
  });

  it("are all marked in a package the table leaves no chunk of, at any depth", () => {
    const { read, run } = packageWith(ALL_MARKED, {
      "dist/editor/index.js": "export const editor = 1;\n",
      "dist/index.d.ts": "export declare const root: number;\n",
      "dist/index.js": "export const root = 1;\n",
      "dist/styles.css": ".mtya { color: red; }\n",
    });
    const result = run();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("2 chunk(s) carry");
    expect(result.stdout).toContain("0 exempt (2 marked this run)");
    expect(read("dist/editor/index.js").startsWith('"use client";\n')).toBe(true);
    // A declaration and a stylesheet are no chunk.
    expect(read("dist/index.d.ts")).toBe("export declare const root: number;\n");
    expect(read("dist/styles.css")).toBe(".mtya { color: red; }\n");
  });

  it("move their sourcemap down one line, once, and a second run changes nothing", () => {
    const { read, run } = packageWith(ALL_MARKED, {
      "dist/index.js": "export const root = 1;\n//# sourceMappingURL=index.js.map\n",
      "dist/index.js.map": JSON.stringify({ mappings: "AAAA;AACA", version: 3 }),
    });

    expect(run().status).toBe(0);
    expect(JSON.parse(read("dist/index.js.map"))).toEqual({ mappings: ";AAAA;AACA", version: 3 });

    const marked = read("dist/index.js");
    const again = run();

    expect(again.status).toBe(0);
    expect(again.stdout).toContain("(0 marked this run)");
    expect(read("dist/index.js")).toBe(marked);
    expect(JSON.parse(read("dist/index.js.map")).mappings).toBe(";AAAA;AACA");
  });

  it("are marked with no map beside them, and beside a map this script cannot read", () => {
    const { read, run } = packageWith(ALL_MARKED, {
      "dist/broken.js": "export const broken = 1;\n",
      "dist/broken.js.map": "{ not json",
      "dist/index.js": "export const root = 1;\n",
      "dist/sectioned.js": "export const sectioned = 1;\n",
      "dist/sectioned.js.map": JSON.stringify({ sections: [], version: 3 }),
    });

    expect(run().status).toBe(0);
    expect(read("dist/index.js").startsWith('"use client";\n')).toBe(true);
    expect(read("dist/broken.js").startsWith('"use client";\n')).toBe(true);
    expect(read("dist/broken.js.map")).toBe("{ not json");
    // A map with no `mappings` string is left as it was.
    expect(JSON.parse(read("dist/sectioned.js.map"))).toEqual({ sections: [], version: 3 });
  });

  it("are left as they are where the directive already stands in the prologue", () => {
    const files = {
      "dist/afterComment.js":
        "// a banner\n/* and a block */\n\n'use client';\nexport const a = 1;\n",
      "dist/afterStrict.cjs": '"use strict";\n"use client";\nexports.a = 1;\n',
      "dist/noSemicolon.js": '"use client"\nexport const a = 1;\n',
    };
    const { read, run } = packageWith(ALL_MARKED, files);
    const result = run();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("3 chunk(s) carry");
    expect(result.stdout).toContain("(0 marked this run)");

    for (const [path, text] of Object.entries(files)) {
      expect(read(path), path).toBe(text);
    }
  });

  it("are marked where the words stand below the prologue, where they are no directive", () => {
    const { read, run } = packageWith(ALL_MARKED, {
      "dist/index.js": 'import { a } from "react";\n"use client";\nexport const root = a;\n',
    });

    expect(run().status).toBe(0);
    expect(read("dist/index.js").startsWith('"use client";\nimport { a } from "react";\n')).toBe(
      true,
    );
  });
});

describe("a directive-free chunk that reaches client code", () => {
  const refusal = /a directive-free chunk reaches client code:/;

  it.each([
    ["an import … from", 'import { shared } from "./chunk-AAAA.js";\n'],
    ["an import … from, minified", 'import{shared}from"./chunk-AAAA.js";\n'],
    ["an import for its side effects", 'import "./chunk-AAAA.js";\n'],
    ["an import for its side effects, minified", 'import"./chunk-AAAA.js";\n'],
    ["an export … from", 'export { shared } from "./chunk-AAAA.js";\n'],
    ["an import()", 'export const load = () => import("./chunk-AAAA.js");\n'],
    ["an import(), spaced", "export const load = () => import( './chunk-AAAA.js' );\n"],
  ])("is refused when it loads a marked chunk by %s", (_form, queryModule) => {
    const result = builtWith(queryModule).run();

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(refusal);
    expect(result.stderr).toContain(
      "dist/query.js loads dist/chunk-AAAA.js, which carries the directive",
    );
    expect(result.stderr).toContain("Build its entry with `splitting: false`");
  });

  it.each([
    ["a require()", 'const shared = require("./chunk-AAAA.cjs");\n'],
    ["a require(), spaced", "const shared = require( './chunk-AAAA.cjs' );\n"],
  ])("is refused when its CommonJS half loads one by %s", (_form, statement) => {
    const result = builtWith('export const keys = () => ["itinerary"];\n', {
      "dist/query.cjs": `"use strict";\n${statement}exports.keys = () => [shared];\n`,
    }).run();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "dist/query.cjs loads dist/chunk-AAAA.cjs, which carries the directive",
    );
  });

  it("is refused for a marked chunk it reaches through another, each by name", () => {
    const result = builtWith('import { near } from "./chunk-NEAR.js";\n', {
      "dist/chunk-NEAR.js":
        'import { shared } from "./chunk-AAAA.js";\nexport const near = shared;\n',
    }).run();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("dist/query.js loads dist/chunk-NEAR.js, which carries");
    expect(result.stderr).toContain("dist/query.js loads dist/chunk-AAAA.js, which carries");
  });

  it("is refused when it carries the directive itself", () => {
    const result = builtWith('"use client";\nexport const keys = () => ["itinerary"];\n').run();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("dist/query.js carries the directive; rebuild");
  });

  it("passes when it loads a package, its own directive-free half, or nothing this build emitted", () => {
    const result = builtWith(
      [
        'import { queryOptions } from "@tanstack/react-query";',
        'import "server-only";',
        'import { keys as legacy } from "./query.cjs";',
        'import { gone } from "./not-emitted.js";',
        "export const here = import.meta.url;",
        "export const meta = import.meta.dirname;",
        'export const keys = () => [queryOptions, legacy, gone, require("node:path")];',
        "",
      ].join("\n"),
    ).run();

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });
});

describe("a run with nothing to mark, or a table that describes no file", () => {
  it("is refused where there is no dist", () => {
    const result = packageWith(ALL_MARKED, {}).run();

    expect(result.status).toBe(1);
    expect(result.stderr).toBe(
      "add-client-directive: dist/ does not exist. Run this after the build, from the package root.\n",
    );
  });

  it("is refused where dist holds no chunk", () => {
    const result = packageWith(ALL_MARKED, { "dist/index.d.ts": "export {};\n" }).run();

    expect(result.status).toBe(1);
    expect(result.stderr).toBe(
      "add-client-directive: dist/ holds no .js or .cjs chunk. Nothing was marked.\n",
    );
  });

  it("is refused, and marks nothing, when a directive-free key names a chunk the build did not emit", () => {
    const { read, root, run } = packageWith(WITH_DIRECTIVE_FREE, {
      "dist/index.js": "export const root = 1;\n",
      "dist/query.js": 'export const keys = () => ["itinerary"];\n',
    });
    const result = run();

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "these DIRECTIVE_FREE keys name no chunk a build of theirs emits",
    );
    expect(result.stderr).toContain(`${WITH_DIRECTIVE_FREE} dist/query.cjs`);
    expect(result.stderr).not.toContain(`${WITH_DIRECTIVE_FREE} dist/query.js`);
    expect(read("dist/index.js")).toBe("export const root = 1;\n");
    expect(existsSync(join(root, "dist/query.cjs"))).toBe(false);
  });
});

describe("the keys that describe no file", () => {
  const directiveFree = {
    "@planted/marked dist/query.js": "The entry a server calls.",
    "@planted/other dist/keys.js": "Another package's.",
    "@planted/unmarked dist/query.js": "A package whose build does not run the script.",
  };
  const markedPackages = new Set(["@planted/marked", "@planted/other"]);

  it("names a package whose build does not run the script, whichever package is being built", () => {
    for (const packageName of ["@planted/marked", "@planted/other"]) {
      expect(
        staleKeysOf({
          chunkPaths: ["dist/query.js", "dist/keys.js"],
          directiveFree,
          markedPackages,
          packageName,
        }),
        packageName,
      ).toEqual(["@planted/unmarked dist/query.js"]);
    }
  });

  it("names a chunk the package being built did not emit, and no other package's", () => {
    expect(
      staleKeysOf({
        chunkPaths: ["dist/index.js"],
        directiveFree,
        markedPackages: new Set([...markedPackages, "@planted/unmarked"]),
        packageName: "@planted/marked",
      }),
    ).toEqual(["@planted/marked dist/query.js"]);
  });

  it("names nothing where every key describes a file", () => {
    expect(
      staleKeysOf({
        chunkPaths: ["dist/query.js"],
        directiveFree: { "@planted/marked dist/query.js": "The entry a server calls." },
        markedPackages,
        packageName: "@planted/marked",
      }),
    ).toEqual([]);
  });

  it("holds the script's own table to the manifests: every key names a package that runs it", () => {
    // The half of the rule that needs no build. The other half, a chunk the build did not emit,
    // is the build's to refuse, since only a build knows what it emitted.
    const packagesDirectory = join(import.meta.dirname, "..", "..", "packages");
    const running = new Set(
      readdirSync(packagesDirectory)
        .map((name) => join(packagesDirectory, name, "package.json"))
        .filter(existsSync)
        .map((path) => JSON.parse(readFileSync(path, "utf8")))
        .filter(
          (manifest) => manifest.scripts?.build?.includes("add-client-directive.mjs") === true,
        )
        .map((manifest) => manifest.name),
    );

    // The control: a walk that found no package would call every key stale.
    expect(running.size).toBeGreaterThan(1);
    expect(
      staleKeysOf({
        chunkPaths: directiveFreePaths,
        directiveFree: DIRECTIVE_FREE,
        markedPackages: running,
        packageName: WITH_DIRECTIVE_FREE,
      }),
    ).toEqual([]);

    for (const [key, why] of Object.entries(DIRECTIVE_FREE)) {
      expect(why, key).toMatch(/\S.*\.$/s);
    }
  });
});

describe("a chunk's directive prologue", () => {
  it("is every string statement before the first other one, past comments and blank lines", () => {
    expect(directivesOf('"use strict";\n"use client";\nconst a = 1;\n')).toEqual([
      "use strict",
      "use client",
    ]);
    expect(directivesOf("// banner\n/* block */\n\n'use client'\nexport {};\n")).toEqual([
      "use client",
    ]);
    expect(directivesOf('import "./a.js";\n"use client";\n')).toEqual([]);
    expect(directivesOf("")).toEqual([]);
  });

  it("carries the directive only where the prologue holds those words exactly", () => {
    expect(carriesDirective('"use strict";\n"use client";\n')).toBe(true);
    expect(carriesDirective('"use client ";\n')).toBe(false);
    expect(carriesDirective('const a = "use client";\n')).toBe(false);
    expect(carriesDirective("// 'use client';\nexport {};\n")).toBe(false);
  });
});

describe("the chunks a chunk loads", () => {
  it("are the relative specifiers that name a chunk this build emitted, and no other", () => {
    const { root } = packageWith(ALL_MARKED, {
      "dist/entry/index.js": [
        'import { a } from "../chunk-A.js";',
        'import"./local.js";',
        'export * from "../chunk-B.js";',
        'const lazy = () => import("../chunk-C.js");',
        'import { b } from "react";',
        'import { c } from "../not-emitted.js";',
        "const here = import.meta.url;",
        "",
      ].join("\n"),
    });
    const emitted = new Set(
      ["dist/chunk-A.js", "dist/chunk-B.js", "dist/chunk-C.js", "dist/entry/local.js"].map((path) =>
        join(root, path),
      ),
    );

    expect(loadedChunks(join(root, "dist/entry/index.js"), emitted)).toEqual(
      ["dist/chunk-A.js", "dist/entry/local.js", "dist/chunk-B.js", "dist/chunk-C.js"].map((path) =>
        join(root, path),
      ),
    );
  });
});
