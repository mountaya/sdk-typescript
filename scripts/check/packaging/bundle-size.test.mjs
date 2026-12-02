import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

import { afterAll, describe, expect, it, vi } from "vite-plus/test";

import { isModuleSubpath } from "../../lib/moduleSubpaths.mjs";
import { measure } from "./esmGraph.mjs";

/**
 * What a consumer downloads: each published entry point's graph, each published stylesheet, and
 * the example applications built from the published packages, in gzip bytes.
 *
 * Every other gate in this repository answers a question about shape: which names are published,
 * which packages a graph reaches, which conditions resolve where. None of them notices the failure
 * this one exists for: a helper imported from the wrong side of a boundary, a barrel that stopped
 * tree-shaking, an icon table that arrived in a renderer-free entry, a composed sheet that took a
 * sibling's rules twice. Each compiles and passes every never-rule, and each lands as a slower
 * first paint in somebody's application.
 *
 * **Two measures, for two questions.** A per-entry budget is a tripwire: it names the entry a leak
 * arrived through. It weighs this repository's own code, unminified, with externals left out, so it
 * says little about cost. An application budget states the cost: `CONSUMER_APPS` are built the way
 * a consumer builds them, minified, tree-shaken, from the published `dist`, with every dependency
 * counted.
 *
 * **An entry is measured over its graph, not its file.** The bundler splits what entries share into
 * chunks, so an entry file is a list of re-exports and the bytes are elsewhere. `esmGraph.mjs`
 * follows every relative specifier transitively, takes each chunk's comments out, names each chunk
 * by its place in the walk rather than by its hash, and gzips what it reaches, concatenated. So a
 * sentence added to a docblock moves no number here. Externals are followed nowhere: maplibre-gl
 * inside `@mountaya/elements` is a separate install, and the application budgets are where it
 * counts.
 *
 * **Eager and lazy are counted apart.** `gz` is what an import costs; `lazy` is what sits behind an
 * `import()` and is fetched when a feature runs. Summing them would hide a code-split boundary: the
 * number would not move the day somebody deleted one. An application's `initial` and `lazy` halves
 * are the same split over its built chunks, and its `css` is every stylesheet it emits.
 *
 * **A stylesheet is weighed as the file a consumer imports**, gzipped with its comments taken out,
 * since a composed sheet's banner is a comment and a consumer's build drops it.
 *
 * **A budget carries headroom, by one rule.** The bundler moves its split points whenever any entry's
 * module set changes, so a figure moves by a few percent with no change to the entry's own code.
 * {@link budgetFor} states the budget for a figure, and the failure, the advice and the report all
 * answer by it, so following any of them leaves the same headroom.
 *
 * **The budgets are a ratchet, hand-written on purpose.** A gate that rewrote its own numbers would
 * record whatever the last build produced and call it the intention. Going over fails and names the
 * budget the figure restates to; coming under {@link SLACK} of a budget warns with the budget the
 * rule gives, so a person who can say why it moved tightens it. `BUNDLE_SIZE=report` prints every
 * figure beside its budget and its restated budget. A raise is explained in the commit and the
 * changeset that make it.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const BUDGETS = JSON.parse(readFileSync(join(import.meta.dirname, "bundle-budgets.json"), "utf8"));

/**
 * The applications whose download is budgeted: the assembled studio, a headless studio drawn with
 * its host's own markup, and one map with no studio. Each is an example under `examples/` with an
 * `index.html` Vite builds.
 */
const CONSUMER_APPS = ["elements-react-map", "studio-headless", "studio-vite"];

/** The fraction of a budget below which the number is asking to be tightened. */
const SLACK = 0.8;

const KB = 1024;

/** The share of a figure its budget leaves above it. */
const HEADROOM_SHARE = 0.03;

/** The least headroom a budget leaves above its figure, in bytes. */
const HEADROOM_FLOOR_BYTES = 512;

/** How long one application's build may take, in milliseconds. */
const APP_BUILD_TIMEOUT_MS = 120_000;

/**
 * budgetFor answers the budget, in whole kilobytes, a measured figure is stated at: the figure plus
 * its headroom, rounded up.
 *
 * The headroom is {@link HEADROOM_SHARE} of the figure or {@link HEADROOM_FLOOR_BYTES}, whichever
 * is larger. The share clears the spread a multi-chunk entry shows when the bundler moves its split
 * points, and the floor clears a small entry's, so a budget fails on growth and not on the
 * bundler's order.
 *
 * @param bytes The measured figure.
 * @returns The budget in kilobytes, never below one.
 */
const budgetFor = (bytes) =>
  Math.max(1, Math.ceil((bytes + Math.max(HEADROOM_FLOOR_BYTES, HEADROOM_SHARE * bytes)) / KB));

/**
 * tighterBudget answers the budget, in kilobytes, a figure could be restated at, or null when no
 * advice is owed.
 *
 * Advice is owed when the figure sits under {@link SLACK} of its budget and {@link budgetFor} gives
 * a smaller one, so the advice never asks for a budget with less headroom than the rule leaves.
 *
 * @param bytes The measured figure.
 * @param budgetKb The budget it is measured against.
 * @returns The restated budget, or null.
 */
const tighterBudget = (bytes, budgetKb) => {
  const restated = budgetFor(bytes);

  return restated < budgetKb && bytes < budgetKb * KB * SLACK ? restated : null;
};

/**
 * What each half a budget may state is called in a sentence, and what a half that grows with no
 * budget is. `gz` and `initial` are always budgeted; `lazy` and `css` only where they hold bytes.
 */
const HALVES = {
  css: { grew: "a stylesheet", label: (subject) => `${subject}'s stylesheets` },
  gz: { label: (subject) => subject },
  initial: { label: (subject) => `${subject}'s initial JavaScript` },
  lazy: { grew: "a code-split boundary", label: (subject) => `${subject}'s lazy half` },
};

/** A figure in bytes, with its kilobytes beside it. */
const measured = (bytes) => `${bytes} bytes (${(bytes / KB).toFixed(1)} KB)`;

/**
 * overBudget answers the sentences that say how one measured subject stands over its budget, one
 * per half that is over, or none.
 *
 * Every half is judged before any is reported. Two assertions in a row state the first that fails
 * and stop, so a subject over two halves would show one of them. Each sentence gives the bytes
 * measured and the budget {@link budgetFor} restates them at.
 *
 * @param budget The subject's budget, in kilobytes by half.
 * @param halves Each measured half: its bytes and the files behind them.
 * @param subject What is measured, as a sentence names it.
 * @returns The sentences, in the order the halves are given.
 */
const overBudget = ({ budget, halves, subject }) =>
  Object.entries(halves).flatMap(([half, { bytes, files }]) => {
    const words = HALVES[half];
    const kb = budget[half];

    if (kb === undefined && words.grew === undefined) {
      return [`${subject} has no "${half}" budget. Record it as "${half}": ${budgetFor(bytes)}.`];
    }

    if (kb === undefined) {
      return bytes > 0
        ? [
            `${subject} grew ${words.grew} reaching ${files.join(", ")}, ${measured(bytes)}. ` +
              `Record it as "${half}": ${budgetFor(bytes)} in its budget.`,
          ]
        : [];
    }

    return bytes > kb * KB
      ? [
          `${words.label(subject)} is ${measured(bytes)} against its ${kb} KB budget, across ` +
            `${files.length} file(s). Find what it started reaching, or restate it at ` +
            `${budgetFor(bytes)} KB in scripts/check/packaging/bundle-budgets.json and say why.`,
        ]
      : [];
  });

/**
 * advice answers the sentences that ask for a budget to be tightened: one per half that sits under
 * {@link SLACK} of its budget, and one per optional half budgeted with nothing in it.
 *
 * @param budget The subject's budget, in kilobytes by half.
 * @param halves Each measured half's bytes.
 * @param subject What is measured, as a sentence names it.
 * @returns The sentences, in the order the halves are given.
 */
const advice = ({ budget, halves, subject }) =>
  Object.entries(halves).flatMap(([half, { bytes }]) => {
    const words = HALVES[half];
    const kb = budget[half];

    if (kb === undefined) {
      return [];
    }

    if (bytes === 0 && words.grew !== undefined) {
      return [`bundle-size: ${words.label(subject)} is empty: drop "${half}" from its budget.`];
    }

    const tighter = tighterBudget(bytes, kb);

    return tighter === null
      ? []
      : [
          `bundle-size: ${words.label(subject)} is ${(bytes / KB).toFixed(1)} KB against its ` +
            `${kb} KB budget: restate it at ${tighter} KB.`,
        ];
  });

/**
 * A stylesheet's text as it would read had no comment been written in it. A `/*` inside a quoted
 * string is the string's, and stays.
 */
const cssWithoutComments = (text) => {
  let code = "";
  let from = 0;
  let at = 0;

  while (at < text.length) {
    const char = text[at];

    if (char === '"' || char === "'") {
      at += 1;
      while (at < text.length && text[at] !== char) {
        at += text[at] === "\\" ? 2 : 1;
      }
      at += 1;
    } else if (char === "/" && text[at + 1] === "*") {
      const end = text.indexOf("*/", at + 2);
      code += text.slice(from, at);
      at = end === -1 ? text.length : end + 2;
      from = at;
    } else {
      at += 1;
    }
  }

  return code + text.slice(from);
};

/** What a stylesheet weighs: gzip of its text with its comments taken out. */
const sheetWeight = (text) => gzipSync(Buffer.from(cssWithoutComments(text))).byteLength;

/** A package's manifest, by its published name. */
const manifestOf = (name) =>
  JSON.parse(
    readFileSync(join(ROOT, "packages", name.replace("@mountaya/", ""), "package.json"), "utf8"),
  );

/**
 * Every published code entry point of a package, mapped to the file a consumer's bundler
 * actually loads.
 *
 * Read out of the `exports` map rather than derived from the subpath. The two are usually the
 * same (`./map` is `dist/map/index.js`), and `@mountaya/client`'s `./browser` is `dist/browser.js`,
 * which a derivation gets wrong in the quietest available way: the file does not exist, the walk
 * reaches nothing, and an unmeasured entry reads as an entry within budget.
 */
const entryPoints = (name) =>
  Object.fromEntries(
    Object.entries(manifestOf(name).exports)
      .filter(([subpath]) => isModuleSubpath(subpath))
      .map(([subpath, entry]) => [subpath, entry.import.default]),
  );

/** Every stylesheet a package publishes, mapped to its file. */
const stylesheets = (name) =>
  Object.fromEntries(
    Object.entries(manifestOf(name).exports).filter(([subpath]) => subpath.endsWith(".css")),
  );

/**
 * halvesOf splits a built application's Vite manifest into what its page loads and what a feature
 * fetches later, weighing each file on its own, since a browser fetches each as a request of its
 * own.
 *
 * `initial` is every entry chunk and what its static imports reach; `lazy` is every other script;
 * `css` is every stylesheet a chunk lists. A script a chunk emits as an asset (the map's worker)
 * is `initial` when a chunk the entries reach names it, and `lazy` otherwise.
 *
 * @param manifest The parsed `.vite/manifest.json`.
 * @param weigh Answers one emitted file's gzip bytes.
 * @returns Each half's bytes and sorted files.
 */
const halvesOf = (manifest, weigh) => {
  const isScript = (file) => /\.m?js$/.test(file);
  const scriptsOf = (chunk) => [chunk.file, ...(chunk.assets ?? [])].filter(isScript);
  const initial = new Set();
  const visited = new Set();

  const visit = (key) => {
    const chunk = manifest[key];
    if (chunk === undefined || visited.has(key)) {
      return;
    }

    visited.add(key);
    for (const file of scriptsOf(chunk)) {
      initial.add(file);
    }
    for (const imported of chunk.imports ?? []) {
      visit(imported);
    }
  };

  for (const [key, chunk] of Object.entries(manifest)) {
    if (chunk.isEntry === true) {
      visit(key);
    }
  }

  const chunks = Object.values(manifest);
  const half = (files) => {
    const sorted = [...new Set(files)].sort();

    return { bytes: sorted.reduce((sum, file) => sum + weigh(file), 0), files: sorted };
  };

  return {
    initial: half(initial),
    lazy: half(chunks.flatMap(scriptsOf).filter((file) => !initial.has(file))),
    css: half(chunks.flatMap((chunk) => chunk.css ?? [])),
  };
};

/**
 * Builds every package whose root entry is missing from `dist`, each after the packages it depends
 * on. `npm test` has built every package before the root suite starts (each package's `test` task
 * depends on its `build`), so this is for a run of the suite alone, as
 * `npm run test:scripts -- scripts/check/packaging/bundle-size.test.mjs` makes.
 */
const ensureBuilt = () => {
  const built = new Set();

  const build = (name) => {
    if (built.has(name)) {
      return;
    }

    built.add(name);
    const manifest = manifestOf(name);
    for (const dependency of Object.keys({
      ...manifest.dependencies,
      ...manifest.peerDependencies,
    })) {
      if (dependency in BUDGETS.packages) {
        build(dependency);
      }
    }

    const root = join(ROOT, "packages", name.replace("@mountaya/", ""));
    if (!existsSync(join(root, entryPoints(name)["."]))) {
      execFileSync("npm", ["run", "build"], { cwd: root, stdio: "pipe" });
    }
  };

  for (const name of Object.keys(BUDGETS.packages)) {
    build(name);
  }
};

/**
 * buildApp builds one example as a consumer's bundler builds it, and answers its halves.
 *
 * `configFile: false` is what makes it a consumer's build: the example's own config resolves the
 * packages' source through `@mountaya/source`, and a consumer's bundler resolves the published
 * `dist`. Vite and its React plugin are resolved from the example, as its own build resolves them.
 * The runner sets `NODE_ENV` to `test`, which Vite would carry into the bundle and React would read
 * as a development build, so the build runs under `production`, as a consumer's does.
 */
const buildApp = async (app) => {
  const root = join(ROOT, "examples", app);
  const resolveFrom = createRequire(join(root, "package.json"));
  const { build } = await import(pathToFileURL(resolveFrom.resolve("vite")).href);
  const { default: react } = await import(
    pathToFileURL(resolveFrom.resolve("@vitejs/plugin-react")).href
  );
  const outDir = mkdtempSync(join(tmpdir(), "bundle-size-app-"));
  vi.stubEnv("NODE_ENV", "production");

  try {
    await build({
      build: { emptyOutDir: true, manifest: true, outDir },
      configFile: false,
      logLevel: "silent",
      mode: "production",
      plugins: [react()],
      root,
    });

    return halvesOf(
      JSON.parse(readFileSync(join(outDir, ".vite", "manifest.json"), "utf8")),
      (file) => gzipSync(readFileSync(join(outDir, file))).byteLength,
    );
  } finally {
    rmSync(outDir, { force: true, recursive: true });
  }
};

describe("the measure", () => {
  /** A built graph in a directory of its own, removed when the case is done with it. */
  const withGraph = (files, read) => {
    const root = mkdtempSync(join(tmpdir(), "bundle-size-"));

    try {
      for (const [name, text] of Object.entries(files)) {
        writeFileSync(join(root, name), text);
      }

      return read(root);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  };

  const ENTRY =
    'import { a } from "./chunk-a.js";\nexport const load = () => import("./lazy.js");\nexport { a };\n';
  const CHUNK =
    "const a = (value) => `// not a comment: ` + value;\n" +
    "const pattern = /\\/\\*[^*]*\\*\\//;\n" +
    "export { a, pattern };\n";
  const LAZY = 'export const heavy = "https://example.com/a";\n';

  it("holds a budget that code meets when a doc comment would take it over", () => {
    withGraph({ "chunk-a.js": CHUNK, "index.js": ENTRY, "lazy.js": LAZY }, (root) => {
      const bare = measure(root, join(root, "index.js"));

      // The same code, documented: a doc comment over the chunk whose example writes an import
      // and an `import()` of a file that exists, a line comment inside it, one trailing code.
      writeFileSync(
        join(root, "chunk-a.js"),
        "/**\n * a formats a value, at length. " +
          "It is documented well past what the code under it weighs.\n *\n * @example\n" +
          ' * import { ghost } from "./ghost.js";\n * const load = () => import("./ghost.js");\n */\n' +
          CHUNK.replace(
            "const pattern",
            "// The pattern a comment matches, kept beside what uses it.\nconst pattern",
          ).replace("export { a, pattern };", "export { a, pattern }; // both of them"),
      );
      writeFileSync(join(root, "ghost.js"), "export const ghost = 1;\n");

      expect(measure(root, join(root, "index.js"))).toEqual(bare);
      expect(bare.eagerFiles).toEqual(["chunk-a.js", "index.js"]);
      expect(bare.lazyFiles).toEqual(["lazy.js"]);
    });
  });

  it("weighs a graph the same whatever names its chunks carry", () => {
    // A bundler names a chunk by a hash of its text, the comments it holds included, so rewording
    // one of them renames the chunk, and two chunks then sort the other way round. The first chunk
    // here is longer than the window a compressor looks back over and the second repeats its
    // opening, so the order the two are weighed in is worth hundreds of bytes.
    let seed = 7;
    const word = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;

      return `v${seed.toString(36)}`;
    };
    const table = Array.from({ length: 6000 }, word);
    const long = `const table = ${JSON.stringify(table)};\nexport { table };\n`;
    const echo = `const echo = ${JSON.stringify(table.slice(0, 300))};\nexport { echo };\n`;
    const graph = (first, second) => ({
      [`${first}.js`]: long,
      [`${second}.js`]: `import { table } from "./${first}.js";\n${echo}`,
      "index.js":
        `import { table } from "./${first}.js";\nimport { echo } from "./${second}.js";\n` +
        "export { echo, table };\n",
    });
    const weightOf = (files) =>
      withGraph(files, (root) => measure(root, join(root, "index.js")).eager);

    expect(weightOf(graph("chunk-ZZZZ9999", "chunk-AAAA0000"))).toBe(
      weightOf(graph("chunk-AAAA1111", "chunk-ZZZZ8888")),
    );
  });

  it("takes nothing out of a string, a template or a regular expression", () => {
    withGraph({ "chunk-a.js": CHUNK, "index.js": ENTRY, "lazy.js": LAZY }, (root) => {
      const { eager, lazy } = measure(root, join(root, "index.js"));

      // No comment is written in these files, so what is weighed is the files: the entry first,
      // and each file it names spelled as its place in the walk.
      const entry = ENTRY.replace('"./chunk-a.js"', '"./1.js"').replace('"./lazy.js"', '"./2.js"');

      expect(entry).not.toBe(ENTRY);
      expect(eager).toBe(gzipSync(Buffer.from(`${entry}${CHUNK}`)).byteLength);
      expect(lazy).toBe(gzipSync(Buffer.from(LAZY)).byteLength);
    });
  });

  it("follows a specifier a statement names, and none a string spells", () => {
    withGraph(
      {
        "index.js":
          'export * from "./named.js";\nimport "./effect.js";\n' +
          "export const hint = 'write import x from \"./spelled.js\" in your own module';\n",
        "effect.js": "globalThis.loaded = true;\n",
        "named.js": "export const named = 1;\n",
        "spelled.js": "export const spelled = 1;\n",
      },
      (root) => {
        expect(measure(root, join(root, "index.js")).eagerFiles).toEqual([
          "effect.js",
          "index.js",
          "named.js",
        ]);
      },
    );
  });
});

describe("the stylesheet measure", () => {
  it("takes out every comment and nothing a string holds", () => {
    const sheet =
      '/*! banner: the composed inputs */\n.a{color:red}/* between */.b{content:"/* kept */"}\n' +
      '.c{background:url(\'a/*b*/c.png\')}.d{content:"\\"/* kept too */"}';

    expect(cssWithoutComments(sheet)).toBe(
      '\n.a{color:red}.b{content:"/* kept */"}\n' +
        '.c{background:url(\'a/*b*/c.png\')}.d{content:"\\"/* kept too */"}',
    );
  });

  it("weighs a sheet the same whatever banner it carries", () => {
    const rules = ".mtya-root{display:flex}\n.mtya-panel{padding:4px}\n";

    expect(sheetWeight(`/* one banner */\n${rules}`)).toBe(
      sheetWeight(`/* another, longer banner naming every input */\n${rules}`),
    );
  });
});

describe("the advice", () => {
  it("restates a figure with its headroom: three percent of it, or half a kilobyte at least", () => {
    expect(budgetFor(0)).toBe(1);
    expect(budgetFor(3996)).toBe(5);
    expect(budgetFor(14_321)).toBe(15);
    expect(budgetFor(150_000)).toBe(151);
  });

  it("names the budget an entry could stand at, never one with less headroom than the rule's", () => {
    // 2.4 KB against 5: three clears it with its headroom.
    expect(tighterBudget(2.4 * KB, 5)).toBe(3);

    // 3,996 bytes against 6: four would leave a hundred bytes, so the advice is five.
    expect(tighterBudget(3996, 6)).toBe(5);

    // Each of these budgets is what the rule gives its figure.
    expect(tighterBudget(1335, 2)).toBeNull();
    expect(tighterBudget(190, 1)).toBeNull();
    expect(tighterBudget(0, 1)).toBeNull();

    // Within reach of its budget: 4.5 KB against 5.
    expect(tighterBudget(4.5 * KB, 5)).toBeNull();
  });

  it("advises the lazy half as it advises the eager one, and an empty lazy half out", () => {
    const subject = "@planted/entry/import";

    expect(
      advice({
        budget: { gz: 4, lazy: 8 },
        halves: { gz: { bytes: 3.6 * KB }, lazy: { bytes: 2 * KB } },
        subject,
      }),
    ).toEqual([
      "bundle-size: @planted/entry/import's lazy half is 2.0 KB against its 8 KB budget: restate it at 3 KB.",
    ]);
    expect(
      advice({
        budget: { gz: 4, lazy: 1 },
        halves: { gz: { bytes: 3.6 * KB }, lazy: { bytes: 0 } },
        subject,
      }),
    ).toEqual([
      'bundle-size: @planted/entry/import\'s lazy half is empty: drop "lazy" from its budget.',
    ]);
  });
});

describe("the verdict", () => {
  const subject = "@planted/entry/map";
  const within = {
    budget: { gz: 4, lazy: 2 },
    halves: {
      gz: { bytes: 4 * KB, files: ["chunk-a.js", "index.js"] },
      lazy: { bytes: 2 * KB, files: ["lazy.js"] },
    },
    subject,
  };
  const halves = (gz, lazy) => ({
    gz: { ...within.halves.gz, ...gz },
    lazy: { ...within.halves.lazy, ...lazy },
  });

  it("says nothing of an entry that stands at its budget in both halves", () => {
    expect(overBudget(within)).toEqual([]);
    expect(
      overBudget({ ...within, budget: { gz: 4 }, halves: halves({}, { bytes: 0, files: [] }) }),
    ).toEqual([]);
  });

  it("states both halves of an entry over both, in one answer, each with its restated budget", () => {
    expect(
      overBudget({ ...within, halves: halves({ bytes: 4 * KB + 1 }, { bytes: 2 * KB + 188 }) }),
    ).toEqual([
      "@planted/entry/map is 4097 bytes (4.0 KB) against its 4 KB budget, across 2 file(s). " +
        "Find what it started reaching, or restate it at 5 KB in scripts/check/packaging/bundle-budgets.json and say why.",
      "@planted/entry/map's lazy half is 2236 bytes (2.2 KB) against its 2 KB budget, across 1 file(s). " +
        "Find what it started reaching, or restate it at 3 KB in scripts/check/packaging/bundle-budgets.json and say why.",
    ]);
  });

  it("states the one half an entry is over", () => {
    expect(overBudget({ ...within, halves: halves({}, { bytes: 2 * KB + 1 }) })).toEqual([
      expect.stringMatching(
        /^@planted\/entry\/map's lazy half is 2049 bytes .* restate it at 3 KB /,
      ),
    ]);
    expect(overBudget({ ...within, halves: halves({ bytes: 5 * KB }, {}) })).toHaveLength(1);
  });

  it("names the files behind a code-split boundary a budget does not record, with an eager half over too", () => {
    expect(
      overBudget({
        ...within,
        budget: { gz: 4 },
        halves: halves({ bytes: 5 * KB }, { bytes: 300, files: ["a.js", "b.js"] }),
      }),
    ).toEqual([
      expect.stringContaining("@planted/entry/map is 5120 bytes (5.0 KB) against its 4 KB budget"),
      "@planted/entry/map grew a code-split boundary reaching a.js, b.js, 300 bytes (0.3 KB). " +
        'Record it as "lazy": 1 in its budget.',
    ]);
  });

  it("fails a stylesheet over its budget", () => {
    // Selectors that do not repeat, so the sheet compresses as a real one does.
    let seed = 11;
    const selector = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;

      return `.mtya-${seed.toString(36)}{margin:${seed % 97}px}`;
    };
    const sheet = `/* banner */\n${Array.from({ length: 3000 }, selector).join("\n")}`;
    const bytes = sheetWeight(sheet);

    expect(bytes).toBeGreaterThan(10 * KB);
    expect(
      overBudget({
        budget: { gz: 10 },
        halves: { gz: { bytes, files: ["dist/styles.css"] } },
        subject: "@planted/entry/styles.css",
      }),
    ).toEqual([
      `@planted/entry/styles.css is ${bytes} bytes (${(bytes / KB).toFixed(1)} KB) against its 10 KB ` +
        `budget, across 1 file(s). Find what it started reaching, or restate it at ${budgetFor(bytes)} ` +
        "KB in scripts/check/packaging/bundle-budgets.json and say why.",
    ]);
  });

  it("states an application's halves, and a stylesheet it grew with no budget", () => {
    expect(
      overBudget({
        budget: { initial: 900, lazy: 90 },
        halves: {
          initial: { bytes: 901 * KB, files: ["assets/index.js"] },
          lazy: { bytes: 80 * KB, files: ["assets/a.js"] },
          css: { bytes: 5000, files: ["assets/index.css"] },
        },
        subject: "studio-vite",
      }),
    ).toEqual([
      expect.stringMatching(
        /^studio-vite's initial JavaScript is 922624 bytes .* restate it at 929 KB /,
      ),
      'studio-vite grew a stylesheet reaching assets/index.css, 5000 bytes (4.9 KB). Record it as "css": 6 in its budget.',
    ]);
  });
});

describe("an application's halves", () => {
  it("loads the entry and its static imports first, and fetches the rest when a feature runs", () => {
    const manifest = {
      "index.html": {
        css: ["assets/index.css"],
        dynamicImports: ["src/Dialog.tsx"],
        file: "assets/index.js",
        imports: ["_vendor.js"],
        isEntry: true,
      },
      "_vendor.js": { assets: ["assets/worker.mjs", "assets/logo.svg"], file: "assets/vendor.js" },
      "src/Dialog.tsx": {
        css: ["assets/Dialog.css"],
        file: "assets/Dialog.js",
        imports: ["_vendor.js"],
        isDynamicEntry: true,
      },
    };
    const weights = {
      "assets/Dialog.css": 7,
      "assets/Dialog.js": 50,
      "assets/index.css": 3,
      "assets/index.js": 100,
      "assets/vendor.js": 1000,
      "assets/worker.mjs": 400,
    };

    expect(halvesOf(manifest, (file) => weights[file])).toEqual({
      css: { bytes: 10, files: ["assets/Dialog.css", "assets/index.css"] },
      initial: { bytes: 1500, files: ["assets/index.js", "assets/vendor.js", "assets/worker.mjs"] },
      lazy: { bytes: 50, files: ["assets/Dialog.js"] },
    });
  });

  it("counts a worker that only a lazy chunk names in the lazy half, whichever chunk is listed first", () => {
    const manifest = {
      "src/Map.tsx": {
        assets: ["assets/worker.mjs"],
        file: "assets/Map.js",
        isDynamicEntry: true,
      },
      "index.html": { dynamicImports: ["src/Map.tsx"], file: "assets/index.js", isEntry: true },
    };
    const weights = { "assets/Map.js": 20, "assets/index.js": 100, "assets/worker.mjs": 400 };

    expect(halvesOf(manifest, (file) => weights[file])).toEqual({
      css: { bytes: 0, files: [] },
      initial: { bytes: 100, files: ["assets/index.js"] },
      lazy: { bytes: 420, files: ["assets/Map.js", "assets/worker.mjs"] },
    });
  });
});

/** Every subject measured in this run, for the count line and the report. */
const measuredSubjects = [];

/**
 * Judges one measured subject: one assertion over every half, so a subject over two states both in
 * one run, then the advice, reported rather than failed, since shrinking a bundle must never break
 * a build.
 */
const judge = ({ budget, halves, subject }) => {
  measuredSubjects.push({ budget, halves, subject });

  expect(overBudget({ budget, halves, subject })).toEqual([]);

  for (const sentence of advice({ budget, halves, subject })) {
    // Declared rather than silenced: a spy with no mock implementation still prints, and the
    // console guard in scripts/check/vitest-hygiene.mjs reads the advice as this test's own.
    vi.spyOn(console, "warn");
    console.warn(sentence);
  }
};

afterAll(() => {
  // The count every root gate prints. A run filtered to one case measures what it ran.
  console.log(
    `bundle-size: ${measuredSubjects.length} checked, 0 exempt ` +
      "(gzip of each graph and sheet, comments taken out, and of each application's files)",
  );

  // The figures a budget is restated from, on request: BUNDLE_SIZE=report.
  if (process.env.BUNDLE_SIZE === "report") {
    console.log(
      [
        "subject\thalf\tbytes\tbudget KB\trestated KB",
        ...measuredSubjects.flatMap(({ budget, halves, subject }) =>
          Object.entries(halves)
            .filter(([half, { bytes }]) => bytes > 0 || budget[half] !== undefined)
            .map(
              ([half, { bytes }]) =>
                `${subject}\t${half}\t${bytes}\t${budget[half] ?? "-"}\t${bytes > 0 ? budgetFor(bytes) : "-"}`,
            ),
        ),
      ].join("\n"),
    );
  }
});

describe("published bundle sizes", () => {
  const packages = Object.keys(BUDGETS.packages);

  it("budgets every package this repository publishes", () => {
    // The derivation's control, and the way this whole suite goes quiet in one line: a budget
    // file that lost a package would simply stop measuring it, and every remaining entry would
    // go on passing.
    const published = readdirSync(join(ROOT, "packages"))
      .filter((name) => existsSync(join(ROOT, "packages", name, "package.json")))
      .map((name) => `@mountaya/${name}`)
      .sort();

    expect([...packages].sort()).toEqual(published);
  });

  for (const name of packages) {
    it(`budgets every entry point and stylesheet ${name} publishes`, () => {
      // The same control, one level down: an entry or a sheet added to `exports` and not to the
      // budgets ships unmeasured, which is exactly the one most likely to be the heavy one.
      expect(Object.keys(BUDGETS.packages[name]).sort()).toEqual(
        [...Object.keys(entryPoints(name)), ...Object.keys(stylesheets(name))].sort(),
      );
    });
  }

  for (const [name, entries] of Object.entries(BUDGETS.packages)) {
    const root = join(ROOT, "packages", name.replace("@mountaya/", ""));

    describe(name, () => {
      for (const [subpath, budget] of Object.entries(entries)) {
        const subject = `${name}${subpath.slice(1)}`;

        it(`keeps ${subpath} under ${budget.gz} KB gzipped`, () => {
          const file = join(root, entryPoints(name)[subpath] ?? stylesheets(name)[subpath]);

          // A run of this suite alone builds what it measures, for the reason `ensureBuilt` gives.
          if (!existsSync(file)) {
            execFileSync("npm", ["run", "build"], { cwd: root, stdio: "pipe" });
          }

          if (subpath.endsWith(".css")) {
            const bytes = sheetWeight(readFileSync(file, "utf8"));

            // A positive control: an empty sheet satisfies every budget at once.
            expect(bytes, `${file} is empty`).toBeGreaterThan(20);
            judge({ budget, halves: { gz: { bytes, files: [subpath] } }, subject });

            return;
          }

          const { eager, eagerFiles, lazy, lazyFiles } = measure(root, file);

          // A positive control. An entry resolving to nothing weighs nothing, which satisfies
          // every budget at once.
          expect(eagerFiles.length, `${file} reaches nothing`).toBeGreaterThan(0);
          judge({
            budget,
            halves: {
              gz: { bytes: eager, files: eagerFiles },
              lazy: { bytes: lazy, files: lazyFiles },
            },
            subject,
          });
        });
      }
    });
  }
});

describe("what a consumer ships", () => {
  it("budgets every application it builds, and builds every application it budgets", () => {
    expect(Object.keys(BUDGETS.apps).sort()).toEqual([...CONSUMER_APPS].sort());

    for (const app of CONSUMER_APPS) {
      expect(existsSync(join(ROOT, "examples", app, "index.html")), app).toBe(true);
    }
  });

  for (const app of CONSUMER_APPS) {
    it(
      `keeps ${app} under its budgets`,
      async () => {
        ensureBuilt();
        const halves = await buildApp(app);

        // A positive control: an application that loads nothing satisfies every budget at once.
        expect(halves.initial.files.length, `${app} loads no script`).toBeGreaterThan(0);
        judge({ budget: BUDGETS.apps[app] ?? {}, halves, subject: app });
      },
      APP_BUILD_TIMEOUT_MS,
    );
  }
});
