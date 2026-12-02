import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import { entryPoints, exportsOf, resolveSpecifier } from "../../lib/publicSurface.mjs";

/**
 * A module reaches another topic of its package through the module that declares what it needs,
 * never through that topic's barrel.
 *
 * A barrel is an `index.ts` that `package.json#exports` names: the file a consumer's
 * `import ... from "@mountaya/elements/editor"` resolves to, and the one place that lists what a
 * topic publishes. It re-exports its whole topic, so a module that value-imports it brings every
 * module the barrel reaches into every build that reaches the importer, whatever the one name it
 * wanted. `@mountaya/elements/video` shows the cost: a video engine that took
 * `PER_FRAME_IDLE_TIMEOUT_MS` and `warmPosesThrough` from `../../editor/index.js` rather than from
 * `editor/rules/tileWarm.ts`, which declares both, would carry terra-draw, its MapLibre adapter and
 * the directions plugin into the video entry through that one import, none of which a video uses.
 * The same import is the other hazard a barrel carries: a cycle between two topics' barrels
 * evaluates one of them half-built, and the failure surfaces as an `undefined` far from the import
 * that caused it.
 *
 * ## What the package boundary tests hold, and what they miss
 *
 * `@mountaya/elements`, `@mountaya/studio` and `@mountaya/studio-react` refuse a module importing
 * its OWN barrel by matching the specifier: studio and studio-react match `../` segments before
 * `index.js`, and elements matches `./` segments as well. `@mountaya/client` refuses only its
 * browser entry reaching the root barrel, and `@mountaya/client-react` and
 * `@mountaya/elements-react` keep no rule on a module importing its own barrel. A sibling's barrel
 * names a directory first (`../../editor/index.js`), so it passes every one of them. This gate
 * reads every package at once and resolves the specifier rather than matching its spelling, so it
 * holds both halves in every package: a module value-imports no barrel of its own package, its own
 * topic's and the root's included, and a sibling topic's above all.
 *
 * ## What counts
 *
 * What survives into JavaScript. `import type` and `export type` erase, and so does a type
 * position (`import("...").Name`, `typeof import("...")`). `import { type A }` does NOT erase:
 * under `verbatimModuleSyntax`, which every package compiles with, it is emitted as
 * `import {} from`, and the barrel is still evaluated. A side-effect import, a re-export and a
 * dynamic `import()` all load the barrel, and all count, with the one exception below.
 *
 * The root barrel republishing a subpath is doing its job: `@mountaya/studio-react`'s `.` carries
 * `./headless` and `./map` that way, and a consumer of the root asked for every topic it
 * publishes. So an `export ... from` passes in the barrel `exports` names for `.` when its target
 * is a barrel `exports` names for a subpath, and nowhere else. A subpath barrel re-exporting a
 * sibling's barrel carries that sibling's whole topic into its own entry, which is the load this
 * rule exists for, spelled as a re-export: `./video` republishing `./editor` would bring
 * terra-draw along exactly as an import of the editor barrel would. The root barrel's own imports
 * are judged like any other module's, and an `index.ts` that `exports` does not name is a barrel
 * to import and never one to republish.
 *
 * ## What it walks
 *
 * Every `.ts` and `.tsx` under `packages/<name>/src` except a suite, which no build bundles. A
 * `*.gen.ts` is judged too: a barrel load costs a bundle the same whoever wrote it, and the fix for
 * one belongs in the generator that writes it. A specifier resolves the way the bundler resolves
 * it: `.js` to the source file and a directory to its `index`, and the package's own name through
 * the `@mountaya/source` condition of its `exports`, so a module that reaches a barrel by the
 * package name is caught as well.
 *
 * ## Why it holds no list
 *
 * The tree keeps the rule, so a load it catches fails outright: there is no list of offenders to
 * add one to, and the count it prints on every run says nothing is exempt.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PACKAGES = join(ROOT, "packages");

/** Parses one module, as TSX when its extension says so. */
const parse = (path, text) =>
  ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.ESNext,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

/** The names an import clause takes as values: its default, its namespace, its value specifiers. */
const importedNames = (clause) => {
  if (clause === undefined) {
    return [];
  }

  const names = clause.name === undefined ? [] : ["default"];
  const bindings = clause.namedBindings;

  if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
    return [...names, "*"];
  }

  for (const element of bindings?.elements ?? []) {
    if (!element.isTypeOnly) {
      names.push((element.propertyName ?? element.name).text);
    }
  }

  return names;
};

/** The names an export clause passes on as values, and `*` for the wholesale forms. */
const reexportedNames = (clause) =>
  clause === undefined || ts.isNamespaceExport(clause)
    ? ["*"]
    : clause.elements
        .filter((element) => !element.isTypeOnly)
        .map((element) => (element.propertyName ?? element.name).text);

/**
 * Every module one file names, with whether the reference survives into JavaScript.
 *
 * Each reference carries its `form` (`import`, `export`, `import()` or `import() type`), the
 * `names` it takes as values, the `specifier` as written, and the `line` it starts on.
 */
const referencesIn = (path, text) => {
  const source = parse(path, text);
  const found = [];
  const add = (node, reference) =>
    found.push({
      ...reference,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
    });

  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const erased = node.importClause?.isTypeOnly === true;

      add(node, {
        erased,
        form: "import",
        names: erased ? [] : importedNames(node.importClause),
        specifier: node.moduleSpecifier.text,
      });
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      add(node, {
        erased: node.isTypeOnly,
        form: "export",
        names: node.isTypeOnly ? [] : reexportedNames(node.exportClause),
        specifier: node.moduleSpecifier.text,
      });
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      add(node, {
        erased: true,
        form: "import() type",
        names: [],
        specifier: node.argument.literal.text,
      });
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      add(node, {
        erased: false,
        form: "import()",
        names: ["*"],
        specifier: node.arguments[0].text,
      });
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** Whether a path names an index module, in either extension. */
const isIndex = (path) => /[\\/]index\.tsx?$/.test(path);

/**
 * One package as the rule reads it: its barrels, the ones `exports` names, and a resolver.
 *
 * `files` is every source file the package holds, which is all a relative specifier can resolve
 * to; `published` is `{ barrel, subpath }` per entry point, which is what the package's own name
 * resolves through. `root` is the barrel `exports` names for `.`, or null, and `subpaths` holds
 * the barrels it names for every other entry: the only pair a re-export passes between.
 */
const packageContext = ({ files, name, published, src }) => {
  const known = new Set(files);
  const bySubpath = new Map(published.map(({ barrel, subpath }) => [subpath, barrel]));

  return {
    barrels: new Set([...bySubpath.values(), ...files.filter(isIndex)]),
    published: new Set(bySubpath.values()),
    root: bySubpath.get(".") ?? null,
    subpaths: new Set(
      [...bySubpath].filter(([subpath]) => subpath !== ".").map(([, barrel]) => barrel),
    ),
    resolve: (from, specifier) => {
      if (specifier.startsWith(".")) {
        const base = join(dirname(from), specifier.replace(/\.js$/, ""));
        const candidates = [
          `${base}.ts`,
          `${base}.tsx`,
          join(base, "index.ts"),
          join(base, "index.tsx"),
        ];

        return candidates.find((candidate) => known.has(candidate)) ?? null;
      }

      if (specifier === name) {
        return bySubpath.get(".") ?? null;
      }

      return specifier.startsWith(`${name}/`)
        ? (bySubpath.get(`./${specifier.slice(name.length + 1)}`) ?? null)
        : null;
    },
    src,
  };
};

/**
 * What one module does with its package's barrels.
 *
 * `loads` are the references that survive into JavaScript and resolve to a barrel, each marked
 * `own` when the barrel's directory holds the module. The root barrel re-exporting a subpath
 * barrel is not one; any other re-export of a barrel is. `erased` and `reexports` count the
 * references that reach a barrel and pass by design, so a reader that stopped seeing them shows
 * up in the printed line.
 */
const judge = (context, path, text) => {
  const result = { erased: 0, loads: [], reexports: 0 };

  for (const reference of referencesIn(path, text)) {
    const barrel = context.resolve(path, reference.specifier);

    if (barrel === null || barrel === path || !context.barrels.has(barrel)) {
      continue;
    }

    if (reference.erased) {
      result.erased += 1;
    } else if (
      reference.form === "export" &&
      path === context.root &&
      context.subpaths.has(barrel)
    ) {
      result.reexports += 1;
    } else {
      const own = `${dirname(path)}${sep}`.startsWith(`${dirname(barrel)}${sep}`);
      result.loads.push({ ...reference, barrel, own });
    }
  }

  return result;
};

/** A repository-relative, slash-separated path. */
const keyOf = (file) => relative(ROOT, file).split(sep).join("/");

/** The specifier one module would write for another, `.ts` spelled as the `.js` it builds to. */
const specifierFrom = (from, to) => {
  const path = relative(dirname(from), to)
    .split(sep)
    .join("/")
    .replace(/\.tsx?$/, ".js");

  return path.startsWith(".") ? path : `./${path}`;
};

/**
 * The file that declares a name a barrel publishes, following its re-exports, or null.
 *
 * Read through `publicSurface.mjs`, the walk `no-surplus-exports.test.mjs` already trusts to
 * follow a published name to its declaration.
 */
const declarationOf = (barrel, name, seen = new Set()) => {
  if (seen.has(`${barrel} ${name}`)) {
    return null;
  }
  seen.add(`${barrel} ${name}`);

  const { local, reexported, stars } = exportsOf(barrel);

  if (local.has(name)) {
    return barrel;
  }

  const hop = reexported.get(name);

  if (hop !== undefined) {
    const target = hop.specifier === null ? null : resolveSpecifier(barrel, hop.specifier);

    return target === null ? null : declarationOf(target, hop.original, seen);
  }

  for (const star of stars) {
    const target = resolveSpecifier(barrel, star);
    const found = target === null ? null : declarationOf(target, name, seen);

    if (found !== null) {
      return found;
    }
  }

  return null;
};

/**
 * The repair for one load, naming the module each value comes from where the barrel says, in the
 * load's own verb: a re-export is repaired as a re-export.
 */
const repairFor = (path, load) => {
  const verb = load.form === "export" ? "export" : "import";
  const named = load.names.filter((name) => name !== "*" && name !== "default");

  if (named.length === 0 || named.length !== load.names.length) {
    return `${verb} each name from the module that declares it, or write ${verb} type`;
  }

  const byModule = new Map();

  for (const name of named) {
    const declaring = declarationOf(load.barrel, name);
    const from =
      declaring === null ? "the module that declares it" : specifierFrom(path, declaring);
    byModule.set(from, [...(byModule.get(from) ?? []), name]);
  }

  return `${verb} ${[...byModule].map(([from, names]) => `${names.join(", ")} from ${from}`).join("; ")}`;
};

/** Every `.ts` and `.tsx` under a directory, except a suite. */
const sourcesIn = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return sourcesIn(path);
    }

    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });

/** The rule over every package, computed once: every test over the real tree reads one walk. */
let scanned = null;

const scan = () => {
  if (scanned !== null) {
    return scanned;
  }

  const packages = readdirSync(PACKAGES)
    .map((name) => join(PACKAGES, name))
    .filter((dir) => existsSync(join(dir, "src")) && existsSync(join(dir, "package.json")));
  const result = { erased: 0, files: [], loads: [], packages: [], reexports: 0 };

  for (const dir of packages) {
    const { name } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const files = sourcesIn(join(dir, "src"));
    const context = packageContext({
      files,
      name,
      published: entryPoints(dir),
      src: join(dir, "src"),
    });

    result.packages.push({
      barrels: context.barrels.size,
      name,
      published: context.published.size,
    });

    for (const file of files) {
      const judged = judge(context, file, readFileSync(file, "utf8"));

      result.files.push(file);
      result.erased += judged.erased;
      result.reexports += judged.reexports;

      for (const load of judged.loads) {
        const barrel = relative(context.src, load.barrel).split(sep).join("/");
        const topic = dirname(barrel) === "." ? "root" : `${dirname(barrel)} topic's`;

        result.loads.push({
          key: `${keyOf(file)} ${barrel}`,
          report:
            `${keyOf(file)}:${load.line} loads ${load.own ? "its own" : `the ${topic}`} barrel ` +
            `(${load.specifier}): ${repairFor(file, load)}`,
        });
      }
    }
  }

  scanned = result;

  return result;
};

/**
 * How long a walk over the tree may take. It parses every source file in every package, which
 * takes about a second alone, and `mountaya/platform`'s `make test` runs these suites
 * concurrently with its own. The ceiling catches a walk that never ends, not a slow one.
 */
const SCAN_TIMEOUT_MS = 60_000;

describe("the reference reader", () => {
  it("counts what survives into JavaScript, and nothing that erases", () => {
    const text = [
      'import { a } from "./a.js";',
      'import b from "./b.js";',
      'import * as c from "./c.js";',
      'import { type D } from "./d.js";',
      'import "./e.js";',
      'export { f, type G } from "./f.js";',
      'export * from "./h.js";',
      'export * as i from "./i.js";',
      'const j = await import("./j.js");',
      'import type { K } from "./k.js";',
      'export type { L } from "./l.js";',
      'export type M = import("./m.js").M;',
      'export type N = typeof import("./n.js");',
    ].join("\n");

    expect(
      referencesIn("probe.ts", text).map(({ erased, names, specifier }) => [
        specifier,
        erased,
        names,
      ]),
    ).toEqual([
      ["./a.js", false, ["a"]],
      ["./b.js", false, ["default"]],
      ["./c.js", false, ["*"]],
      // Emitted as `import {} from "./d.js"` under verbatimModuleSyntax: a load with no names.
      ["./d.js", false, []],
      ["./e.js", false, []],
      ["./f.js", false, ["f"]],
      ["./h.js", false, ["*"]],
      ["./i.js", false, ["*"]],
      ["./j.js", false, ["*"]],
      ["./k.js", true, []],
      ["./l.js", true, []],
      ["./m.js", true, []],
      ["./n.js", true, []],
    ]);
  });

  it("judges own and sibling barrels, however they are spelled, and passes only a root republish", () => {
    const src = join(ROOT, "topic-barrels-probe", "src");
    const at = (path) => join(src, ...path.split("/"));
    const context = packageContext({
      files: [
        "index.ts",
        "editor/index.ts",
        "editor/rules/tileWarm.ts",
        "internal/index.ts",
        "video/index.ts",
        "video/engines/videoRun.ts",
      ].map(at),
      name: "@probe/topic-barrels",
      published: [
        { barrel: at("index.ts"), subpath: "." },
        { barrel: at("editor/index.ts"), subpath: "./editor" },
        { barrel: at("video/index.ts"), subpath: "./video" },
      ],
      src,
    });
    const loadsOf = (path, text) =>
      judge(context, at(path), text).loads.map(({ barrel, own }) => [keyOf(barrel), own]);
    const EDITOR = keyOf(at("editor/index.ts"));
    const MODULE = "video/engines/videoRun.ts";

    // Every spelling of a sibling's barrel, the package name among them.
    for (const specifier of [
      "../../editor/index.js",
      "../../editor",
      "../../editor/index",
      "@probe/topic-barrels/editor",
    ]) {
      expect(loadsOf(MODULE, `import { warm } from "${specifier}";\n`), specifier).toEqual([
        [EDITOR, false],
      ]);
    }

    // A module's own barrels: its topic's and the root, through a path or the package name.
    expect(loadsOf(MODULE, 'import { run } from "../index.js";\n')).toEqual([
      [keyOf(at("video/index.ts")), true],
    ]);
    expect(loadsOf(MODULE, 'import { all } from "@probe/topic-barrels";\n')).toEqual([
      [keyOf(at("index.ts")), true],
    ]);

    // Nothing reaches a barrel: a declaring module, another package, a type-only import.
    expect(loadsOf(MODULE, 'import { warm } from "../../editor/rules/tileWarm.js";\n')).toEqual([]);
    expect(loadsOf(MODULE, 'import { useMemo } from "react";\n')).toEqual([]);
    expect(loadsOf(MODULE, 'import type { Warm } from "../../editor/index.js";\n')).toEqual([]);

    // The root barrel may republish a subpath barrel, in any value form and either spelling.
    for (const text of [
      'export { warm } from "./editor/index.js";\n',
      'export * from "./editor/index.js";\n',
      'export * as editor from "./editor";\n',
    ]) {
      expect(loadsOf("index.ts", text), text).toEqual([]);
      expect(judge(context, at("index.ts"), text).reexports, text).toBe(1);
    }

    // And nothing else passes as a republish. A subpath barrel re-exporting a sibling's barrel
    // carries the sibling's topic into its own entry, the load this rule exists for; the root
    // may not import from a subpath, nor republish an index `exports` does not name; and an
    // unpublished index republishes nothing.
    const INTERNAL = keyOf(at("internal/index.ts"));
    const reexport = 'export { warm } from "../editor/index.js";\n';

    expect(loadsOf("video/index.ts", reexport)).toEqual([[EDITOR, false]]);
    expect(judge(context, at("video/index.ts"), reexport).reexports).toBe(0);
    expect(loadsOf("video/index.ts", 'import { warm } from "../editor/index.js";\n')).toEqual([
      [EDITOR, false],
    ]);
    expect(loadsOf("index.ts", 'import { warm } from "./editor/index.js";\n')).toEqual([
      [EDITOR, false],
    ]);
    expect(loadsOf("index.ts", 'export { hidden } from "./internal/index.js";\n')).toEqual([
      [INTERNAL, false],
    ]);
    expect(loadsOf("internal/index.ts", reexport)).toEqual([[EDITOR, false]]);
  });

  it("names the module that declares what a barrel re-exports", () => {
    const errors = join(PACKAGES, "elements", "src", "errors", "index.ts");
    const from = join(PACKAGES, "elements", "src", "video", "rules", "videoFrames.ts");

    expect(keyOf(declarationOf(errors, "MountayaElementsError"))).toBe(
      "packages/elements/src/errors/rules/errors.ts",
    );
    expect(
      repairFor(from, {
        barrel: errors,
        form: "import",
        names: ["MountayaElementsError"],
      }),
    ).toBe("import MountayaElementsError from ../../errors/rules/errors.js");
    expect(repairFor(from, { barrel: errors, form: "import", names: ["*"] })).toMatch(
      /^import each name/,
    );

    // A re-export is repaired as one, so the fix it names keeps the name published.
    expect(
      repairFor(from, { barrel: errors, form: "export", names: ["MountayaElementsError"] }),
    ).toBe("export MountayaElementsError from ../../errors/rules/errors.js");
    expect(repairFor(from, { barrel: errors, form: "export", names: ["*"] })).toMatch(
      /^export each name .* or write export type$/,
    );
  });
});

describe("the tree", () => {
  it(
    "walks the tree it judges",
    () => {
      const { erased, files, packages } = scan();

      // Positive controls. The rule passes forever once its input goes empty, and a walk that
      // found nothing reports a clean tree in a clean tree's words.
      expect(files.length, "the walk found almost no source files").toBeGreaterThan(500);
      expect(packages.map(({ name }) => name)).toEqual(
        expect.arrayContaining([
          "@mountaya/client",
          "@mountaya/client-react",
          "@mountaya/elements",
          "@mountaya/elements-react",
          "@mountaya/studio",
          "@mountaya/studio-react",
        ]),
      );

      for (const { barrels, name, published } of packages) {
        expect(published, `${name} publishes no barrel the walk could read`).toBeGreaterThan(0);
        expect(barrels, name).toBeGreaterThanOrEqual(published);
      }

      // The type-only references the tree holds today: a reader that stopped resolving them
      // would count none, and every load it missed would pass in the same silence.
      expect(erased, "the walk saw no type-only reference to a barrel").toBeGreaterThan(0);

      // And the skips are the ones the header names: no suite and no build, while a generated
      // module is read like any other.
      expect(
        files.filter((file) => /\.test\.tsx?$/.test(file) || file.includes(`${sep}dist${sep}`)),
      ).toEqual([]);
      expect(files.filter((file) => file.endsWith(".gen.ts")).length).toBeGreaterThan(0);
    },
    SCAN_TIMEOUT_MS,
  );

  it(
    "loads no barrel of a module's own package",
    () => {
      const { erased, files, loads, reexports } = scan();

      // Printed before the assertion, in the form every gate prints. The rule holds no list, so a
      // load it catches is a failure rather than an exemption.
      console.log(
        `topic-barrels: ${files.length} checked, 0 exempt ` +
          `(${erased} type-only reference(s) and ${reexports} root republish(es) of a subpath ` +
          "pass by design)",
      );

      expect(
        loads.map(({ report }) => report).sort(),
        "these modules load a barrel of their own package, which brings that barrel's whole topic " +
          "into every build that reaches them. Import or re-export each value from the module " +
          "named after it, and write import type where only types cross",
      ).toEqual([]);
    },
    SCAN_TIMEOUT_MS,
  );
});
