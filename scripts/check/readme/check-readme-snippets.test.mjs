import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { afterAll, describe, expect, it } from "vite-plus/test";

/**
 * `check-readme-snippets.mjs`, held to what it says it refuses.
 *
 * The gate runs once per package, from that package's directory, and exits. So each case builds
 * a package of its own under the system's temporary directory (a manifest, a source, a prelude
 * and a README) and runs the script there as `npm run lint` does, then reads what it printed and
 * how it exited. A fixture is a package before any install: the types of Node are linked in from
 * this repository, which is the one thing the script's options ask a package's own
 * `node_modules` for.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const GATE = join(import.meta.dirname, "check-readme-snippets.mjs");

/**
 * How long one run may take. The script builds a program over the DOM library for every run, a
 * second or two alone and more beside the other suites.
 */
const SNIPPET_RUN_TIMEOUT_MS = 60_000;

/** Every fixture a case made, removed when the suite ends. */
const scaffolds = [];

afterAll(() => {
  for (const root of scaffolds) {
    rmSync(root, { force: true, recursive: true });
  }
});

/** A fence of a README, tagged `ts`. */
const fence = (...lines) => ["```ts", ...lines, "```", ""].join("\n");

/**
 * A fixture package: a manifest that publishes `./src/index.ts` as its root, and the files given
 * over it, by path. It answers the directory the gate is run from.
 */
const scaffold = (files) => {
  const root = mkdtempSync(join(tmpdir(), "mtya-snippets-"));
  scaffolds.push(root);

  const written = {
    "package.json": JSON.stringify({
      exports: { ".": { "@mountaya/source": "./src/index.ts" } },
      name: "@mountaya/fixture",
    }),
    "src/index.ts": "export interface Waypoint {\n  readonly name: string;\n}\n",
    ...files,
  };

  for (const [path, text] of Object.entries(written)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  mkdirSync(join(root, "node_modules"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules", "@types"), join(root, "node_modules", "@types"), "dir");

  return root;
};

/** Runs the gate from a fixture, as a package's `lint` script does. */
const check = (root, ...patterns) => {
  const { status, stderr, stdout } = spawnSync(process.execPath, [GATE, ...patterns], {
    cwd: root,
    encoding: "utf8",
  });

  return { status, stderr, stdout };
};

describe("the prelude", () => {
  it(
    "passes a prelude whose every name resolves, and counts the snippet it checked",
    () => {
      const { status, stderr, stdout } = check(
        scaffold({
          "README.md": fence("places[0]?.name.toUpperCase();", "kept.name.toUpperCase();"),
          "scripts/readme-prelude.d.ts":
            'declare const places: readonly import("@mountaya/fixture").Waypoint[];\n' +
            'declare const kept: import("@mountaya/fixture").Waypoint;\n',
        }),
      );

      expect(stderr).toBe("");
      expect(stdout).toBe("check-readme-snippets: 1 snippets in README.md type-check\n");
      expect(status).toBe(0);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "refuses a name whose type holds an export that is gone, at any depth of the type",
    () => {
      // A declaration file is not checked under `skipLibCheck`, so an import type that stopped
      // resolving is `any` and reports nothing. At the top of a type the name itself reads as
      // `any`. Under an array, a member, a parameter or a return it does not: the name reads
      // as an array, an object or a function, and every snippet written in terms of it
      // compiles whatever it says.
      const renamed = 'import("@mountaya/fixture").Renamed';
      const { status, stderr } = check(
        scaffold({
          "README.md": fence(
            "list[0].anything.at.all();",
            "held.geojson.whatever();",
            "call(42);",
            "made().nothing();",
            "kept.name.toUpperCase();",
          ),
          "scripts/readme-prelude.d.ts":
            `declare const bare: ${renamed};\n` +
            `type Aliased = ${renamed};\n` +
            `declare const list: readonly ${renamed}[];\n` +
            `declare const held: { readonly geojson: ${renamed} };\n` +
            `declare const call: (value: ${renamed}) => void;\n` +
            `declare function made(): ${renamed};\n` +
            "interface Shaped {\n" +
            `  readonly member: ${renamed};\n` +
            "}\n" +
            'declare const kept: import("@mountaya/fixture").Waypoint;\n',
        }),
      );

      expect(status).toBe(1);
      expect(stderr).toContain("scripts/readme-prelude.d.ts declares 7 name(s)");
      expect([...stderr.matchAll(/^ {2}(\w+)$/gm)].map(([, name]) => name)).toEqual([
        "bare",
        "Aliased",
        "list",
        "held",
        "call",
        "made",
        "Shaped",
      ]);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );
});

describe("a fence as a module", () => {
  it(
    "leaves what a fence declares for its reader at module scope, under its imports",
    () => {
      // A fence states a value of the reader's with `declare const`, which the compiler takes
      // at module scope alone. The function a fence is compiled in opens at the first
      // statement that runs: opened at the first statement that is no import, it would hold
      // the declaration and the compiler would refuse its modifier.
      const { status, stderr, stdout } = check(
        scaffold({
          "README.md": fence(
            'import type { Waypoint } from "@mountaya/fixture";',
            "",
            "declare const summit: Waypoint;",
            "interface Labelled {",
            "  readonly label: string;",
            "}",
            "",
            "const labelled: Labelled = { label: summit.name };",
            "return labelled.label;",
          ),
        }),
      );

      expect(stderr).toBe("");
      expect(stdout).toBe("check-readme-snippets: 1 snippets in README.md type-check\n");
      expect(status).toBe(0);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "reports a refusal at the page's own line and column, on the line the function opens on too",
    () => {
      const { status, stderr } = check(
        scaffold({
          "README.md": [
            "# Fixture",
            "",
            fence(
              'import type { Waypoint } from "@mountaya/fixture";',
              "",
              "declare const summit: Waypoint;",
              "summit.elevation;",
            ),
          ].join("\n"),
        }),
      );

      expect(status).toBe(1);
      expect(stderr).toContain("README.md:3 (```ts) does not type-check.");
      expect(stderr).toContain("README.md:7:8 - error TS2339");
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );
});

describe("what the gate reads", () => {
  it(
    "finds a fence bare, indented and attributed, skips another language by its tag, and counts a skip",
    () => {
      // A fence the reader fails to recognise is read as prose, and the delimiter that closes
      // it as one that opens the next: every fence below is then off by one. So the three
      // shapes are each given a refusal of their own, and each is reported at its own line.
      const { status, stderr, stdout } = check(
        scaffold({
          "README.md": [
            "```ts",
            "const bare: number = 'bare';",
            "```",
            "",
            "1. A step:",
            "",
            "   ```ts",
            "   const indented: number = 'indented';",
            "   ```",
            "",
            '```tsx title="attributed.tsx"',
            "const attributed: number = 'attributed';",
            "```",
            "",
            "```json",
            '{ "not": "typescript" }',
            "```",
            "",
            "<!-- typecheck:skip a fragment, which cannot parse -->",
            "",
            "```ts",
            "const skipped: number = ;",
            "```",
            "",
            "```typescript",
            "const spelled = 1;",
            "```",
            "",
          ].join("\n"),
        }),
      );

      expect(status).toBe(1);
      expect(
        [...stderr.matchAll(/README\.md:(\d+):\d+ - error TS2322/g)].map(([, at]) => at),
      ).toEqual(["2", "8", "12"]);
      expect(stderr).not.toContain("skipped");
      expect(stdout).toBe("");
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "prints how many fences a marker skipped, and reads a marker with no reason as no marker",
    () => {
      const skipped = check(
        scaffold({
          "README.md": [
            "<!-- typecheck:skip a fragment, which cannot parse -->",
            "```ts",
            "const skipped: number = ;",
            "```",
            "",
            fence("const kept = 1;"),
          ].join("\n"),
        }),
      );

      expect(skipped.stdout).toBe(
        "check-readme-snippets: 1 snippets in README.md type-check, 1 skipped\n",
      );
      expect(skipped.status).toBe(0);

      const unreasoned = check(
        scaffold({
          "README.md": [
            "<!-- typecheck:skip -->",
            "```ts",
            "const kept: number = 'no';",
            "```",
            "",
          ].join("\n"),
        }),
      );

      expect(unreasoned.status).toBe(1);
      expect(unreasoned.stderr).toContain("README.md:3:7 - error TS2322");
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "refuses a fence that never closes, and a pattern that matches no file",
    () => {
      const open = check(scaffold({ "README.md": "```ts\nconst open = 1;\n" }));

      expect(open.status).toBe(1);
      expect(open.stderr).toContain("README.md:1 (```ts) is never closed.");

      // A pattern that matches nothing is the one way the gate could pass having read nothing.
      const none = check(scaffold({ "README.md": fence("const kept = 1;") }), "content/**/*.md");

      expect(none.status).toBe(1);
      expect(none.stderr).toContain("content/**/*.md matched no files under");
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "leaves a fence that exports as the module it is, and reads the files a pattern names",
    () => {
      const { status, stderr, stdout } = check(
        scaffold({
          "content/guide.md": fence(
            'import type { Waypoint } from "@mountaya/fixture";',
            "",
            "export const nameOf = (waypoint: Waypoint) => waypoint.name;",
            "export default nameOf;",
          ),
          "content/nested/more.md": fence("const kept = 1;", "return kept;"),
        }),
        "content/**/*.md",
      );

      expect(stderr).toBe("");
      expect(stdout).toBe("check-readme-snippets: 2 snippets in 2 files type-check\n");
      expect(status).toBe(0);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "refuses a run whose `@mountaya` specifier resolved to a build",
    () => {
      // A package installed as a consumer installs it publishes no source condition, so the
      // snippet would be checked against the last build and not against the tree.
      const root = scaffold({
        "README.md": fence(
          'import { built } from "@mountaya/fixture-sibling";',
          "",
          "built.toFixed();",
        ),
        "node_modules/@mountaya/fixture-sibling/dist/index.d.ts":
          "export declare const built: number;\n",
        "node_modules/@mountaya/fixture-sibling/package.json": JSON.stringify({
          exports: { ".": { types: "./dist/index.d.ts" } },
          name: "@mountaya/fixture-sibling",
        }),
      });
      const { status, stderr } = check(root);

      expect(status).toBe(1);
      expect(stderr).toContain("1 @mountaya specifier(s) did not resolve to source:");
      expect(stderr).toContain("@mountaya/fixture-sibling →");
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );
});

describe("a name a fence reads from the prelude", () => {
  /** A package that publishes two maps, and a prelude that declares the reader's as the first. */
  const maps = {
    "scripts/readme-prelude.d.ts": 'declare const map: import("@mountaya/fixture").FacadeMap;\n',
    "src/index.ts":
      "export class FacadeMap {\n" +
      "  readonly raw = { setMaxBounds: (): void => undefined };\n" +
      "}\n" +
      "export class RendererMap {\n" +
      "  setMaxBounds(): void {}\n" +
      "}\n",
  };

  it(
    "refuses a fence that reads it under a heading whose earlier fence declares its own",
    () => {
      // A reader reads the second fence of a section against the first. Where the first builds
      // a map of another type under the name the prelude declares, the second is checked
      // against the prelude's map and passes on a member the reader's map does not have.
      const { status, stderr } = check(
        scaffold({
          ...maps,
          "README.md": [
            "## A map you built",
            "",
            fence(
              'import { RendererMap } from "@mountaya/fixture";',
              "",
              "const map = new RendererMap();",
            ),
            "Then bound it:",
            "",
            fence("map.raw.setMaxBounds();"),
            "## The map of the quickstart",
            "",
            fence("map.raw.setMaxBounds();"),
          ].join("\n"),
        }),
      );

      expect(status).toBe(1);
      expect(stderr).toBe(
        "check-readme-snippets: README.md:12 reads `map` as the prelude declares it (`FacadeMap`), " +
          "and the fence at README.md:3, under the same heading, declares its own (`RendererMap`).\n" +
          "  A reader reads this fence against that one. Declare `map` in this fence too, or put " +
          "the fence under a heading of its own.\n",
      );
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "passes a fence whose section declares the same thing the prelude does",
    () => {
      // The ordinary page: a first fence constructs the value and the next ones go on with
      // it. The prelude's declaration is the same type, so the later fences are checked
      // against what the reader holds.
      const { status, stderr } = check(
        scaffold({
          ...maps,
          "README.md": [
            "## The map of the quickstart",
            "",
            fence(
              'import { FacadeMap } from "@mountaya/fixture";',
              "",
              "const map = new FacadeMap();",
            ),
            fence("map.raw.setMaxBounds();"),
          ].join("\n"),
        }),
      );

      expect(stderr).toBe("");
      expect(status).toBe(0);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "passes an id a first fence binds to a literal where the prelude declares a string",
    () => {
      // A `const` bound to a literal is typed by the literal, which is narrower than the
      // prelude's `string` and is a string all the same: the reader's value serves every use
      // the next fence makes of the prelude's.
      const { status, stderr } = check(
        scaffold({
          "README.md": [
            "## Read an itinerary",
            "",
            fence('const itineraryId = "itn_1";', "", "console.log(itineraryId);"),
            "Then:",
            "",
            fence("itineraryId.toUpperCase();"),
          ].join("\n"),
          "scripts/readme-prelude.d.ts": "declare const itineraryId: string;\n",
        }),
      );

      expect(stderr).toBe("");
      expect(status).toBe(0);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "passes a value a first fence builds as more than the prelude declares",
    () => {
      const { status, stderr } = check(
        scaffold({
          ...maps,
          "README.md": [
            "## A map with a label",
            "",
            fence(
              'import { FacadeMap } from "@mountaya/fixture";',
              "",
              'const map = Object.assign(new FacadeMap(), { label: "Ridge" });',
            ),
            fence("map.raw.setMaxBounds();"),
          ].join("\n"),
        }),
      );

      expect(stderr).toBe("");
      expect(status).toBe(0);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "refuses a fence that reads it where the earlier fence declares less than the prelude does",
    () => {
      // The other direction of the same question. The first fence's value lacks a member the
      // prelude's has, so the second passes on a member the reader's value does not hold.
      const { status, stderr } = check(
        scaffold({
          "README.md": [
            "## A place",
            "",
            fence('const place = { name: "Ridge" };', "", "console.log(place.name);"),
            fence("place.elevation.toFixed(0);"),
          ].join("\n"),
          "scripts/readme-prelude.d.ts":
            "declare const place: { readonly name: string; readonly elevation: number };\n",
        }),
      );

      expect(status).toBe(1);
      expect(stderr).toContain(
        "README.md:10 reads `place` as the prelude declares it " +
          "(`{ readonly name: string; readonly elevation: number; }`), and the fence at " +
          "README.md:3, under the same heading, declares its own (`{ name: string; }`).",
      );
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "passes a class a first fence declares where the class serves as the value the prelude declares",
    () => {
      // What a fence binds under a class's name is the class, its constructor and its statics,
      // and no instance of it.
      const { status, stderr } = check(
        scaffold({
          "README.md": [
            "## A store of your own",
            "",
            fence(
              "class Store {",
              "  readonly size = 0;",
              "  static open() {",
              "    return new Store();",
              "  }",
              "}",
              "console.log(Store.open().size);",
            ),
            fence("Store.open().size.toFixed(0);"),
          ].join("\n"),
          "scripts/readme-prelude.d.ts":
            "declare const Store: { open(): { readonly size: number } };\n",
        }),
      );

      expect(stderr).toBe("");
      expect(status).toBe(0);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "refuses a class a first fence declares where the class does not serve as that value",
    () => {
      const { status, stderr } = check(
        scaffold({
          "README.md": [
            "## A row of your own",
            "",
            fence("class Row {}", "console.log(new Row());"),
            fence('Row({ at: "a" });'),
          ].join("\n"),
          "scripts/readme-prelude.d.ts":
            "declare const Row: (props: { readonly at: string }) => null;\n",
        }),
      );

      expect(status).toBe(1);
      expect(stderr).toContain("README.md:9 reads `Row` as the prelude declares it");
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );
});

describe("the narrowest entry", () => {
  /**
   * A workspace as npm lays one out: a package `one`, whose README is under test, and
   * `two`, hoisted to the workspace's own `node_modules`, where no walk that starts in `one`
   * and descends finds it.
   */
  const workspace = (readme) => {
    const root = scaffold({
      "packages/one/README.md": readme,
      "packages/one/package.json": JSON.stringify({
        exports: { ".": { "@mountaya/source": "./src/index.ts" } },
        name: "@mountaya/fixture",
      }),
      "packages/one/src/index.ts": "export const one = 1;\n",
      "packages/two/package.json": JSON.stringify({
        exports: {
          ".": { "@mountaya/source": "./src/index.ts" },
          "./errors": { "@mountaya/source": "./src/errors/index.ts" },
          "./package.json": "./package.json",
        },
        name: "@mountaya/fixture-sibling",
      }),
      "packages/two/src/errors/index.ts": "export class SiblingError extends Error {}\n",
      "packages/two/src/index.ts":
        'export { SiblingError } from "./errors/index.js";\n' + "export const renderer = {};\n",
    });

    mkdirSync(join(root, "node_modules", "@mountaya"), { recursive: true });
    symlinkSync(
      join(root, "packages", "two"),
      join(root, "node_modules", "@mountaya", "fixture-sibling"),
      "dir",
    );

    return join(root, "packages", "one");
  };

  it(
    "names a slice of the root for a name the slice serves, and never a variant of the root",
    () => {
      // A slice re-exports the root's own declarations. A variant publishes the root's names
      // over declarations of its own, as the browser client does: sent there for a wire type,
      // a reader is one auto-import away from another runtime.
      const { status, stderr } = check(
        scaffold({
          "README.md": [
            fence(
              'import type { Wire } from "@mountaya/fixture";',
              "",
              "declare const wire: Wire;",
            ),
            fence('import { Client } from "@mountaya/fixture";', "", "new Client();"),
          ].join("\n"),
          "package.json": JSON.stringify({
            exports: {
              ".": { "@mountaya/source": "./src/index.ts" },
              "./browser": { "@mountaya/source": "./src/browser.ts" },
              "./wire": { "@mountaya/source": "./src/wire/index.ts" },
            },
            name: "@mountaya/fixture",
          }),
          "src/browser.ts":
            'export type { Wire } from "./wire/index.js";\n' + "export class Client {}\n",
          "src/index.ts":
            'export type { Wire } from "./wire/index.js";\n' + "export class Client {}\n",
          "src/wire/index.ts": "export interface Wire {\n  readonly id: string;\n}\n",
        }),
      );

      expect(status).toBe(1);
      expect(stderr).toBe(
        "check-readme-snippets: README.md:2 imports { Wire } from the package root.\n" +
          "  Every name is published by @mountaya/fixture/wire, which costs a consumer less. " +
          "Import from one of those,\n" +
          "  or mark the fence `<!-- entry:skip reason -->` when the wider address is the point.\n",
      );
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "is asked of an import from a sibling package's root, wherever npm installed the sibling",
    () => {
      const { status, stderr } = check(
        workspace(
          fence(
            'import { SiblingError } from "@mountaya/fixture-sibling";',
            "",
            "new SiblingError();",
          ),
        ),
      );

      expect(status).toBe(1);
      expect(stderr).toContain("README.md:2 imports { SiblingError } from the package root.");
      expect(stderr).toContain("Every name is published by @mountaya/fixture-sibling/errors");
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "leaves an import from a sibling's root alone when the root alone serves a name it takes",
    () => {
      const { status, stderr } = check(
        workspace(
          fence(
            'import { renderer, SiblingError } from "@mountaya/fixture-sibling";',
            "",
            "new SiblingError(String(renderer));",
          ),
        ),
      );

      expect(stderr).toBe("");
      expect(status).toBe(0);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );
});

describe("a skip marker written over several lines", () => {
  it(
    "skips its fence as the same marker on one line does, and is counted",
    () => {
      // A comment closes where its author closed it. A gate that read a marker on one line alone
      // would compile the fence under this one, while the page says it is skipped and why.
      const { status, stderr, stdout } = check(
        scaffold({
          "README.md": [
            "<!-- typecheck:skip a fragment,",
            "     which cannot parse -->",
            "```ts",
            "const skipped: number = ;",
            "```",
            "",
            "<!--",
            "  typecheck:skip the marker opens on a line of its own",
            "",
            "  and closes below a blank one",
            "-->",
            "",
            "```ts",
            "const alsoSkipped: number = ;",
            "```",
            "",
            fence("const kept = 1;"),
          ].join("\n"),
        }),
      );

      expect(stderr).toBe("");
      expect(stdout).toBe("check-readme-snippets: 1 snippets in README.md type-check, 2 skipped\n");
      expect(status).toBe(0);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "opts its fence out of the narrowest-entry rule",
    () => {
      const { status, stderr } = check(
        scaffold({
          "README.md": [
            "<!-- entry:skip the wider address",
            "     is the point of this section -->",
            fence(
              'import type { Wire } from "@mountaya/fixture";',
              "",
              "declare const wire: Wire;",
            ),
          ].join("\n"),
          "package.json": JSON.stringify({
            exports: {
              ".": { "@mountaya/source": "./src/index.ts" },
              "./wire": { "@mountaya/source": "./src/wire/index.ts" },
            },
            name: "@mountaya/fixture",
          }),
          "src/index.ts": 'export type { Wire } from "./wire/index.js";\n',
          "src/wire/index.ts": "export interface Wire {\n  readonly id: string;\n}\n",
        }),
      );

      expect(stderr).toBe("");
      expect(status).toBe(0);
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );

  it(
    "is not borrowed across a comment that is no marker, nor read from a line that closes none",
    () => {
      // The control of the cases above: what a comment over several lines says is read, and a
      // marker further up the page still belongs to no fence but its own.
      const { status, stderr, stdout } = check(
        scaffold({
          "README.md": [
            "<!-- typecheck:skip a fragment, which cannot parse -->",
            "<!-- a comment that is no marker,",
            "     over two lines -->",
            "```ts",
            "const kept: number = 'no';",
            "```",
            "",
            "<!-- typecheck:skip a fragment, which cannot parse -->",
            "the tail of a sentence that closes no comment -->",
            "```ts",
            "const alsoKept: number = 'no';",
            "```",
            "",
          ].join("\n"),
        }),
      );

      expect(status).toBe(1);
      expect(
        [...stderr.matchAll(/README\.md:(\d+):\d+ - error TS2322/g)].map(([, at]) => at),
      ).toEqual(["5", "11"]);
      expect(stdout).toBe("");
    },
    SNIPPET_RUN_TIMEOUT_MS,
  );
});

/** The values a prelude declares, by name: each `declare const` and each `declare function`. */
const preludeValues = (text) => {
  const source = ts.createSourceFile("readme-prelude.d.ts", text, ts.ScriptTarget.ESNext, true);
  const names = [];

  const read = (statements) => {
    for (const statement of statements) {
      if (ts.isVariableStatement(statement)) {
        names.push(
          ...statement.declarationList.declarations.map((each) => each.name.getText(source)),
        );
      } else if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
        names.push(statement.name.text);
      } else if (
        ts.isModuleDeclaration(statement) &&
        statement.body !== undefined &&
        ts.isModuleBlock(statement.body)
      ) {
        read(statement.body.statements);
      }
    }
  };
  read(source.statements);

  return names;
};

/**
 * The values of a prelude that nothing it stands for names: no fence of `readme`, no `@example`
 * of `sources`, and no other declaration of the prelude itself.
 *
 * A prelude declares what a snippet names and never declares. A name no snippet names is a
 * declaration left behind by a fence that was rewritten, and it widens the ambient scope every
 * other fence compiles in: a fence that should have declared the name itself compiles without.
 */
const unreadPreludeValues = ({ prelude, readme, sources }) => {
  const fences = [...readme.matchAll(/^[ \t]*```[^\n]*\n([\s\S]*?)^[ \t]*```[ \t]*$/gm)]
    .map(([, body]) => body)
    .join("\n");
  const examples = sources
    .flatMap((text) => [...text.matchAll(/@example\b([\s\S]*?)\*\//g)].map(([, body]) => body))
    .join("\n");

  return preludeValues(prelude).filter((name) => {
    const named = new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
    const declaredOnce = [...prelude.matchAll(named)].length === 1;

    return declaredOnce && !named.test(fences) && !new RegExp(named.source).test(examples);
  });
};

describe("a prelude's own names", () => {
  it("are each named by a fence, an example or another declaration, in the reader's control", () => {
    expect(
      unreadPreludeValues({
        prelude:
          "declare const itineraryId: string;\n" +
          "declare const places: readonly string[];\n" +
          "declare const Services: (props: { readonly at: string }) => null;\n" +
          "declare const base: { readonly url: string };\n" +
          "declare const derived: typeof base.url;\n" +
          "declare function made(): string;\n" +
          "declare function unmade(): string;\n",
        readme: "Prose that names `Services`.\n\n```ts\nconsole.log(itineraryId, derived);\n```\n",
        sources: [
          "/**\n * @example\n * made().length + places.length;\n */\nexport const x = 1;\n",
        ],
      }),
    ).toEqual(["Services", "unmade"]);
  });

  it("are each named in the package they are declared for", () => {
    const sourcesUnder = (directory) =>
      readdirSync(directory, { encoding: "utf8", recursive: true })
        .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
        .map((path) => readFileSync(join(directory, path), "utf8"));
    const unread = readdirSync(join(ROOT, "packages")).flatMap((name) => {
      const prelude = join(ROOT, "packages", name, "scripts", "readme-prelude.d.ts");
      if (!existsSync(prelude)) {
        return [];
      }

      return unreadPreludeValues({
        prelude: readFileSync(prelude, "utf8"),
        readme: readFileSync(join(ROOT, "packages", name, "README.md"), "utf8"),
        sources: sourcesUnder(join(ROOT, "packages", name, "src")),
      }).map((value) => `packages/${name}/scripts/readme-prelude.d.ts ${value}`);
    });

    expect(
      unread,
      "these names are declared for a snippet that does not name them. Delete each from its " +
        "prelude: a fence that names it again declares it again",
    ).toEqual([]);
  });
});
