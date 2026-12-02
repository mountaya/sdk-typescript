// The names the contract's registry says a TypeScript consumer calls, held to what the packages
// publish.
//
// `sdk/registry.yaml` in `mountaya/schemas` gives each public capability a `published` mapping
// with a column per SDK, each the exact spelling that SDK declares: `typescript`, `dart`, `swift`,
// `kotlin`. Each SDK is held to its own column, so a capability's names stay the names a consumer
// of that SDK finds, whatever another SDK spells. TypeScript keeps its own idiom (a `Mountaya`
// prefix where a name meets a platform global, a `get…` reader on a class), and scopes nothing:
// every capability the registry gives a `published` mapping carries a TypeScript list.
//
// What a name means is stated once, in {@link declarationLookup}: `Name` is exported by an entry
// point, and `Type.member` is a member a consumer reaches on what an entry point exports. The
// entry points are those of every package a consumer of the transport, geo and map layers
// installs, `@mountaya/studio` and `@mountaya/studio-react` left out: the studio layer is
// TypeScript's alone, and the registry gives it no `published`. They are compiled from source, as
// `check-readme-snippets.mjs` resolves them, so the gate answers for this tree and never for the
// last build.
//
// Read by `published-names.test.mjs`, the gate, and by `conformance.test.mjs`, whose report lists
// the names a run verified.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import ts from "@typescript/typescript6";
import { parse } from "yaml";

import { SCHEMAS_VARIABLE, schemasCheckout } from "../../lib/schemasCheckout.mjs";
import { consumerOptions, reactTypePin, sourceEntries } from "../readme/lib/consumerSnippets.mjs";

/** The packages whose entry points the names are read from, by their directory under `packages/`. */
export const PUBLISHED_PACKAGES = ["client", "client-react", "elements", "elements-react"];

/**
 * The environment variable naming a registry to read in place of the contract checkout's: a path
 * to a `registry.yaml` alone, where `MOUNTAYA_SCHEMAS_DIR` names a whole checkout.
 */
export const REGISTRY_VARIABLE = "PUBLISHED_NAMES_REGISTRY";

/** A published name: `Name`, or `Type.member`. */
const publishedNameShape = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?$/;

/**
 * The registry a run reads: the file {@link REGISTRY_VARIABLE} names, else `sdk/registry.yaml` of
 * the checkout `MOUNTAYA_SCHEMAS_DIR` names, else that of the `schemas` checkout beside the
 * repository at `root`.
 *
 * @returns The path, whether a variable named it, and which one did.
 */
export const registrySource = (root, environment = process.env) => {
  const named = environment[REGISTRY_VARIABLE];
  if (named !== undefined && named !== "") {
    return { named: true, path: resolve(named), variable: REGISTRY_VARIABLE };
  }

  const checkout = schemasCheckout(root, environment);

  return {
    named: checkout.named,
    path: join(checkout.directory, "sdk", "registry.yaml"),
    variable: checkout.named ? SCHEMAS_VARIABLE : null,
  };
};

/**
 * The registry at `source`, parsed, or null where the checkout is absent.
 *
 * @throws {Error} Where the variable names a file that does not exist: a path stated on purpose
 *   and missing is a mistake, where an absent checkout is a contributor's choice.
 */
export const readRegistry = (source) => {
  if (!existsSync(source.path)) {
    if (source.named) {
      throw new Error(
        `${source.variable} names ${source.path}, which does not exist. Name a contract that holds one, or unset it to read the schemas checkout's.`,
      );
    }

    return null;
  }

  return parse(readFileSync(source.path, "utf8"));
};

/**
 * The TypeScript column of every capability the registry gives a `published` mapping.
 *
 * A registry whose every `published` is a list predates the columns, and answers `shape: "flat"`
 * with no list: it names no TypeScript spelling, and a list of names compared without regard to
 * case is no column of this SDK's. In a registry with the columns, a capability whose `published`
 * is a list anyway, one with no `typescript` column, one whose column is `scoped`, and a name that
 * is neither `Name` nor `Type.member` are each answered as a refusal, a sentence naming it.
 *
 * @returns `shape`, `"columns"` or `"flat"`; `lists`, each capability's id and its names, in the
 *   registry's order; and `refusals`.
 */
export const typescriptColumns = (registry) => {
  const carrying = (registry.capabilities ?? []).filter(
    (capability) => capability.published !== undefined,
  );
  if (carrying.length > 0 && carrying.every(({ published }) => Array.isArray(published))) {
    return { lists: [], refusals: [], shape: "flat" };
  }

  const lists = [];
  const refusals = [];
  for (const { id, published } of carrying) {
    if (published === null || typeof published !== "object" || Array.isArray(published)) {
      refusals.push(
        `${id}: published is ${JSON.stringify(published)}, where every other capability gives a column per SDK. Write it as one, with a typescript list.`,
      );
      continue;
    }

    const column = published.typescript;
    if (column === "scoped") {
      refusals.push(
        `${id}: typescript is scoped, and TypeScript scopes nothing. List the names a TypeScript consumer calls for it.`,
      );
      continue;
    }
    if (!Array.isArray(column)) {
      refusals.push(
        `${id}: typescript is ${JSON.stringify(column)}. List the names a TypeScript consumer calls for it.`,
      );
      continue;
    }

    const wellFormed = (name) => typeof name === "string" && publishedNameShape.test(name);
    for (const name of column.filter((listed) => !wellFormed(listed))) {
      refusals.push(
        `${id}: typescript lists ${JSON.stringify(name)}, which is not Name or Type.member.`,
      );
    }
    lists.push({ id, names: column.filter(wellFormed) });
  }

  return { lists, refusals, shape: "columns" };
};

/** Whether a member is one a consumer reaches: neither private, protected nor `#`-private. */
const isPublished = (member) => {
  if (member.name.startsWith("#") || member.name.startsWith("__#")) {
    return false;
  }

  const flags = ts.getDeclarationModifierFlagsFromSymbol(member);

  return (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) === 0;
};

/**
 * declarationLookup compiles entry points as one program and answers which names they declare.
 *
 * `Name` is declared where some entry point exports it under that name, an alias followed to what
 * it names. `Type.member` is declared where `Name` is, and `member` is one a consumer reaches on
 * it: a property of its declared type (a class's instance member, an interface's or a type
 * alias's property), a property of its value's type (a class's static member, a constant
 * object's property), or an enum's member. A private, a protected or a `#`-private member is no
 * member a consumer reaches, and neither is a class's `prototype`. Names compare by their exact
 * text.
 *
 * @param entries The entry points, as `[specifier, file]` pairs.
 * @param options The compiler options.
 * @param host The compiler host, for a program over files that are not on the disk.
 * @returns `declares(name)`, the specifiers of the `entries`, and the files the program read.
 * @throws {Error} Where an entry point does not load as a module.
 */
export const declarationLookup = (
  entries,
  options,
  host = ts.createCompilerHost(options, true),
) => {
  const program = ts.createProgram(
    entries.map(([, file]) => file),
    options,
    host,
  );
  const checker = program.getTypeChecker();

  /** Each exported name, with what each entry point exporting it names. */
  const exported = new Map();
  for (const [specifier, file] of entries) {
    const source = program.getSourceFile(file);
    const module = source === undefined ? undefined : checker.getSymbolAtLocation(source);
    if (module === undefined) {
      throw new Error(`published-names: ${specifier} (${file}) does not load as a module.`);
    }

    for (const symbol of checker.getExportsOfModule(module)) {
      const named = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      exported.set(symbol.name, [...(exported.get(symbol.name) ?? []), named]);
    }
  }

  const membersOf = new Map();
  const members = (symbol) => {
    let names = membersOf.get(symbol);
    if (names !== undefined) {
      return names;
    }

    names = new Set();
    const read = (type) => {
      for (const member of checker.getPropertiesOfType(type)) {
        if (member.name !== "prototype" && isPublished(member)) {
          names.add(member.name);
        }
      }
    };
    if (
      symbol.flags &
      (ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)
    ) {
      read(checker.getDeclaredTypeOfSymbol(symbol));
    }
    if (symbol.flags & ts.SymbolFlags.Value) {
      read(checker.getTypeOfSymbol(symbol));
    }
    if (symbol.flags & ts.SymbolFlags.Enum) {
      for (const member of symbol.exports?.keys() ?? []) {
        names.add(ts.unescapeLeadingUnderscores(member));
      }
    }
    membersOf.set(symbol, names);

    return names;
  };

  const declares = (name) => {
    if (typeof name !== "string" || !publishedNameShape.test(name)) {
      return false;
    }

    const [head, member] = name.split(".");
    const named = exported.get(head) ?? [];

    return member === undefined
      ? named.length > 0
      : named.some((symbol) => members(symbol).has(member));
  };

  return {
    declares,
    files: program.getSourceFiles().map(({ fileName }) => fileName),
    specifiers: entries.map(([specifier]) => specifier),
  };
};

/**
 * The lookup over the entry points of {@link PUBLISHED_PACKAGES} in the repository at `root`,
 * each read from its source through the `@mountaya/source` condition, under a consumer's options.
 */
export const publishedLookup = (root) =>
  declarationLookup(
    PUBLISHED_PACKAGES.flatMap((name) => sourceEntries(join(root, "packages", name))),
    consumerOptions(reactTypePin(root)),
  );

/**
 * The names each capability's TypeScript column lists that `declares` answers, by capability id
 * in the order of the ids, each list in the registry's order: what a run verified, and an empty
 * list where it verified none. A capability whose column is no list, and a registry that predates
 * the columns, add no entry.
 */
export const verifiedNames = (registry, declares) => {
  const { lists, shape } = typescriptColumns(registry);
  if (shape === "flat") {
    return {};
  }

  return Object.fromEntries(
    lists
      .map(({ id, names }) => [id, names.filter((name) => declares(name))])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
};
