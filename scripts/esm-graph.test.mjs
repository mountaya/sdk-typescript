import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

import { measure, walk, weigh } from "./lib/esmGraph.mjs";

/**
 * `lib/esmGraph.mjs` is what every bundle budget is read through, held here on built files this
 * suite plants.
 *
 * `bundle-size.test.mjs` runs it over the real builds and holds the numbers. It cannot hold the
 * walk: a chunk the walk stopped following would make an entry lighter, and a lighter entry
 * passes its budget. So each way a built file names another is planted once, in a directory of
 * its own, and the graph and its weight are asserted file by file.
 */

/** The planted builds of this suite, removed when it ends. */
const planted = [];

afterAll(() => {
  for (const directory of planted) {
    rmSync(directory, { force: true, recursive: true });
  }
});

/** A planted `dist`: the files given, by path from its root. */
const build = (files) => {
  const root = mkdtempSync(join(tmpdir(), "esm-graph-"));
  planted.push(root);

  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  return root;
};

/** A walk's two halves as paths from the planted root, in the order the walk reached them. */
const reached = (root, entry = "index.js") => {
  const { eager, lazy } = walk(join(root, entry));
  const fromRoot = (file) => file.slice(root.length + 1);

  return { eager: eager.map(fromRoot), lazy: lazy.map(fromRoot) };
};

describe("the walk", () => {
  it("follows an import, a side-effect import and a re-export, in the order it reaches them", () => {
    const root = build({
      "chunk-a.js": 'import "./nested/chunk-c.js";\nexport const a = 1;\n',
      "chunk-b.js": "export const b = 2;\n",
      "index.js":
        'import "./side-effect.js";\nimport { a } from "./chunk-a.js";\n' +
        'export { b } from "./chunk-b.js";\nexport * from "./star.js";\nexport const own = a;\n',
      "nested/chunk-c.js": 'import { b } from "../chunk-b.js";\nexport const c = b;\n',
      "side-effect.js": "globalThis.planted = true;\n",
      "star.js": "export const star = 3;\n",
    });

    expect(reached(root)).toEqual({
      eager: [
        "index.js",
        "side-effect.js",
        "chunk-a.js",
        "nested/chunk-c.js",
        "chunk-b.js",
        "star.js",
      ],
      lazy: [],
    });
  });

  it("puts what an import() reaches in the lazy half, and what both halves reach in the eager one", () => {
    const root = build({
      "index.js":
        'import { shared } from "./shared.js";\n' +
        'export const load = () => import("./lazy.js");\nexport const own = shared;\n',
      "lazy-only.js": 'export const only = () => import("./later.js");\n',
      "lazy.js":
        'import { shared } from "./shared.js";\nimport { only } from "./lazy-only.js";\n' +
        "export const feature = [shared, only];\n",
      "later.js": "export const later = 1;\n",
      "shared.js": "export const shared = 1;\n",
    });

    // The shared chunk is loaded with the entry, so the lazy request that names it again
    // fetches nothing for it.
    expect(reached(root)).toEqual({
      eager: ["index.js", "shared.js"],
      lazy: ["lazy.js", "lazy-only.js", "later.js"],
    });
  });

  it("reads a file named both ways as eager, wherever the two namings sit", () => {
    const root = build({
      "both.js": "export const both = 1;\n",
      "index.js":
        'import { both } from "./both.js";\nimport { other } from "./other.js";\n' +
        'export const again = () => import("./both.js");\nexport const own = [both, other];\n',
      // The lazy naming is in another file than the static one.
      "other.js": 'export const other = () => import("./index.js");\n',
    });

    expect(reached(root)).toEqual({ eager: ["index.js", "both.js", "other.js"], lazy: [] });
  });

  it("follows no bare specifier, no missing file, and no specifier a comment or a string spells", () => {
    const root = build({
      "index.js":
        'import maplibregl from "maplibre-gl";\nimport { gone } from "./gone.js";\n' +
        '// import { never } from "./never.js";\n/** import("./never.js") */\n' +
        'export const text = \'from "./never.js"\';\nexport const template = `import("./never.js")`;\n' +
        'export const load = () => import("zod");\nexport const own = [maplibregl, gone];\n',
      "never.js": "export const never = 1;\n",
    });

    expect(reached(root)).toEqual({ eager: ["index.js"], lazy: [] });
  });
});

describe("the weight", () => {
  it("is nothing for no file, and more for more code", () => {
    const root = build({
      "index.js": 'import { a } from "./chunk.js";\nexport const own = a;\n',
      "chunk.js": `export const a = ${JSON.stringify("a".repeat(64) + "b".repeat(64))};\n`,
    });

    expect(weigh([])).toBe(0);
    expect(weigh([join(root, "index.js")])).toBeGreaterThan(0);
    expect(weigh([join(root, "index.js"), join(root, "chunk.js")])).toBeGreaterThan(
      weigh([join(root, "index.js")]),
    );
  });

  it("is the same for two builds that differ in their comments and in a chunk's name", () => {
    const code = (chunk) =>
      `import { a } from "./${chunk}";\nexport const load = () => import('./${chunk}');\n` +
      "export class Probe {\n  size = a;\n}\n";
    const commented = (chunk) =>
      `import { a } from "./${chunk}";\nexport const load = () => import('./${chunk}');\n` +
      "export class Probe {\n  /** The size a probe keeps, which the build leaves in its output. */\n" +
      "  size = a; // kept beside the member\n}\n";
    const first = build({
      "chunk-Cc4k641X.js": "export const a = 1;\n",
      "index.js": code("chunk-Cc4k641X.js"),
    });
    const second = build({
      "chunk-Zq9_p-2R.js": "/* A header the build kept. */\nexport const a = 1;\n",
      "index.js": commented("chunk-Zq9_p-2R.js"),
    });
    const weightOf = (root) => {
      const { eager } = walk(join(root, "index.js"));

      return weigh(eager);
    };

    expect(weightOf(second)).toBe(weightOf(first));

    // The control on that equality: a build that differs in its code weighs differently.
    const third = build({
      "chunk-Cc4k641X.js": "export const a = 1;\n",
      "index.js": `${code("chunk-Cc4k641X.js")}export const more = "one more export";\n`,
    });

    expect(weightOf(third)).toBeGreaterThan(weightOf(first));
  });

  it("is measured a half at a time, with each half's files named from the root, sorted", () => {
    const root = build({
      "dist/b-chunk.js": "export const b = 1;\n",
      "dist/index.js":
        'import { b } from "./b-chunk.js";\nexport const load = () => import("./a-lazy.js");\n' +
        "export const own = b;\n",
      "dist/a-lazy.js": "export const feature = 1;\n",
    });
    const measured = measure(root, join(root, "dist", "index.js"));

    expect(measured.eagerFiles).toEqual(["dist/b-chunk.js", "dist/index.js"]);
    expect(measured.lazyFiles).toEqual(["dist/a-lazy.js"]);
    expect(measured.eager).toBe(
      weigh([join(root, "dist", "index.js"), join(root, "dist", "b-chunk.js")]),
    );
    expect(measured.lazy).toBe(weigh([join(root, "dist", "a-lazy.js")]));
  });
});
