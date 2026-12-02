// Generates the README's exports table from the export declarations in every entry point's
// barrel.
//
// Generated rather than maintained by hand because a hand-written table is only ever
// correct on the day it is written: a package grows a member, the barrel grows a line,
// and the README keeps describing the package as it was. A reader then concludes the thing
// they need is not shipped, and nothing anywhere says otherwise.
//
//   node scripts/generate/generate-readme-exports.mjs
//   node scripts/generate/generate-readme-exports.mjs --check    # non-zero on drift
//
// Every entry point, derived from `exports` in package.json, and one table each. Deriving from
// the manifest is what keeps a NEW entry point documented on the day it ships, rather than on
// the day somebody notices.
//
// A table has a row per kind directory a name is declared under (`components`, `hooks`, `rules`
// and the rest of the closed list `AGENTS.md` states), headed `Declared under` because the
// directory is where a name lives rather than what it is, and a `Values` and a `Types` column.
// A module's path is never printed: a consumer imports from the entry point, and a path would
// change with every internal move. A name another package declares has a row under that
// package's name, which is a thing a consumer can install.
//
// The root lists what no subpath it mirrors already lists. A subpath is mirrored when every
// name it publishes is published by the root from the same declaration, and the root's table
// names those subpaths in one line instead of repeating their rows.
//
// Each barrel is parsed with the TypeScript compiler rather than with a regular expression,
// so `export type { … }`, a per-specifier `type` modifier and an `as` rename are each read
// the way the compiler reads them, which is what makes the Types column trustworthy.

import fs from "node:fs";
import path from "node:path";

import ts from "@typescript/typescript6";

import { isModuleSubpath } from "../lib/moduleSubpaths.mjs";
import { generatedSpan, parseModule } from "../lib/proseSources.mjs";
import { resolveSpecifier } from "../lib/publicSurface.mjs";

// The package whose README is being generated, which is the directory npm ran this from, NOT
// the directory this file sits in. One copy serves every package in the workspace, and
// `import.meta.dirname` would name the place the script lives rather than the package.
const ROOT = process.cwd();
const CHECK = process.argv.includes("--check");

const README = path.join(ROOT, "README.md");
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).name;

/**
 * The kind directories a row is named by, in the order the rows are written. A name declared
 * outside every kind directory is written under `CONTRACT` when a generator wrote its module
 * and under `ENTRY` when the entry point's own module declares it.
 */
const KINDS = [
  "components",
  "contracts",
  "engines",
  "handlers",
  "hooks",
  "providers",
  "rules",
  "stores",
  "testing",
];
const CONTRACT = "generated from the contract";
const ENTRY = "the entry point";

/**
 * The entry points that have a barrel, and the source file each one resolves to.
 *
 * Read off the `@mountaya/source` condition rather than guessed from the subpath: that
 * condition is the one every package in this family publishes its own source under, so it
 * answers where a barrel lives without this script encoding a directory convention that a
 * future package would be free to break.
 *
 * A stylesheet has no barrel and `./package.json` is not code; everything else is documented.
 */
const entryPoints = () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

  return Object.entries(manifest.exports ?? {})
    .filter(([subpath]) => isModuleSubpath(subpath))
    .map(([subpath, target]) => {
      const source = typeof target === "string" ? target : target["@mountaya/source"];
      if (typeof source !== "string") {
        console.error(`generate-readme-exports: ${subpath} publishes no @mountaya/source path.`);
        process.exit(1);
      }

      return { barrel: path.join(ROOT, source), subpath };
    })
    .sort((a, b) => byName(a.subpath, b.subpath));
};

const START = "<!-- exports:start -->";
const END = "<!-- exports:end -->";

/**
 * byName orders identifiers case-insensitively, falling back to the exact spelling so the
 * result is total. Deliberately not `localeCompare`: that reads the ambient locale, and this
 * output is compared byte for byte by `--check` on machines that do not share one.
 */
const byName = (a, b) => {
  const [la, lb] = [a.toLowerCase(), b.toLowerCase()];

  if (la !== lb) {
    return la < lb ? -1 : 1;
  }

  return a < b ? -1 : a > b ? 1 : 0;
};

/**
 * unplaced ends the run on an export the table has no row for, naming the line it is written on.
 *
 * It never returns. A form stepped over in silence is a name with no row, which a reader takes
 * for a name that is not shipped, so the generator writes no table it knows to be short.
 */
const unplaced = (source, node, what) => {
  const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));

  console.error(
    `generate-readme-exports: ${path.relative(ROOT, source.fileName)}:${line + 1} ${what}`,
  );
  console.error(
    "The table lists an export under the name a consumer imports it by. Export it by name: on its declaration, from its module, or in a list of names the barrel declares or imports.",
  );
  process.exit(1);
};

/** What a default export is refused with, in whichever spelling it is written. */
const DEFAULT_EXPORT = "is a default export, which has no name of its own.";

/** Parsed modules, so a module several barrels reach is read once. */
const parsed = new Map();

/** The parsed form of one module on disk, with parent nodes set for the modifier reads. */
const parse = (file) => {
  let source = parsed.get(file);
  if (source === undefined) {
    source = parseModule(file, fs.readFileSync(file, "utf8"));
    parsed.set(file, source);
  }

  return source;
};

/**
 * The names a statement binds as values: every name of a variable statement, destructured or
 * not, and the name of a function, a class or an enum. Any other statement binds none.
 */
const valueNamesOf = (statement) => {
  if (ts.isVariableStatement(statement)) {
    const names = [];
    const bind = (name) => {
      if (ts.isIdentifier(name)) {
        names.push(name.text);
      } else {
        for (const element of name.elements) {
          if (!ts.isOmittedExpression(element)) {
            bind(element.name);
          }
        }
      }
    };

    for (const declaration of statement.declarationList.declarations) {
      bind(declaration.name);
    }

    return names;
  }

  return (ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isEnumDeclaration(statement)) &&
    statement.name !== undefined
    ? [statement.name.text]
    : [];
};

/** Whether a statement carries the `export` keyword. */
const isExported = (statement) =>
  (ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Export) !== 0;

/**
 * The module that declares one name a module exports, following named re-exports, a list of
 * imported names and stars to the declaration. A module republished by a namespace is the
 * namespace's declaration. The answer is the module itself where the chain leaves the disk, and
 * null where the module does not export the name at all.
 */
const declarationOf = (file, name, seen = new Set()) => {
  const key = `${file}\u0000${name}`;
  if (seen.has(key)) {
    return null;
  }
  seen.add(key);

  const source = parse(file);
  const imports = new Map();

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      for (const element of importElements(statement)) {
        imports.set(element.local, { original: element.original, specifier: element.specifier });
      }
    }
  }

  const stars = [];
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      const specifier =
        statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : null;
      const clause = statement.exportClause;

      if (clause === undefined) {
        if (specifier !== null) {
          stars.push(specifier);
        }
      } else if (ts.isNamespaceExport(clause)) {
        if (clause.name.text === name && specifier !== null) {
          return moduleOf(file, specifier);
        }
      } else {
        for (const element of clause.elements) {
          if (element.name.text !== name) {
            continue;
          }
          const original = (element.propertyName ?? element.name).text;
          if (specifier !== null) {
            return moduleOf(file, specifier, original);
          }
          const origin = imports.get(original);

          return origin === undefined
            ? { path: file }
            : moduleOf(file, origin.specifier, origin.original);
        }
      }
    } else if (isExported(statement)) {
      const declares =
        ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
          ? [statement.name.text]
          : valueNamesOf(statement);
      if (declares.includes(name)) {
        return { path: file };
      }
    }
  }

  for (const specifier of stars) {
    const target = resolveSpecifier(file, specifier);
    const found = target === null ? null : declarationOf(target, name, seen);
    if (found !== null) {
      return found;
    }
  }

  return null;
};

/**
 * The module a specifier written in `file` names, as a table reads it: a package by its name,
 * and a module of this package by the module that declares `name` there, or by the module
 * itself where no name is asked for or the chain leaves the disk.
 */
const moduleOf = (file, specifier, name = null) => {
  if (!specifier.startsWith(".")) {
    return { external: specifier };
  }

  const target = resolveSpecifier(file, specifier);
  if (target === null) {
    return { path: path.join(path.dirname(file), specifier.replace(/\.js$/, "")) };
  }

  return (name === null ? null : declarationOf(target, name)) ?? { path: target };
};

/** Every name an import declaration binds, with the name it had upstream and its module. */
const importElements = (statement) => {
  const clause = statement.importClause;
  const specifier = statement.moduleSpecifier.text;
  const typeOnly = clause?.isTypeOnly === true;
  const elements = [];

  if (clause?.name !== undefined) {
    elements.push({ local: clause.name.text, original: "default", specifier, typeOnly });
  }

  const bindings = clause?.namedBindings;
  if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
    elements.push({ local: bindings.name.text, original: null, specifier, typeOnly });
  } else {
    for (const element of bindings?.elements ?? []) {
      elements.push({
        local: element.name.text,
        original: (element.propertyName ?? element.name).text,
        specifier,
        typeOnly: typeOnly || element.isTypeOnly,
      });
    }
  }

  return elements;
};

/**
 * What a barrel binds in its own scope: each name it imports, with the module it comes from
 * and whether the import is a type's, and each name it declares, as a type or a value.
 *
 * A list with no module, `export { a };`, publishes by reference to one of these, so the row
 * and the column of each listed name are read here. A name declared as both a type and a value
 * is a value: the list publishes both under it.
 */
const bindingsOf = (source) => {
  const imported = new Map();
  const declared = new Map();

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      for (const element of importElements(statement)) {
        imported.set(element.local, element);
      }
    } else if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      if (!declared.has(statement.name.text)) {
        declared.set(statement.name.text, "type");
      }
    } else {
      for (const name of valueNamesOf(statement)) {
        declared.set(name, "value");
      }
    }
  }

  return { declared, imported };
};

/**
 * The names a module republished whole by `export * from` publishes, each with the columns it
 * is listed in (`values`, `types` or both, for a name declared as a value and as a type): what
 * the module declares and lists under `export`, and what a star of its own reaches. A name a
 * star reaches that another statement of the module also exports is the module's.
 *
 * A star never republishes a default export, so none is read. A star of the module's own over a
 * package or over a module that is not on the disk ends the run by its line, as the same star in
 * a barrel does: the table would list its names under nothing it can read.
 */
const starNames = (file, seen = new Set()) => {
  const names = new Map();
  if (seen.has(file)) {
    return names;
  }
  seen.add(file);

  const source = parse(file);
  const { declared, imported } = bindingsOf(source);
  const own = new Set();
  const add = (name, column) => {
    if (name === "default") {
      return;
    }
    own.add(name);
    names.set(name, new Set([...(names.get(name) ?? []), column]));
  };
  const columnOf = (typeOnly) => (typeOnly ? "types" : "values");

  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      const specifier =
        statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : null;

      if (clause === undefined) {
        if (specifier === null) {
          continue;
        }
        if (!specifier.startsWith(".")) {
          unplaced(
            source,
            statement,
            `republishes \`${specifier}\` inside a module a star republishes.`,
          );
        }
        const target = resolveSpecifier(file, specifier);
        if (target === null) {
          unplaced(source, statement, "republishes a module that is not on the disk.");
        }
        for (const [name, columns] of starNames(target, seen)) {
          if (!own.has(name)) {
            names.set(
              name,
              statement.isTypeOnly
                ? new Set(["types"])
                : new Set([...(names.get(name) ?? []), ...columns]),
            );
          }
        }
      } else if (ts.isNamespaceExport(clause)) {
        add(clause.name.text, columnOf(statement.isTypeOnly));
      } else {
        for (const element of clause.elements) {
          const local = (element.propertyName ?? element.name).text;
          const typeOnly =
            statement.isTypeOnly ||
            element.isTypeOnly ||
            (specifier === null &&
              (imported.get(local)?.typeOnly === true || declared.get(local) === "type"));
          add(element.name.text, columnOf(typeOnly));
        }
      }
    } else if (isExported(statement)) {
      if ((ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Default) !== 0) {
        continue;
      }
      if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
        add(statement.name.text, "types");
      }
      for (const name of valueNamesOf(statement)) {
        add(name, "values");
      }
    }
  }

  return names;
};

/**
 * publication reads one barrel into the names it publishes, each with its column (`values` or
 * `types`) and the module that declares it.
 *
 * Each way a name reaches a consumer is read. A named re-export and a name a list with no module
 * publishes by reference are followed to their declaration. A namespace, `export * as rest from
 * "./x.js"`, is one name over the whole of a module and is placed by that module. A module
 * republished whole, `export * from "./x.js"`, publishes every name that module exports, each
 * placed by the module that declares it, as a named re-export of it would be. And a declaration
 * the barrel carries itself, `export class Mountaya`, is placed by the barrel.
 *
 * A name the barrel publishes by a statement of its own and a star reaches too is the
 * statement's: a module's own export shadows a star's, so a consumer importing the name gets what
 * the statement names, and the table lists it there alone.
 *
 * A reader who finds no row for a name concludes it is not shipped, so an export the table
 * cannot place ends the run by its line (`unplaced`) and is never stepped over: a default
 * export in any spelling, which has no name a consumer imports it by; a namespace or an import
 * alias declared under `export`; a listed name the barrel neither declares nor imports; and a
 * star over a module that is not on the disk, whose names nothing can read.
 */
const publication = (barrel) => {
  const source = parse(barrel);
  const bindings = bindingsOf(source);
  const published = [];
  const starred = [];
  const publish = (column, name, module) => published.push({ column, module, name });

  for (const statement of source.statements) {
    if (ts.isExportAssignment(statement)) {
      unplaced(source, statement, DEFAULT_EXPORT);
    }

    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;

      if (statement.moduleSpecifier === undefined) {
        // A list with no module is a list of names: a star takes a module.
        const listed = clause !== undefined && ts.isNamedExports(clause) ? clause.elements : [];

        for (const element of listed) {
          const local = (element.propertyName ?? element.name).text;
          const typeOnly = statement.isTypeOnly || element.isTypeOnly;
          const origin = bindings.imported.get(local);
          const kind = bindings.declared.get(local);

          if (element.name.text === "default") {
            unplaced(source, element, DEFAULT_EXPORT);
          } else if (origin !== undefined) {
            const module =
              origin.original === null
                ? moduleOf(barrel, origin.specifier)
                : moduleOf(barrel, origin.specifier, origin.original);
            publish(typeOnly || origin.typeOnly ? "types" : "values", element.name.text, module);
          } else if (kind !== undefined) {
            publish(typeOnly || kind === "type" ? "types" : "values", element.name.text, {
              path: barrel,
            });
          } else {
            unplaced(
              source,
              element,
              `lists \`${local}\`, which the barrel neither declares nor imports.`,
            );
          }
        }

        continue;
      }

      if (!ts.isStringLiteral(statement.moduleSpecifier)) {
        unplaced(source, statement, "re-exports from a module it does not name by a string.");
      }

      const specifier = statement.moduleSpecifier.text;

      if (clause === undefined) {
        const target = resolveSpecifier(barrel, specifier);
        if (!specifier.startsWith(".")) {
          publish(statement.isTypeOnly ? "types" : "values", null, { external: specifier });
        } else if (target === null) {
          unplaced(source, statement, "republishes a module that is not on the disk.");
        } else {
          for (const [name, columns] of starNames(target)) {
            const module = declarationOf(target, name) ?? { path: target };
            for (const column of statement.isTypeOnly ? ["types"] : columns) {
              starred.push({ column, module, name });
            }
          }
        }

        continue;
      }

      if (ts.isNamespaceExport(clause)) {
        if (clause.name.text === "default") {
          unplaced(source, clause, DEFAULT_EXPORT);
        }
        publish(
          statement.isTypeOnly ? "types" : "values",
          clause.name.text,
          moduleOf(barrel, specifier),
        );

        continue;
      }

      for (const element of clause.elements) {
        if (element.name.text === "default") {
          unplaced(source, element, DEFAULT_EXPORT);
        }

        const typeOnly = statement.isTypeOnly || element.isTypeOnly;
        publish(
          typeOnly ? "types" : "values",
          element.name.text,
          moduleOf(barrel, specifier, (element.propertyName ?? element.name).text),
        );
      }

      continue;
    }

    const flags = ts.getCombinedModifierFlags(statement);
    if ((flags & ts.ModifierFlags.Export) === 0) {
      continue;
    }

    if ((flags & ts.ModifierFlags.Default) !== 0) {
      unplaced(source, statement, DEFAULT_EXPORT);
    }

    if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      publish("types", statement.name.text, { path: barrel });
      continue;
    }

    const names = valueNamesOf(statement);
    if (names.length === 0) {
      unplaced(
        source,
        statement,
        "exports a declaration that is no type, variable, function, class or enum.",
      );
    }

    for (const name of names) {
      publish("values", name, { path: barrel });
    }
  }

  const own = new Set(published.map(({ name }) => name));

  return [...published, ...starred.filter(({ name }) => !own.has(name))];
};

/**
 * The row a declaring module is listed under: a package by its name, a module of this package
 * by the nearest kind directory above it, a generated module outside every kind directory as
 * {@link CONTRACT}, and anything else as {@link ENTRY}.
 */
const rowOf = (module) => {
  if (module.external !== undefined) {
    return `\`${module.external}\``;
  }

  const directories = path.relative(ROOT, module.path).split(path.sep).slice(0, -1);
  const kind = directories.findLast((directory) => KINDS.includes(directory));

  if (kind !== undefined) {
    return kind;
  }

  return /\.gen(?:\.tsx?)?$/.test(module.path) ? CONTRACT : ENTRY;
};

/** The key a name is compared by across entry points: its column, its declaration and itself. */
const keyOf = ({ column, module, name }) =>
  `${column}\u0000${module.external ?? module.path}\u0000${name ?? "*"}`;

/**
 * The rows of one entry point, in the order {@link KINDS} gives, then a package's rows, then
 * {@link CONTRACT} and {@link ENTRY}. A name listed twice by one barrel, as an overloaded
 * function is, is one name of its row.
 */
const rowsOf = (published) => {
  const rows = new Map();

  for (const { column, module, name } of published) {
    const label = rowOf(module);
    const row = rows.get(label) ?? { label, types: new Set(), values: new Set(), whole: null };
    rows.set(label, row);

    if (name === null) {
      row.whole = column === "types" ? "type" : "name";
    } else {
      row[column].add(name);
    }
  }

  const rank = (label) => {
    const kind = KINDS.indexOf(label);

    return kind !== -1
      ? kind
      : label === CONTRACT
        ? KINDS.length + 1
        : label === ENTRY
          ? KINDS.length + 2
          : KINDS.length;
  };

  return [...rows.values()]
    .sort((a, b) => rank(a.label) - rank(b.label) || byName(a.label, b.label))
    .map((row) => ({
      label: row.label,
      types: [...row.types].sort(byName),
      values: [...row.values].sort(byName),
      whole: row.whole,
    }));
};

/**
 * The subpaths the root mirrors: each one whose every name the root publishes from the same
 * declaration. A subpath that publishes nothing mirrors nothing.
 */
const mirroredBy = (root, subpaths) => {
  const rootKeys = new Set(root.published.map(keyOf));

  return subpaths.filter(
    ({ published }) =>
      published.length > 0 && published.every((entry) => rootKeys.has(keyOf(entry))),
  );
};

/**
 * cell renders one column's names as inline code, or the word `none` when there are none.
 *
 * A word rather than a blank or a dash: a blank cell reads as a table that failed to render, and
 * a dash is punctuation the house style keeps out of prose. The word sits outside the code spans
 * every name is written in, so neither a reader nor a tool takes it for an export.
 *
 * `whole` is the same kind of words for a package republished through a star, whose names the
 * barrel does not state: `type` for every type of it, `name` for every name.
 */
const cell = (names, whole = null) => {
  const stated = [
    ...names.map((name) => `\`${name}\``),
    ...(whole === null ? [] : [`every ${whole} it exports`]),
  ];

  return stated.length === 0 ? "none" : stated.join(", ");
};

/** The specifier a reader would import from, which is what a heading names. */
const specifierOf = (subpath) => (subpath === "." ? PACKAGE : `${PACKAGE}/${subpath.slice(2)}`);

/** The sentence that names the subpaths whose rows the root's table leaves to their own. */
const mirrorLine = (mirrored) => {
  const names = mirrored.map(({ subpath }) => `\`${specifierOf(subpath)}\``);
  const listed =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

  return `The root also publishes every export of ${listed}, listed under ${names.length === 1 ? "its own heading" : "their own headings"}.`;
};

const table = (sections) =>
  [
    `${START}`,
    "",
    "<!-- Generated by scripts/generate/generate-readme-exports.mjs. Run `npm run generate:readme`. -->",
    ...sections.flatMap(({ mirrored, rows, subpath }) => [
      "",
      `#### \`${specifierOf(subpath)}\``,
      ...(mirrored.length === 0 ? [] : ["", mirrorLine(mirrored)]),
      ...(rows.length === 0
        ? []
        : [
            "",
            "| Declared under | Values | Types |",
            "| --- | --- | --- |",
            ...rows.map(
              (row) =>
                `| ${row.label} | ${cell(row.values, row.whole === "name" ? "name" : null)} | ` +
                `${cell(row.types, row.whole === "type" ? "type" : null)} |`,
            ),
          ]),
    ]),
    "",
    `${END}`,
  ].join("\n");

const readme = fs.readFileSync(README, "utf8");
// Read as the prose gates read it: a marker alone on its line, outside a block of code. The first
// place a marker's text sits may be a quote of it.
const region = generatedSpan(readme, "exports");

if (region === null) {
  console.error(`generate-readme-exports: README.md has no ${START} / ${END} region.`);
  console.error("Add the two markers where the table belongs, then re-run.");
  process.exit(1);
}

const read = entryPoints().map(({ barrel, subpath }) => ({
  published: publication(barrel),
  subpath,
}));
const root = read.find(({ subpath }) => subpath === ".");
const mirrored =
  root === undefined
    ? []
    : mirroredBy(
        root,
        read.filter((entry) => entry !== root),
      );
const mirroredKeys = new Set(mirrored.flatMap(({ published }) => published.map(keyOf)));
const sections = read.map((entry) => ({
  mirrored: entry === root ? mirrored : [],
  rows: rowsOf(
    entry === root
      ? entry.published.filter((published) => !mirroredKeys.has(keyOf(published)))
      : entry.published,
  ),
  subpath: entry.subpath,
}));
const generated = `${readme.slice(0, region.from)}${table(sections)}${readme.slice(region.to)}`;
const exported = new Set(read.flatMap(({ published }) => published.map(keyOf))).size;

/**
 * The lines that differ between the README on disk and the one this script would write, each
 * row under the specifier of the table it sits in.
 *
 * `--check` prints them rather than only reporting that the table "has drifted". The bare
 * report names the file and nothing else, which leaves a contributor running the generator and
 * reading the diff out of git, in a repository whose own rules make git the wrong place to
 * look for what a build step changed.
 *
 * A table is a set of rows, so the comparison is a set difference rather than a positional one:
 * a row added near the top of a table is reported alone, where a line-by-line comparison would
 * report every row below it as changed.
 */
const drift = (before, after) => {
  const rows = (text) => {
    const span = generatedSpan(text, "exports");
    if (span === null) {
      return [];
    }

    let heading = "";
    const found = [];
    for (const line of text.slice(span.from, span.to).split("\n")) {
      if (line.startsWith("#### ")) {
        heading = line.slice("#### ".length);
      } else if (
        (line.startsWith("| ") &&
          !line.startsWith("| Declared under |") &&
          !line.startsWith("| --- |")) ||
        line.startsWith("The root also publishes")
      ) {
        found.push(`${heading} ${line}`);
      }
    }

    return found;
  };

  const [was, is] = [new Set(rows(before)), new Set(rows(after))];

  return [
    ...[...was].filter((row) => !is.has(row)).map((row) => `  - ${row}`),
    ...[...is].filter((row) => !was.has(row)).map((row) => `  + ${row}`),
  ];
};

if (CHECK) {
  if (generated !== readme) {
    console.error("generate-readme-exports: README.md exports table has drifted.");

    // Bounded, because a first generation of a large package's table is every row at once and
    // a wall of them buries the message that says what to do about it.
    const rows = drift(readme, generated);
    for (const row of rows.slice(0, 20)) {
      console.error(row);
    }

    if (rows.length > 20) {
      console.error(`  … and ${rows.length - 20} more row(s)`);
    }

    console.error("Regenerate with: npm run generate:readme");
    process.exit(1);
  }

  console.log(
    `generate-readme-exports: ${exported} exports in ${sections.length} entry point(s) match`,
  );
  process.exit(0);
}

fs.writeFileSync(README, generated);
console.log(`generate-readme-exports: ${exported} exports in ${sections.length} entry point(s)`);
