import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, test } from "vite-plus/test";

/**
 * What `generate-readme-exports.mjs` writes, and what its `--check` SAYS when it fails.
 *
 * The gate itself is exercised on every package by `npm run lint`, so its verdict is covered.
 * Its table and its message are not: the table is what a consumer reads to find a name, and a
 * message is the whole of what a gate delivers to the person who tripped it. A check that stops
 * printing rows still fails on drift, and a check that prints the wrong rows still fails on
 * drift. Only the text tells them apart, so the text is asserted.
 */

const SCRIPT = join(import.meta.dirname, "generate-readme-exports.mjs");

/**
 * A throwaway package: its barrel at `index.ts`, the further modules `files` names (a path
 * relative to the package and its text), the subpaths `entries` adds to the root, and a README
 * with the markers.
 */
const scaffold = (barrel, table, files = {}, entries = {}) => {
  const root = mkdtempSync(join(tmpdir(), "readme-exports-"));

  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      exports: {
        ".": { "@mountaya/source": "./index.ts" },
        ...Object.fromEntries(
          Object.entries(entries).map(([subpath, source]) => [
            subpath,
            { "@mountaya/source": source },
          ]),
        ),
      },
      name: "@mountaya/fixture",
    }),
  );
  writeFileSync(join(root, "index.ts"), barrel);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  writeFileSync(
    join(root, "README.md"),
    `<!-- exports:start -->\n${table}\n<!-- exports:end -->\n`,
  );

  return root;
};

/** Runs the script in `root` and returns its combined output and exit code. */
const run = (root, ...flags) => {
  try {
    execFileSync("node", [SCRIPT, ...flags], { cwd: root, encoding: "utf8", stdio: "pipe" });

    return { code: 0, output: "" };
  } catch (error) {
    return { code: error.status, output: `${error.stdout}${error.stderr}` };
  }
};

/** Runs the gate in `root` and returns its combined output and exit code. */
const check = (root) => run(root, "--check");

/** The README's lines inside the generated region that are no marker and no blank. */
const generatedLines = (root) => {
  const readme = readFileSync(join(root, "README.md"), "utf8");

  return readme
    .slice(readme.indexOf("<!-- exports:start -->"), readme.indexOf("<!-- exports:end -->"))
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("<!--"));
};

/** The table rows of the generated region, header and separator left out. */
const rows = (root) =>
  generatedLines(root).filter(
    (line) =>
      line.startsWith("| ") &&
      !line.startsWith("| Declared under |") &&
      !line.startsWith("| --- |"),
  );

test("a drifted table names the rows that changed, under the entry point they sit in", () => {
  const root = scaffold(`export { alpha, beta } from "./rules/impl";\n`, "");

  try {
    const { code, output } = check(root);

    expect(code).toBe(1);
    // The row it would write, with both exports in it and the specifier a consumer imports them
    // from. Naming the entry point and the members is what turns the failure into an edit rather
    // than into an investigation.
    expect(output).toContain("+ `@mountaya/fixture` | rules | `alpha`, `beta` | none |");
    // And the instruction survives the rows added above it: the one line that says what to do.
    expect(output).toContain("npm run generate:readme");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a removed export is reported as a removal, not only as the row that replaced it", () => {
  // Both directions, because a set difference computed one way round reports a shrinking table
  // as no change at all, and a shrinking table is the case that matters: an export dropped from
  // a barrel is a breaking change for a consumer reading the README to find it.
  const root = scaffold(`export { alpha } from "./rules/impl";\n`, "");

  try {
    // Seed the README with the table for a barrel that still had `beta`, then check against
    // the barrel without it.
    const readme = join(root, "README.md");
    writeFileSync(join(root, "index.ts"), `export { alpha, beta } from "./rules/impl";\n`);
    execFileSync("node", [SCRIPT], { cwd: root, stdio: "pipe" });
    writeFileSync(join(root, "index.ts"), `export { alpha } from "./rules/impl";\n`);

    const { code, output } = check(root);

    expect(code).toBe(1);
    expect(output).toContain("- `@mountaya/fixture` | rules | `alpha`, `beta` | none |");
    expect(output).toContain("+ `@mountaya/fixture` | rules | `alpha` | none |");
    // The seeded table is what the removal is measured against; a fixture that never wrote one
    // would make the assertion above pass for the wrong reason.
    expect(readFileSync(readme, "utf8")).toContain("`beta`");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a table in sync prints what it matched and exits zero", () => {
  const root = scaffold(`export { alpha } from "./rules/impl";\n`, "");

  try {
    execFileSync("node", [SCRIPT], { cwd: root, stdio: "pipe" });

    const { code, output } = check(root);

    expect(code).toBe(0);
    expect(output).toBe("");
    // The generator's own confirmation goes to stdout on success; the gate is silent on the
    // error channel, which is what keeps a passing lint free of noise.
    expect(execFileSync("node", [SCRIPT, "--check"], { cwd: root, encoding: "utf8" })).toContain(
      "match",
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("the table is written between the markers that stand alone, never where a block of code quotes them", () => {
  // A README that shows its own markers in a fenced block ahead of the table. The first place a
  // marker's text sits is then the quote, and a table written there leaves the real region stale
  // while the prose gates take the real region for the generated one.
  const root = scaffold(`export { alpha } from "./rules/impl";\n`, "");
  const readme = join(root, "README.md");
  const quote = ["The table sits between two markers:", "", "```md", "<!-- exports:start -->"];
  const closing = ["<!-- exports:end -->", "```", ""];

  try {
    writeFileSync(
      readme,
      [
        ...quote,
        ...closing,
        "<!-- exports:start -->",
        "| a stale row |",
        "<!-- exports:end -->",
        "",
      ].join("\n"),
    );
    execFileSync("node", [SCRIPT], { cwd: root, stdio: "pipe" });

    const lines = readFileSync(readme, "utf8").split("\n");

    // The quote stands as written, and the row lands under the marker after it.
    expect(lines.slice(0, 7)).toEqual([...quote, ...closing]);
    expect(lines).not.toContain("| a stale row |");
    expect(lines.slice(7).join("\n")).toContain("| rules | `alpha` | none |");
    expect(check(root)).toEqual({ code: 0, output: "" });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a README whose markers stand only inside a block of code holds no region", () => {
  const root = scaffold(`export { alpha } from "./rules/impl";\n`, "");

  try {
    writeFileSync(
      join(root, "README.md"),
      ["```md", "<!-- exports:start -->", "<!-- exports:end -->", "```", ""].join("\n"),
    );

    const { code, output } = run(root);

    expect(code).toBe(1);
    expect(output).toContain(
      "README.md has no <!-- exports:start --> / <!-- exports:end --> region.",
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a row is the kind directory of the module that declares each name, and no module path is printed", () => {
  // A module path is no thing a consumer can import, and it changes with every internal move. A
  // name the barrel reaches through a module that only re-exports it is placed by the module
  // that declares it, a name of another package by that package, and the rows follow the
  // closed list of kinds.
  const root = scaffold(
    [
      'export { MapView, type MapViewProps } from "./map/components/MapView.js";',
      'export { useCamera, useView } from "./map/index.js";',
      'export { formatLength } from "./units/rules/format.js";',
      'export type { Geometry } from "geojson";',
      "",
    ].join("\n"),
    "",
    {
      "map/components/MapView.ts":
        "export const MapView = 1;\nexport interface MapViewProps {\n  readonly id: string;\n}\n",
      "map/hooks/useCamera.ts": "export const useCamera = 1;\n",
      "map/hooks/useView.ts": "export const useView = 1;\n",
      "map/index.ts":
        'export { useCamera } from "./hooks/useCamera.js";\nimport { useView } from "./hooks/useView.js";\n\nexport { useView };\n',
      "units/rules/format.ts": "export const formatLength = 1;\n",
    },
  );

  try {
    execFileSync("node", [SCRIPT], { cwd: root, stdio: "pipe" });

    expect(generatedLines(root)).toEqual([
      "#### `@mountaya/fixture`",
      "| Declared under | Values | Types |",
      "| --- | --- | --- |",
      "| components | `MapView` | `MapViewProps` |",
      "| hooks | `useCamera`, `useView` | none |",
      "| rules | `formatLength` | none |",
      "| `geojson` | none | `Geometry` |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("the table names what a barrel declares itself, and what it publishes through a star", () => {
  // A namespace over a module, a module republished whole and what the barrel declares in its own
  // text each publish a name. A reader who finds no row for one concludes it is not shipped, so a
  // star's names are read out of the module it republishes and listed one by one.
  const root = scaffold(
    [
      'export { alpha } from "./rules/impl.js";',
      'export * as operations from "./operations.gen.js";',
      'export type * as Schema from "./schema.gen.js";',
      'export type * from "./resources.gen.js";',
      'export * from "./rules/more.js";',
      "export interface OwnOptions {",
      "  readonly label: string;",
      "}",
      "export type OwnTransport = OwnOptions;",
      "export const OwnTransport = 1;",
      "export class Own {}",
      "export function own(): void {}",
      "",
    ].join("\n"),
    "",
    {
      "operations.gen.ts": "export const getItinerary = 1;\n",
      "resources.gen.ts": 'export type { Itinerary, Segment } from "./schema.gen.js";\n',
      "rules/more.ts":
        'export const more = 1;\nexport type MoreOptions = string;\nexport * from "./most.js";\n',
      "rules/most.ts": "export const most = 1;\n",
      "schema.gen.ts": "export type Itinerary = string;\nexport type Segment = string;\n",
    },
  );

  try {
    execFileSync("node", [SCRIPT], { cwd: root, stdio: "pipe" });

    expect(rows(root)).toEqual([
      "| rules | `alpha`, `more`, `most` | `MoreOptions` |",
      "| generated from the contract | `operations` | `Itinerary`, `Schema`, `Segment` |",
      "| the entry point | `Own`, `own`, `OwnTransport` | `OwnOptions`, `OwnTransport` |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a name the barrel exports itself is listed where its own statement places it, not under a star", () => {
  // A module's own export shadows a star's: `Event` below resolves to the rule's declaration for
  // every consumer, so a row for the star's `Event` would offer a type nobody can import.
  const root = scaffold(
    [
      'export type * from "./resources.gen.js";',
      'export type { Event } from "./rules/event.js";',
      "",
    ].join("\n"),
    "",
    {
      "resources.gen.ts": "export type Event = string;\nexport type Envelope = string;\n",
      "rules/event.ts": "export type Event = number;\n",
    },
  );

  try {
    execFileSync("node", [SCRIPT], { cwd: root, stdio: "pipe" });

    expect(rows(root)).toEqual([
      "| rules | none | `Event` |",
      "| generated from the contract | none | `Envelope` |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("a star's names are placed by the module that declares each, and a mirrored subpath is named", () => {
  // The root republishes `./sub` whole. Each name it reaches is placed where it is declared, as a
  // named re-export of it would be, so the root mirrors `./sub` and says so. A name declared as
  // a value and as a type is listed in both columns, and a starred module's default export is no
  // name a star republishes.
  const root = scaffold(
    'export * from "./sub/index.js";\n',
    "",
    {
      "hooks/useX.ts": "export const useX = 1;\n",
      "rules/mode.ts": [
        "export const Mode = 1;",
        "export type Mode = string;",
        "export default function hidden(): void {}",
        "const kept = 1;",
        "export { kept as default };",
        "",
      ].join("\n"),
      "sub/index.ts":
        'export { useX } from "../hooks/useX.js";\nexport * from "../rules/mode.js";\n',
    },
    { "./sub": "./sub/index.ts" },
  );

  try {
    execFileSync("node", [SCRIPT], { cwd: root, stdio: "pipe" });

    expect(generatedLines(root)).toEqual([
      "#### `@mountaya/fixture`",
      "The root also publishes every export of `@mountaya/fixture/sub`, listed under its own heading.",
      "#### `@mountaya/fixture/sub`",
      "| Declared under | Values | Types |",
      "| --- | --- | --- |",
      "| hooks | `useX` | none |",
      "| rules | `Mode` | `Mode` |",
    ]);
    expect(check(root)).toEqual({ code: 0, output: "" });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test.each([
  ["a package", 'export * from "elsewhere";\n', "rules/more.ts:1 republishes `elsewhere`"],
  [
    "a module that is not on the disk",
    'export * from "./gone.js";\n',
    "rules/more.ts:1 republishes a module that is not on the disk",
  ],
])(
  "the generator refuses a star inside a starred module over %s, by its line",
  (_form, text, refusal) => {
    // A name a nested star reaches is a name the table would list under nothing it can read, so
    // the run ends on it as it does on the same star in a barrel.
    const root = scaffold('export * from "./rules/more.js";\n', "", { "rules/more.ts": text });

    try {
      const { code, output } = check(root);

      expect(output).toContain(`generate-readme-exports: ${refusal}`);
      expect(code).toBe(1);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  },
);

test("the table names what a barrel publishes through a list of its own, by where each comes from", () => {
  // A list with no module publishes by reference. Its row is the module that declares the name,
  // reached through the import, or the barrel's own where the barrel declares it, and its column
  // is what the import, the declaration or a `type` modifier says. A destructured `export const`
  // binds every name of its pattern.
  const root = scaffold(
    [
      'import { alpha, type Beta } from "./rules/impl.js";',
      'import * as operations from "./stores/operations.js";',
      'import type { Gamma } from "./contracts/types.js";',
      "",
      "interface OwnOptions {",
      "  readonly label: string;",
      "}",
      "type OwnLabel = string;",
      "const own = 1;",
      "const unlisted = 2;",
      "export const {",
      "  first,",
      "  rest: [second],",
      "} = { first: unlisted, rest: [own] };",
      "",
      "export { alpha, type Beta, operations, own, own as renamed, OwnLabel };",
      "export type { Gamma, OwnOptions };",
      "",
    ].join("\n"),
    "",
  );

  try {
    execFileSync("node", [SCRIPT], { cwd: root, stdio: "pipe" });

    expect(rows(root)).toEqual([
      "| contracts | none | `Gamma` |",
      "| rules | `alpha` | `Beta` |",
      "| stores | `operations` | none |",
      "| the entry point | `first`, `own`, `renamed`, `second` | `OwnLabel`, `OwnOptions` |",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("the root lists what no subpath it mirrors lists, and names the subpaths it mirrors", () => {
  // `./query` publishes nothing the root does not publish from the same declaration, so its rows
  // stand under its own heading alone and the root says so in one line. `./browser` declares a
  // `Client` of its own, which is no mirror of the root's even under the same name, and
  // `./events` publishes a name the root does not: both keep their rows in the root's table.
  const root = scaffold(
    [
      'export { keys, options } from "./query/index.js";',
      'export { useThing } from "./hooks/useThing.js";',
      'export { listen } from "./events/rules/listen.js";',
      "export class Client {}",
      "",
    ].join("\n"),
    "",
    {
      "browser.ts": 'export { keys } from "./query/rules/keys.js";\nexport class Client {}\n',
      "events/index.ts":
        'export { listen } from "./rules/listen.js";\nexport { stream } from "./rules/stream.js";\n',
      "events/rules/listen.ts": "export const listen = 1;\n",
      "events/rules/stream.ts": "export const stream = 1;\n",
      "hooks/useThing.ts": "export const useThing = 1;\n",
      "query/index.ts":
        'export { keys } from "./rules/keys.js";\nexport { options } from "./rules/options.js";\n',
      "query/rules/keys.ts": "export const keys = 1;\n",
      "query/rules/options.ts": "export const options = 1;\n",
    },
    { "./browser": "./browser.ts", "./events": "./events/index.ts", "./query": "./query/index.ts" },
  );

  try {
    execFileSync("node", [SCRIPT], { cwd: root, stdio: "pipe" });

    expect(generatedLines(root)).toEqual([
      "#### `@mountaya/fixture`",
      "The root also publishes every export of `@mountaya/fixture/query`, listed under its own heading.",
      "| Declared under | Values | Types |",
      "| --- | --- | --- |",
      "| hooks | `useThing` | none |",
      "| rules | `listen` | none |",
      "| the entry point | `Client` | none |",
      "#### `@mountaya/fixture/browser`",
      "| Declared under | Values | Types |",
      "| --- | --- | --- |",
      "| rules | `keys` | none |",
      "| the entry point | `Client` | none |",
      "#### `@mountaya/fixture/events`",
      "| Declared under | Values | Types |",
      "| --- | --- | --- |",
      "| rules | `listen`, `stream` | none |",
      "#### `@mountaya/fixture/query`",
      "| Declared under | Values | Types |",
      "| --- | --- | --- |",
      "| rules | `keys`, `options` | none |",
    ]);
    expect(check(root)).toEqual({ code: 0, output: "" });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test.each([
  ["a default export", "export default 1;\n", "index.ts:1 is a default export"],
  [
    "a declaration exported as the default",
    "const kept = 1;\nexport default function main(): number {\n  return kept;\n}\n",
    "index.ts:2 is a default export",
  ],
  [
    "a name re-exported as the default",
    'export { alpha as default } from "./impl.js";\n',
    "index.ts:1 is a default export",
  ],
  [
    "a name listed as the default",
    "const alpha = 1;\n\nexport { alpha as default };\n",
    "index.ts:3 is a default export",
  ],
  [
    "a listed name the barrel neither declares nor imports",
    "export { missing };\n",
    "index.ts:1 lists `missing`, which the barrel neither declares nor imports",
  ],
  [
    "a star over a module that is not on the disk",
    'export * from "./rules/missing.js";\n',
    "index.ts:1 republishes a module that is not on the disk",
  ],
  [
    "a namespace declared under `export`",
    "export namespace Own {}\n",
    "index.ts:1 exports a declaration that is no type, variable, function, class or enum",
  ],
])(
  "the generator refuses %s, which the table has no row for, by its line",
  (_form, barrel, refusal) => {
    // A form the table cannot place and the generator steps over is a name with no row, which a
    // reader takes for a name that is not shipped. So the run ends on it, in both modes, and
    // the README keeps the table it had.
    const root = scaffold(barrel, "");

    try {
      const before = readFileSync(join(root, "README.md"), "utf8");

      for (const { code, output } of [check(root), run(root)]) {
        expect(output).toContain(`generate-readme-exports: ${refusal}`);
        expect(output).not.toContain("has drifted");
        expect(code).toBe(1);
      }

      expect(readFileSync(join(root, "README.md"), "utf8")).toBe(before);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  },
);
