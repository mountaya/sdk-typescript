import { existsSync } from "node:fs";
import { join, sep } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import {
  declarationLookup,
  PUBLISHED_PACKAGES,
  publishedLookup,
  REGISTRY_VARIABLE,
  readRegistry,
  registrySource,
  typescriptColumns,
} from "./publishedNames.mjs";

/**
 * Every name the contract's registry says a TypeScript consumer calls is one the packages publish.
 *
 * `sdk/registry.yaml` in `mountaya/schemas` gives each public capability of the transport, geo
 * and map layers a `published` mapping with a column per SDK, and this SDK's column is
 * `typescript`: the exact spelling of each declaration a consumer of these packages calls for the
 * capability. A name an entry point stops exporting, or a member a class stops declaring, leaves
 * the contract naming a call no consumer can make, and nothing else here reads the column, so the
 * export is gone without a test noticing. `publishedNames.mjs` states what a name means and
 * how the entry points are compiled; this file is the policy.
 *
 * ## Where the registry is read from
 *
 * The `schemas` checkout beside this repository, as `conformance.test.mjs` reads it, or the one
 * `MOUNTAYA_SCHEMAS_DIR` names, or the registry file `PUBLISHED_NAMES_REGISTRY` names, for a registry
 * not yet on the checkout's branch. A missing
 * checkout is tolerated locally and refused in CI, where `npm run ci` has checked for it before it
 * starts, so an absence there means the gate is not running. A checkout whose registry predates
 * the columns, every `published` a flat list, names no TypeScript spelling, and is tolerated and
 * refused the same way: CI checks out the `schemas` commit `siblings.lock` pins, which is to carry
 * the columns.
 *
 * ## What it holds
 *
 * Every capability carrying `published` has a `typescript` list, never `scoped`: TypeScript scopes
 * no capability of the layers the registry lists names for. Every name in every list is declared
 * by an entry point of the client, the client's React binding, the elements or the elements' React
 * binding, compiled from source. Nothing is exempt: a name the packages do not declare is fixed in
 * the packages, or in the registry's column.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

const source = registrySource(ROOT);
const registry = readRegistry(source);
const columns = registry === null ? null : typescriptColumns(registry);

/**
 * How long building the program over every entry point may take. It compiles the packages from
 * source with the compiler API, which is several seconds alone and tens of seconds on a loaded
 * machine running the other gates beside it.
 */
const PROGRAM_TIMEOUT_MS = 180_000;

/** The program over the published entry points, built once for every test that reads it. */
let built;
const lookup = () => {
  built ??= publishedLookup(ROOT);

  return built;
};

/** Whether the gate runs against a registry with the columns, the absence of one refused in CI. */
const runs = () => columns !== null && columns.shape === "columns";

test("the registry is beside this repository, with a column per SDK", () => {
  if (registry === null) {
    expect(
      process.env.CI,
      `no registry at ${source.path}: clone schemas beside this repository, or the published-names gate never runs`,
    ).not.toBe("true");

    return;
  }

  if (columns.shape === "flat") {
    expect(
      process.env.CI,
      `${source.path} predates the column per SDK, so it names no TypeScript spelling: check out a schemas commit that carries the columns, or name one in ${REGISTRY_VARIABLE}`,
    ).not.toBe("true");
    console.log(
      `published-names: ${source.path} predates the column per SDK; nothing checked. Name a registry with the columns in ${REGISTRY_VARIABLE}.`,
    );

    return;
  }

  expect(columns.lists.length, "the registry lists no TypeScript column").toBeGreaterThan(0);
  expect(
    columns.refusals,
    "these capabilities carry no TypeScript list the gate can read. Write each as the list of names a TypeScript consumer calls for it",
  ).toEqual([]);
});

test(
  "every name the TypeScript column lists is declared by an entry point",
  () => {
    if (!runs()) return;

    const { declares, specifiers } = lookup();
    const names = columns.lists.flatMap(({ id, names: listed }) =>
      listed.map((name) => ({ id, name })),
    );

    // The controls: a program that loaded no entry point, or a column that lists nothing, would
    // report every name declared in the words a correct tree reports itself in.
    expect(specifiers.length, "the program read almost no entry point").toBeGreaterThan(10);
    expect(names.length, "the TypeScript column lists almost nothing").toBeGreaterThan(100);

    const undeclared = names
      .filter(({ name }) => !declares(name))
      .map(({ id, name }) => `${id}: ${name}`);

    expect(
      undeclared,
      "the registry names these for TypeScript and no entry point declares them. Publish the " +
        "name, or correct the registry's typescript column to the name a consumer calls",
    ).toEqual([]);

    console.log(
      `published-names: ${names.length} checked, 0 exempt (${new Set(names.map(({ name }) => name)).size} distinct, over ${columns.lists.length} capabilities)`,
    );
  },
  PROGRAM_TIMEOUT_MS,
);

test(
  "the program reads each package's entry points from source, never from a build",
  () => {
    if (!runs()) return;

    const { files, specifiers } = lookup();
    const packages = join(ROOT, "packages");

    for (const name of PUBLISHED_PACKAGES) {
      expect(existsSync(join(packages, name, "package.json")), name).toBe(true);
      expect(
        specifiers.some((specifier) => specifier === `@mountaya/${name}`),
        `@mountaya/${name}`,
      ).toBe(true);
    }

    // As `check-readme-snippets.mjs` holds its own program: a specifier that lands on a built
    // `dist` answers for the last build rather than for this tree, and nothing else would say so.
    const builds = files.filter(
      (file) => file.startsWith(packages) && file.split(sep).includes("dist"),
    );

    expect(builds, "the program read these from a build").toEqual([]);
  },
  PROGRAM_TIMEOUT_MS,
);

/**
 * A lookup over modules held in memory: `@mountaya/fixture` and its subpath, each a file no disk
 * holds, compiled as the published entry points are.
 */
const plantedLookup = (modules) => {
  const options = {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ES2023,
    types: [],
  };
  const directory = join(ROOT, "planted");
  const files = new Map(
    Object.entries(modules).map(([name, text]) => [join(directory, name), text]),
  );
  const host = ts.createCompilerHost(options, true);
  const directoryExists = host.directoryExists?.bind(host);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  // Resolution looks for a module only in a directory that exists, and this one exists nowhere
  // but here.
  host.directoryExists = (path) => path === directory || (directoryExists?.(path) ?? true);
  host.fileExists = (file) => files.has(file) || fileExists(file);
  host.readFile = (file) => files.get(file) ?? readFile(file);
  host.getSourceFile = (file, version, onError, shouldCreate) => {
    const text = files.get(file);

    return text === undefined
      ? getSourceFile(file, version, onError, shouldCreate)
      : ts.createSourceFile(file, text, version, true, ts.ScriptKind.TS);
  };

  return declarationLookup(
    [
      ["@mountaya/fixture", join(directory, "index.ts")],
      ["@mountaya/fixture/extra", join(directory, "extra.ts")],
    ],
    options,
    host,
  );
};

const planted = plantedLookup({
  "engine.ts": [
    "export class Engine {",
    "  static create(): Engine { return new Engine(); }",
    "  readonly zoom = 1;",
    "  private held = 0;",
    "  #sealed = 0;",
    "  protected kept(): number { return this.held + this.#sealed; }",
    "  run(): void {}",
    "}",
    "export interface Options { readonly zoom: number; }",
    "export type Shape = { readonly id: string } & { readonly name: string };",
  ].join("\n"),
  "extra.ts": "export const table = { first: 1 } as const;",
  "index.ts": [
    'export { Engine, Engine as Renamed, type Options, type Shape } from "./engine.js";',
    'export enum Kind { Line = "line" }',
    "export function convert(value: number): number { return value; }",
  ].join("\n"),
});

test("the lookup declares an exported name, and a member of what it exports, an alias followed", () => {
  for (const name of [
    "Engine",
    "Renamed",
    "Options",
    "Shape",
    "Kind",
    "convert",
    "table",
    // An instance member, a static one, and a member reached through the alias.
    "Engine.run",
    "Engine.zoom",
    "Engine.create",
    "Renamed.run",
    // An interface's member, a type alias's, a constant object's and an enum's.
    "Options.zoom",
    "Shape.name",
    "table.first",
    "Kind.Line",
  ]) {
    expect(planted.declares(name), name).toBe(true);
  }
});

test("the lookup refuses a name no entry point declares, and one written in another case", () => {
  for (const name of [
    // Undeclared: a name, and a member of a name that is declared.
    "Missing",
    "Engine.missing",
    // Written in another case than the declaration's.
    "engine",
    "ENGINE",
    "Engine.Run",
    "options.zoom",
    "Kind.line",
    // A member no consumer reaches: private, protected, and the class's own prototype.
    "Engine.held",
    "Engine.kept",
    "Engine.prototype",
    // Neither `Name` nor `Type.member`, as a member written private, and one reached through two.
    "Engine.#sealed",
    "Engine.run.length",
  ]) {
    expect(planted.declares(name), name).toBe(false);
  }
});

test("a column is read where it is a list, and refused where it is scoped, missing or misshapen", () => {
  const read = typescriptColumns({
    capabilities: [
      { id: "geo.listed", published: { dart: ["a"], typescript: ["A", "B.c"] } },
      { id: "geo.unpublished" },
      { id: "geo.scoped", published: { dart: ["a"], typescript: "scoped" } },
      { id: "geo.missing", published: { dart: ["a"] } },
      { id: "geo.flat", published: ["A"] },
      { id: "geo.misshapen", published: { typescript: ["A.b.c", 1] } },
    ],
  });

  expect(read.shape).toBe("columns");
  expect(read.lists).toEqual([
    { id: "geo.listed", names: ["A", "B.c"] },
    { id: "geo.misshapen", names: [] },
  ]);
  expect(read.refusals).toEqual([
    "geo.scoped: typescript is scoped, and TypeScript scopes nothing. List the names a TypeScript consumer calls for it.",
    "geo.missing: typescript is undefined. List the names a TypeScript consumer calls for it.",
    'geo.flat: published is ["A"], where every other capability gives a column per SDK. Write it as one, with a typescript list.',
    'geo.misshapen: typescript lists "A.b.c", which is not Name or Type.member.',
    "geo.misshapen: typescript lists 1, which is not Name or Type.member.",
  ]);

  // A registry whose every `published` is a list predates the columns, and names no TypeScript
  // spelling.
  expect(
    typescriptColumns({ capabilities: [{ id: "geo.flat", published: ["A"] }, { id: "geo.none" }] }),
  ).toEqual({ lists: [], refusals: [], shape: "flat" });
});

test("the registry is the checkout's unless a variable names one, which must exist", () => {
  expect(registrySource(ROOT, {})).toEqual({
    named: false,
    path: join(ROOT, "..", "schemas", "sdk", "registry.yaml"),
    variable: null,
  });
  // A whole checkout, by the name every SDK reads, and a registry alone, which wins over it.
  expect(registrySource(ROOT, { MOUNTAYA_SCHEMAS_DIR: join(ROOT, "contract") })).toEqual({
    named: true,
    path: join(ROOT, "contract", "sdk", "registry.yaml"),
    variable: "MOUNTAYA_SCHEMAS_DIR",
  });
  expect(
    registrySource(ROOT, {
      MOUNTAYA_SCHEMAS_DIR: join(ROOT, "contract"),
      PUBLISHED_NAMES_REGISTRY: join(ROOT, "registry.yaml"),
    }).path,
  ).toBe(join(ROOT, "registry.yaml"));
  // The variable as a contributor writes it, by the name this file's header documents.
  expect(registrySource(ROOT, { PUBLISHED_NAMES_REGISTRY: "" }).named).toBe(false);

  const named = registrySource(ROOT, {
    PUBLISHED_NAMES_REGISTRY: join(ROOT, "no-such-registry.yaml"),
  });

  expect(named).toEqual({
    named: true,
    path: join(ROOT, "no-such-registry.yaml"),
    variable: REGISTRY_VARIABLE,
  });
  expect(() => readRegistry(named)).toThrow(`${REGISTRY_VARIABLE} names`);
  // An absent checkout is a contributor's choice, and reads as no registry.
  expect(readRegistry({ named: false, path: named.path })).toBeNull();
});
