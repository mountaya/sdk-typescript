import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import { packageDirs } from "../../lib/publicSurface.mjs";
import {
  asAsyncModule,
  consumerOptions,
  reactTypePin,
  sourceEntries,
} from "./lib/consumerSnippets.mjs";

/**
 * Every TypeScript fence of Mountaya's product skills compiles against the packages' source.
 *
 * The product skills live in `mountaya/ai`, cloned beside this repository as `../ai`. An agent
 * that installs one copies its code into an application, so a skill that names a removed export,
 * a renamed prop or an option the client no longer takes teaches the mistake to every agent that
 * reads it. `make check` in that repository validates a skill's shape and never its code, and
 * nothing there can see these packages. So the code is held here, where the packages are: each
 * fence is compiled as `check-readme-snippets.mjs` compiles a README's, with the consumer's
 * options and the excerpt rule `lib/consumerSnippets.mjs` states for both.
 *
 * ## What is read
 *
 * Every Markdown file under `../ai/skills/<name>/`, the product skills, and of each every fence
 * tagged `ts`, `tsx`, `typescript` or `typescriptreact`. `skills/_shared/` holds no skill, and the
 * engineering plugins under `../ai/plugins/` describe a style rather than these packages. A fence
 * that cannot be compiled (a fragment that continues one above it, a file the reader supplies)
 * opts out with the marker the README gate reads, on the nearest line above it that is not blank:
 *
 *   <!-- typecheck:skip why this one cannot be checked -->
 *
 * The reason is required, and the count of skipped fences is printed on every run.
 *
 * ## What a fence may name
 *
 * What it imports or declares, and the names of {@link PRELUDE}: the client a section built a
 * paragraph earlier, the id under discussion, the map a recipe is handed. Each prelude name is
 * typed by a real export, so the prelude cannot become the hole the gate leaks through.
 *
 * ## What else is held
 *
 * A fence that holds a React component imports the client from `@mountaya/client/browser`, which
 * the skill's own rule asks of browser code and the compiler cannot ask of a fence. A stylesheet a
 * fence imports is one its package's `exports` names, which the compiler cannot see either. And the
 * TypeScript SDK skill states the Node floor the root manifest does, so a floor that moves fails
 * here rather than in the hands of an agent that read the skill.
 *
 * ## The sibling checkout
 *
 * Absence is tolerated locally and refused in CI, as `conformance.test.mjs` treats `../schemas`:
 * this repository clones on its own, and a contributor fixing a hook has no reason to hold the
 * skills beside it. `npm run ci` sets `CI`, so under it an absence fails the gate.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** The product skills, in the `mountaya/ai` checkout beside this repository. */
const SKILLS = join(ROOT, "..", "ai", "skills");

/** How long compiling every fence may take: one program over the packages' source. */
const COMPILE_TIMEOUT_MS = 120_000;

const CHECKED = new Set(["ts", "tsx", "typescript", "typescriptreact"]);

const FENCE = /^(?<indent>[ \t]*)```(?<info>[^`]*)$/;

const SKIP = /^<!--\s*typecheck:skip\s+(?<reason>.+?)\s*-->$/;

/**
 * The names a skill's fences use and never declare, each typed by the export it stands for.
 *
 * A module of its own, compiled with the fences: a name whose export goes away fails to compile,
 * and a name whose type resolves to `any` or `unknown`, at any depth, fails {@link looseNames}.
 */
const PRELUDE = `import type { Mountaya, MountayaApiError } from "@mountaya/client";
import type { Map as MapLibreMap } from "maplibre-gl";

declare global {
  /** A client a section built before the fence. */
  const client: Mountaya;
  /** The same, named for the program it belongs to. */
  const mountaya: Mountaya;
  /** A session token a server minted. */
  const sessionToken: string;
  /** The member a write acts as. */
  const userId: string;
  /** The itinerary under discussion. */
  const itinerary_id: string;
  /** The activity an itinerary is created with. */
  const activity_id: string;
  /** A MapLibre map the reader already runs. */
  const map: MapLibreMap;
  /** The host's own notice for a refusal about the organization's agreement. */
  function showAgreementNotice(error: MountayaApiError): void;
}
`;

const PRELUDE_FILE = join(ROOT, "skill-snippets.prelude.ts");

/**
 * A stylesheet import, which has no declarations to resolve. Whether the package publishes it is
 * {@link unpublishedStylesheets}'s question, read off the manifest.
 */
const STYLESHEETS = 'declare module "*.css";\n';

const STYLESHEETS_FILE = join(ROOT, "skill-snippets.stylesheets.d.ts");

/** A side-effect import of a stylesheet one of these packages would publish. */
const STYLESHEET_IMPORT =
  /^\s*import\s+["'](?<specifier>@mountaya\/[^"'/]+\/(?<subpath>[^"']+\.css))["']/;

/** Every Markdown file under one directory, sorted. */
const markdownUnder = (directory) =>
  readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        return markdownUnder(path);
      }
      return entry.isFile() && entry.name.endsWith(".md") ? [path] : [];
    })
    .sort();

/**
 * The product skills' Markdown files, every directory whose name opens with `_` (`_shared`)
 * left out.
 */
const skillFiles = () =>
  readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("_"))
    .flatMap((entry) => markdownUnder(join(SKILLS, entry.name)));

/**
 * The skip marker that stands on the nearest line above `index` that is not blank, read as one
 * line however many it is wrapped over, or undefined where none does.
 */
const skipAbove = (lines, index) => {
  let end = index - 1;
  while (end >= 0 && lines[end].trim() === "") {
    end -= 1;
  }
  if (end < 0 || !lines[end].trim().endsWith("-->")) {
    return undefined;
  }

  let start = end;
  while (start > 0 && !lines[start].includes("<!--")) {
    start -= 1;
  }
  const comment = lines
    .slice(start, end + 1)
    .map((line) => line.trim())
    .join(" ");

  return SKIP.exec(comment)?.groups?.reason;
};

/**
 * The fences of one Markdown text, each `{ body, file, language, line, skip }`: its lines of code,
 * the file it is read from, its tag, the line its first line of code is on, and the reason it is
 * skipped, if it is. A fence indented under a list item closes at the same indent, and its code is
 * read with that indent removed. A fence that never closes throws, naming the line it opens on.
 */
const fencesIn = (text, file) => {
  const lines = text.split("\n");
  const fences = [];

  for (let index = 0; index < lines.length; index += 1) {
    const open = FENCE.exec(lines[index]);
    if (open === null) {
      continue;
    }

    const indent = open.groups.indent;
    const language = open.groups.info.trim().split(/\s+/)[0] ?? "";
    let close = index + 1;
    while (close < lines.length && lines[close] !== `${indent}\`\`\``) {
      close += 1;
    }
    if (close === lines.length) {
      throw new Error(`${relative(SKILLS, file)}:${index + 1}: a fence opens and never closes.`);
    }

    fences.push({
      body: lines.slice(index + 1, close).map((line) => line.slice(indent.length)),
      file,
      language,
      line: index + 2,
      skip: skipAbove(lines, index),
    });
    index = close;
  }

  return fences;
};

/** The fences of one Markdown file, as {@link fencesIn} reads them. */
const fencesOf = (file) => fencesIn(readFileSync(file, "utf8"), file);

/** Every `@mountaya` entry point, mapped onto the source its manifest names for it. */
const sourcePaths = () =>
  Object.fromEntries(
    packageDirs(ROOT).flatMap((dir) =>
      sourceEntries(dir).map(([specifier, source]) => [specifier, [source]]),
    ),
  );

/**
 * The stylesheet imports of the fences that name a subpath their package's `exports` does not, as
 * `file:line: specifier`. The compiler cannot see it: every stylesheet is the ambient module
 * {@link STYLESHEETS} declares.
 */
const unpublishedStylesheets = (fences) => {
  const published = new Map(
    packageDirs(ROOT).map((dir) => {
      const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      return [manifest.name, new Set(Object.keys(manifest.exports ?? {}))];
    }),
  );

  return fences.flatMap((fence) =>
    fence.body.flatMap((text, offset) => {
      const match = STYLESHEET_IMPORT.exec(text);
      if (match === null) {
        return [];
      }
      const { specifier, subpath } = match.groups;
      const name = specifier.slice(0, specifier.length - subpath.length - 1);

      return published.get(name)?.has(`./${subpath}`) === true
        ? []
        : [`${relative(dirname(SKILLS), fence.file)}:${fence.line + offset}: ${specifier}`];
    }),
  );
};

/** The name a fence compiles under, named for the skill file and line a reader would be on. */
const moduleName = (fence) =>
  join(
    ROOT,
    `${relative(SKILLS, fence.file).replaceAll("/", "-").replace(/\.md$/, "")}.snippet-${fence.line}.tsx`,
  );

/** The flags of a type that says nothing about a value: `any` and `unknown`. */
const LOOSE_TYPE_FLAGS = ts.TypeFlags.Any | ts.TypeFlags.Unknown;

/**
 * Whether a type node names something declared elsewhere: an import type, a reference, a
 * `typeof` query, an indexed access, or the type a heritage clause extends. Those are the nodes
 * that stop resolving when an export is renamed, where a keyword and a literal cannot.
 */
const namesADeclaration = (node) =>
  ts.isImportTypeNode(node) ||
  ts.isTypeReferenceNode(node) ||
  ts.isTypeQueryNode(node) ||
  ts.isIndexedAccessTypeNode(node) ||
  ts.isExpressionWithTypeArguments(node);

/**
 * The names a prelude declares whose type resolves to `any` or `unknown`, or holds a type node
 * that does at any depth, as `check-readme-snippets.mjs` reads a README's prelude.
 *
 * An export that is gone under an array, a member, a parameter or a return leaves the name typed
 * as an array, an object or a function, so a check of the name's own type passes while every
 * fence that reads below it is waved through. So each type node of a declaration that names
 * something declared elsewhere is put to the checker, in a function as much as in a constant, and
 * inside a `declare global` block as at the top.
 */
const looseNames = (program, file) => {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const loose = [];

  const holdsALooseType = (node) => {
    let found = false;
    const visit = (each) => {
      if (found) {
        return;
      }
      if (
        namesADeclaration(each) &&
        (checker.getTypeFromTypeNode(each).flags & LOOSE_TYPE_FLAGS) !== 0
      ) {
        found = true;
        return;
      }
      ts.forEachChild(each, visit);
    };
    visit(node);

    return found;
  };

  const read = (statements) => {
    for (const statement of statements) {
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const type = checker.getTypeAtLocation(declaration);
          if ((type.flags & LOOSE_TYPE_FLAGS) !== 0 || holdsALooseType(declaration)) {
            loose.push(declaration.name.getText(source));
          }
        }
        continue;
      }

      // A `declare global` block holds declarations of its own.
      if (ts.isModuleDeclaration(statement) && statement.body !== undefined) {
        if (ts.isModuleBlock(statement.body)) {
          read(statement.body.statements);
        }
        continue;
      }

      const name = statement.name?.getText(source);
      if (name !== undefined && holdsALooseType(statement)) {
        loose.push(name);
      }
    }
  };
  if (source !== undefined) {
    read(source.statements);
  }

  return [...new Set(loose)];
};

/**
 * A program over the packages' source and the given modules, each read from memory by its name.
 * A module is parsed as TSX, which every fence and the prelude are.
 */
const programOver = (virtual, options) => {
  const host = ts.createCompilerHost(options, true);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.fileExists = (fileName) => virtual.has(fileName) || fileExists(fileName);
  host.readFile = (fileName) => virtual.get(fileName) ?? readFile(fileName);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
    const text = virtual.get(fileName);

    return text === undefined
      ? getSourceFile(fileName, languageVersion, onError, shouldCreate)
      : ts.createSourceFile(fileName, text, languageVersion, true, ts.ScriptKind.TSX);
  };

  return ts.createProgram([...virtual.keys()], options, host);
};

/** The tags of a fence that holds a React component, which runs in a browser. */
const COMPONENT_FENCES = new Set(["tsx", "typescriptreact"]);

/**
 * The fences that hold a React component and import the `Mountaya` class from the client's root,
 * as `file:line`. A component runs in a browser, where `@mountaya/client/browser` serves the same
 * class with no secret-key credential to construct it with: an agent copying a component that
 * imports the root copies the one import that lets a secret key into a bundle. A type import of
 * the root is fine, since it constructs nothing; a `ts` fence may be a server's or a worker's, and
 * its runtime is not this gate's to decide.
 */
const rootClientImports = (fences) =>
  fences
    .filter((fence) => COMPONENT_FENCES.has(fence.language))
    .flatMap((fence) => {
      const source = ts.createSourceFile(
        "fence.tsx",
        fence.body.join("\n"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );

      return source.statements.flatMap((statement) => {
        const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined;
        const bindings = clause?.namedBindings;
        if (
          clause === undefined ||
          clause.isTypeOnly ||
          statement.moduleSpecifier.text !== "@mountaya/client" ||
          bindings === undefined ||
          !ts.isNamedImports(bindings)
        ) {
          return [];
        }
        const constructs = bindings.elements.some(
          (element) =>
            !element.isTypeOnly && (element.propertyName ?? element.name).text === "Mountaya",
        );
        const line = source.getLineAndCharacterOfPosition(statement.getStart(source)).line;

        return constructs ? [`${relative(dirname(SKILLS), fence.file)}:${fence.line + line}`] : [];
      });
    });

/** The skill that pins the TypeScript SDK's facts, and so its Node floor. */
const SDK_SKILL = join(SKILLS, "mountaya-sdk-typescript", "SKILL.md");

/**
 * The Node floor the root manifest states, as a skill writes it: `>=22.18.0` is
 * `Node 22.18.0 or newer`. `scripts/check/packaging/packaging.test.mjs` holds every package's
 * `engines.node` to the root's, so the root's floor is theirs.
 */
const nodeFloorSentence = () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

  return `Node ${manifest.engines.node.replace(/^>=/, "")} or newer`;
};

/**
 * Each compiler diagnostic, as the skill file, line and column a reader would fix it at. One
 * outside a fence names its file from the repository root, and one with no file names the program.
 */
const failuresOf = (program, compiled, modules) =>
  ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
    const file = diagnostic.file;
    const fence = compiled.find((entry) => moduleName(entry) === file?.fileName);
    if (file === undefined || fence === undefined) {
      return `${file === undefined ? "program" : relative(ROOT, file.fileName)}: ${message}`;
    }

    const { opened } = modules.get(file.fileName);
    const at = file.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    const line = Math.min(fence.line + at.line, fence.line + fence.body.length - 1);
    const column =
      opened !== null && at.line === file.getLineAndCharacterOfPosition(opened.at).line
        ? Math.max(at.character - opened.width, 0)
        : at.character;

    return `${relative(dirname(SKILLS), fence.file)}:${line}:${column + 1}: ${message}`;
  });

const present = existsSync(SKILLS);

test("the skills are beside this repository", () => {
  // The control on the gates below, which skip without the checkout: an absence passes here
  // locally and fails under `CI`, for the reason the header's last section gives.
  if (!present) {
    expect(
      process.env.CI,
      "no sibling ai checkout: clone mountaya/ai beside this repository, or the skill snippet gate never runs",
    ).not.toBe("true");
  }
});

test.skipIf(!present)(
  "every TypeScript fence of a product skill compiles against the packages' source",
  () => {
    const fences = skillFiles()
      .flatMap(fencesOf)
      .filter((fence) => CHECKED.has(fence.language));
    const compiled = fences.filter((fence) => fence.skip === undefined);

    // A gate that finds no fence passes without reading a line of what it guards.
    expect(compiled.length, `no TypeScript fence found under ${SKILLS}`).toBeGreaterThan(0);

    const modules = new Map(
      compiled.map((fence) => [moduleName(fence), asAsyncModule(fence.body.join("\n"), "skill")]),
    );
    const virtual = new Map([
      [PRELUDE_FILE, PRELUDE],
      [STYLESHEETS_FILE, STYLESHEETS],
      ...[...modules].map(([name, { text }]) => [name, text]),
    ]);

    // The react pin goes last, so the one copy of React's types wins over a sibling's own.
    const options = consumerOptions({ ...sourcePaths(), ...reactTypePin(ROOT) });
    const program = programOver(virtual, options);

    expect(
      looseNames(program, PRELUDE_FILE),
      "prelude names that resolve to any or unknown",
    ).toEqual([]);
    expect(failuresOf(program, compiled, modules)).toEqual([]);
    expect(unpublishedStylesheets(fences), "stylesheets no package publishes").toEqual([]);
    expect(
      rootClientImports(fences),
      "components that construct the client from @mountaya/client: import it from @mountaya/client/browser",
    ).toEqual([]);

    console.log(
      `skill-snippets: ${compiled.length} checked, ${fences.length - compiled.length} exempt`,
    );
  },
  COMPILE_TIMEOUT_MS,
);

test.skipIf(!present)("the TypeScript SDK skill states the Node floor the manifest does", () => {
  const floor = nodeFloorSentence();

  expect(
    readFileSync(SDK_SKILL, "utf8").includes(floor),
    `${relative(dirname(SKILLS), SDK_SKILL)} does not say "${floor}"`,
  ).toBe(true);
});

test("a fence is read from its opener to the closer at the same indent", () => {
  const text = [
    "# A skill",
    "",
    "```tsx",
    "const a = 1;",
    "```",
    "",
    "1. A step.",
    "",
    "   ```ts",
    "   const b = 2;",
    "   ```",
    "",
    "```",
    "plain",
    "```",
  ].join("\n");

  expect(
    fencesIn(text, join(SKILLS, "x", "SKILL.md")).map(({ body, language, line, skip }) => ({
      body,
      language,
      line,
      skip,
    })),
  ).toEqual([
    { body: ["const a = 1;"], language: "tsx", line: 4, skip: undefined },
    { body: ["const b = 2;"], language: "ts", line: 10, skip: undefined },
    { body: ["plain"], language: "", line: 14, skip: undefined },
  ]);
});

test("a fence that never closes names the line it opens on", () => {
  expect(() => fencesIn("text\n```ts\nconst a = 1;\n", join(SKILLS, "x", "SKILL.md"))).toThrow(
    "x/SKILL.md:2: a fence opens and never closes.",
  );
});

test("the skip marker is read on the nearest line above that is not blank, wrapped or not", () => {
  const text = [
    "<!-- typecheck:skip a fragment of the fence above -->",
    "",
    "```ts",
    "one;",
    "```",
    "<!-- typecheck:skip a reason",
    "     written over two lines -->",
    "```ts",
    "two;",
    "```",
    "<!-- typecheck:skip far above -->",
    "",
    "Prose stands between.",
    "```ts",
    "three;",
    "```",
    "<!-- typecheck:skip -->",
    "```ts",
    "four;",
    "```",
  ].join("\n");

  expect(fencesIn(text, join(SKILLS, "x", "SKILL.md")).map(({ skip }) => skip)).toEqual([
    "a fragment of the fence above",
    "a reason written over two lines",
    undefined,
    undefined,
  ]);
});

test("a prelude name is loose where a type below its surface no longer resolves", () => {
  const file = join(ROOT, "skill-snippets.loose-prelude.ts");
  const prelude = `export {};

declare global {
  const typed: string;
  const gone: Gone;
  const listOfGone: ReadonlyArray<Gone>;
  function takesGone(value: Gone): void;
  function returnsGone(): Promise<Gone>;
  function typedFunction(value: string): number;
}
`;
  const program = programOver(new Map([[file, prelude]]), consumerOptions({}));

  expect(looseNames(program, file)).toEqual(["gone", "listOfGone", "takesGone", "returnsGone"]);
});

test("a component that constructs the client from the root is named by its line", () => {
  const fences = fencesIn(
    [
      "```tsx",
      'import { useState } from "react";',
      "",
      'import { Mountaya } from "@mountaya/client";',
      "```",
      "```tsx",
      'import type { Mountaya } from "@mountaya/client";',
      'import { type Mountaya as Client } from "@mountaya/client";',
      'import { Mountaya as Browser } from "@mountaya/client/browser";',
      "```",
      "```ts",
      'import { Mountaya } from "@mountaya/client";',
      "```",
    ].join("\n"),
    join(SKILLS, "x", "SKILL.md"),
  );

  expect(rootClientImports(fences)).toEqual(["skills/x/SKILL.md:4"]);
});
