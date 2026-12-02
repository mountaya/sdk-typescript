// The options a package's public constructors, factories and per-call option bags take, read off
// the package's own source with the TypeScript checker rather than listed beside the gate that
// holds them.
//
// An option is a member of a published type, and the type is what a caller writes against. A
// list of options kept beside a gate is right the day it is written and wrong the day a member
// is added, and a gate reading a stale list reports a validated surface it never looked at. The
// checker answers for `Omit`, `Partial`, `Record`, an `extends` chain and a union alike, which a
// syntax walk cannot: `BrowserClientOptions` is `ClientOptions` minus one member, and only a
// checker knows which members that leaves.
//
// What is reported, each under its kind:
//
//   - `number`: a member whose type is a number, a numeric literal union or a numeric enum, and
//     a member holding numbers in an array or a tuple, as `name[]`;
//   - `url`: every member of a record named `baseUrls`, whose values are URLs;
//   - `string`: a member whose type is a string, a string literal union or a string enum, and a
//     member holding strings in an array or a tuple, as `name[]`;
//   - `function`: a member a caller supplies as a function.
//
// A caller of the reader names the kinds it holds, and the reader records those alone: numbers
// and URLs where nothing is said. A member that takes more than one kind, a token passed as a
// string or as a function answering one, is one record whose kind names each (`function|string`).
//
// What is walked through: the object types the package itself declares, member by member, and
// the mapped types the standard library builds over them (`Partial`, `Record`, `Omit`).
//
// Whose options are read: a published class, by what its constructor takes, and a published
// factory, by what it is called with. A factory is a function whose published name opens with
// `create`: it builds what a constructor builds, and a caller configures it the same way. Any
// other published function takes a measure or a value to work on (the positions a distance is
// read between), which is an argument and no option, so it is passed over.
//
// What is passed over, each for its own reason:
//
//   - a type parameter, which is the caller's own type rather than one the package declares;
//   - a member of a function, since what a caller's function is called with is the package's to
//     state and not the caller's to configure;
//   - a class instance, which is a collaborator the caller built through its own constructor, so
//     that constructor answers for its options;
//   - an interface or class from the standard library (`AbortSignal`, `Headers`) and any type
//     from another package (MapLibre's options), which their owners validate;
//   - an error class, whose constructor arguments report a failure the package raised rather
//     than configure anything a caller chose.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";

import { entryPoints } from "../../lib/publicSurface.mjs";

/**
 * How deep an options object may nest before the walk stops. Options nest a handful of levels at
 * most (`constraints.zoom.min`), so the ceiling catches a recursive type the `seen` set somehow
 * missed, not a real option.
 */
const MAX_DEPTH = 8;

/** Whether a declaration sits in one of the compiler's own `lib.*.d.ts` files. */
const inDefaultLib = (program, declaration) =>
  program.isSourceFileDefaultLibrary(declaration.getSourceFile());

/**
 * Whether a type's symbol belongs to somebody else: an interface or class the standard library
 * declares, or anything another package declares.
 *
 * A mapped type the standard library builds (`Partial<X>`, `Record<K, V>`) is declared in a lib
 * file too, and is NOT foreign: its members are the caller's own, and passing over it would
 * lose every `baseUrls` entry, which is a `Partial<Record<Surface, string>>`.
 */
const isForeign = (program, symbol) =>
  (symbol?.declarations ?? []).some((declaration) =>
    inDefaultLib(program, declaration)
      ? (symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.Class)) !== 0
      : declaration.getSourceFile().fileName.includes("/node_modules/"),
  );

/** Whether a class reaches the standard library's `Error` through its base classes. */
const extendsError = (checker, program, classSymbol) => {
  const pending = [checker.getDeclaredTypeOfSymbol(classSymbol)];

  while (pending.length > 0) {
    const type = pending.pop();

    for (const base of checker.getBaseTypes(type) ?? []) {
      const symbol = base.getSymbol();

      if (
        symbol?.name === "Error" &&
        (symbol.declarations ?? []).some((declaration) => inDefaultLib(program, declaration))
      ) {
        return true;
      }

      if (base.isClassOrInterface()) {
        pending.push(base);
      }
    }
  }

  return false;
};

/** Whether a type is an object a caller fills in member by member, rather than a value. */
const isOptionsObject = (checker, type) => {
  const concrete = checker.getNonNullableType(type);

  return (
    (concrete.flags & ts.TypeFlags.Object) !== 0 &&
    !checker.isArrayType(concrete) &&
    !checker.isTupleType(concrete) &&
    concrete.getCallSignatures().length === 0
  );
};

/** The kinds a reader records where its caller names none: the ones a rule holds by value. */
const NUMERIC_KINDS = ["number", "url"];

/** Every kind the reader can record, for a caller that holds each of them to a rule. */
export const EVERY_KIND = ["function", "number", "string", "url"];

/** Whether a type, read without `null` and `undefined`, has one of the given flags. */
const hasFlags = (checker, type, flags) => (checker.getNonNullableType(type).flags & flags) !== 0;

/**
 * Records every option under one type, into `record(path, kind)`.
 *
 * `path` is the member path a caller writes (`["retry", "maxRetries"]`), and `kind` is one of
 * {@link EVERY_KIND}. `record` drops a kind its caller did not ask for.
 */
const walkOptions = (context, path, type, depth = 0, seen = new Set()) => {
  const { checker, program, record } = context;

  // A type parameter (`select?: S`) is the caller's own type rather than an option this package
  // declares. It is also where the walk would loop: the non-nullable form of `S` is `S & {}`,
  // whose first part is `S` again.
  if ((type.flags & ts.TypeFlags.Instantiable) !== 0) {
    return;
  }

  const concrete = checker.getNonNullableType(type);

  if ((concrete.flags & ts.TypeFlags.NumberLike) !== 0) {
    record(path.join("."), "number");

    return;
  }

  if ((concrete.flags & ts.TypeFlags.StringLike) !== 0) {
    record(path.join("."), "string");

    return;
  }

  if (concrete.isUnion() || concrete.isIntersection()) {
    for (const part of concrete.types) {
      walkOptions(context, path, part, depth, seen);
    }

    return;
  }

  if ((concrete.flags & ts.TypeFlags.Object) === 0 || depth > MAX_DEPTH || seen.has(concrete)) {
    return;
  }

  if (checker.isArrayType(concrete) || checker.isTupleType(concrete)) {
    const elements = checker.getTypeArguments(concrete);

    if (elements.some((element) => hasFlags(checker, element, ts.TypeFlags.NumberLike))) {
      record(`${path.join(".")}[]`, "number");
    }

    if (elements.some((element) => hasFlags(checker, element, ts.TypeFlags.StringLike))) {
      record(`${path.join(".")}[]`, "string");
    }

    return;
  }

  // A function is one value a caller supplies. What it takes and answers is no option.
  if (concrete.getCallSignatures().length > 0) {
    record(path.join("."), "function");

    return;
  }

  const symbol = concrete.getSymbol();

  if (
    concrete.getConstructSignatures().length > 0 ||
    (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Class) !== 0) ||
    isForeign(program, symbol)
  ) {
    return;
  }

  seen.add(concrete);

  for (const property of concrete.getProperties()) {
    const next = [...path, property.name];
    const propertyType = checker.getTypeOfSymbol(property);

    // A record named `baseUrls` holds one URL a surface. A list of that name holds strings, and
    // goes the way every string does.
    const urls = checker.getNonNullableType(propertyType);

    if (property.name === "baseUrls" && !checker.isArrayType(urls) && !checker.isTupleType(urls)) {
      for (const surface of urls.getProperties()) {
        record([...next, surface.name].join("."), "url");
      }

      continue;
    }

    walkOptions(context, next, propertyType, depth + 1, seen);
  }

  seen.delete(concrete);
};

/**
 * Whether an interface extends one of the per-call bags, directly or through another interface.
 */
const extendsAny = (checker, symbol, bags) => {
  const pending = [checker.getDeclaredTypeOfSymbol(symbol)];

  while (pending.length > 0) {
    const type = pending.pop();

    for (const base of checker.getBaseTypes(type) ?? []) {
      if (bags.has(base.getSymbol())) {
        return true;
      }

      if (base.isClassOrInterface()) {
        pending.push(base);
      }
    }
  }

  return false;
};

/** A published name a factory carries: `create`, then the thing it builds. */
const FACTORY_NAME = /^create[A-Z]/;

/**
 * Records the options one signature takes: a constructor's, or a factory's.
 *
 * The first parameter, when it is an options object, is walked from its members (`timeoutMs`,
 * `retry.maxRetries`). Any other parameter is named by itself (`maxBufferChars`).
 */
const walkParameters = (context, signature) => {
  for (const [index, parameter] of (signature?.parameters ?? []).entries()) {
    const type = context.checker.getTypeOfSymbol(parameter);

    walkOptions(
      context,
      index === 0 && isOptionsObject(context.checker, type) ? [] : [parameter.name],
      type,
    );
  }
};

/**
 * Every option a program's entry points publish, sorted by key.
 *
 * `entries` are the barrels to read, each with the specifier a caller imports it by; an owner is
 * named `<export> from "<specifier>"`, after the first entry that publishes it, so a class that
 * more than one entry publishes is walked once. `perCall` names the interfaces a caller passes
 * per call: each is walked whole, and an interface that extends one contributes only the members
 * it declares itself, since the rest are the base's and already reported.
 *
 * A constructor's first parameter, when it is an options object, is walked from its members
 * (`timeoutMs`, `retry.maxRetries`); any other parameter is named by itself (`maxBufferChars`).
 * A factory's parameters are read the same way, whether it is declared as a function or as a
 * constant that holds one.
 *
 * `kinds` are the kinds recorded, of {@link EVERY_KIND}: a member of any other kind is passed
 * over, so a caller that holds numbers alone is handed no string to find a rule for.
 *
 * Returns `{ key, kind, owner, path }` records, `key` being `<owner> <path>`. A member recorded
 * under more than one kind is one record, its `kind` naming each in order, joined by `|`.
 */
export const optionMembers = (program, entries, perCall = [], kinds = NUMERIC_KINDS) => {
  const checker = program.getTypeChecker();
  const members = new Map();
  const claimed = new Set();
  const resolved = entries.flatMap(({ file, specifier }) => {
    const source = program.getSourceFile(file);
    const module = source === undefined ? undefined : checker.getSymbolAtLocation(source);

    if (module === undefined) {
      throw new Error(`structureOptions: ${file} is not a module the program can read`);
    }

    return checker.getExportsOfModule(module).map((exported) => ({
      exported,
      specifier,
      symbol:
        (exported.flags & ts.SymbolFlags.Alias) !== 0
          ? checker.getAliasedSymbol(exported)
          : exported,
    }));
  });
  const bags = new Set(
    resolved.filter(({ exported }) => perCall.includes(exported.name)).map(({ symbol }) => symbol),
  );

  for (const { exported, specifier, symbol } of resolved) {
    if (claimed.has(symbol)) {
      continue;
    }

    const owner = `${exported.name} from "${specifier}"`;
    const context = {
      checker,
      program,
      record: (path, kind) => {
        if (!kinds.includes(kind)) {
          return;
        }

        const key = `${owner} ${path}`;
        const held = members.get(key)?.kind.split("|") ?? [];

        members.set(key, {
          key,
          kind: [...new Set([...held, kind])].sort().join("|"),
          owner,
          path,
        });
      },
    };

    if ((symbol.flags & ts.SymbolFlags.Class) !== 0 && !extendsError(checker, program, symbol)) {
      claimed.add(symbol);
      walkParameters(context, checker.getTypeOfSymbol(symbol).getConstructSignatures()[0]);

      continue;
    }

    if (
      FACTORY_NAME.test(exported.name) &&
      (symbol.flags & (ts.SymbolFlags.Function | ts.SymbolFlags.Variable)) !== 0
    ) {
      const [signature] = checker.getTypeOfSymbol(symbol).getCallSignatures();

      if (signature !== undefined) {
        claimed.add(symbol);
        walkParameters(context, signature);
      }

      continue;
    }

    if ((symbol.flags & ts.SymbolFlags.Interface) === 0) {
      continue;
    }

    if (bags.has(symbol)) {
      claimed.add(symbol);
      walkOptions(context, [], checker.getDeclaredTypeOfSymbol(symbol));
    } else if (extendsAny(checker, symbol, bags)) {
      claimed.add(symbol);

      for (const member of symbol.members?.values() ?? []) {
        if ((member.flags & ts.SymbolFlags.Property) !== 0) {
          walkOptions(context, [member.name], checker.getTypeOfSymbol(member));
        }
      }
    }
  }

  return [...members.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
};

/**
 * A program over one package's entry points, compiled with the package's own `tsconfig.json`,
 * and the entries in the shape {@link optionMembers} reads.
 *
 * The entries come from `package.json#exports` through {@link entryPoints}, in the manifest's
 * order, so `.` is read first and names what it shares with a subpath.
 */
export const packageProgram = (packageDir) => {
  const { name } = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  const entries = entryPoints(packageDir).map(({ barrel, subpath }) => ({
    file: barrel,
    specifier: subpath === "." ? name : `${name}${subpath.slice(1)}`,
  }));
  const config = ts.getParsedCommandLineOfConfigFile(
    join(packageDir, "tsconfig.json"),
    { noEmit: true },
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );

  if (config === undefined) {
    throw new Error(`structureOptions: ${packageDir}/tsconfig.json did not parse`);
  }

  return {
    entries,
    program: ts.createProgram({
      options: { ...config.options, noEmit: true },
      rootNames: entries.map(({ file }) => file),
    }),
  };
};
