import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, it } from "vite-plus/test";

/**
 * Every optional member the packages declare takes an explicit `undefined`.
 *
 * A project compiling with `exactOptionalPropertyTypes` reads `timeoutMs?: number` as "a number,
 * or the key left out", and refuses `{ timeoutMs: undefined }`. That is the shape a caller writes
 * whenever it forwards a value it may not have: `new Mountaya({ credential, timeoutMs:
 * settings.timeoutMs })`, `<MapView onReady={ready ? handle : undefined} />`. Under the flag each
 * of those is TS2375 or TS2379 at the consumer's call site, against a declaration the consumer
 * cannot edit, and the only repair open to them is a conditional spread at every site.
 *
 * Nothing in this repository compiles with the flag, and a consumer who does is the first to
 * find a member written without `| undefined`. So the rule is held here, two ways.
 *
 * ## What is read
 *
 * One program over every module under each package's `src/`, tests apart, resolved through the
 * `@mountaya/source` condition as `tests/consumer/tsconfig.json` states it, with
 * `exactOptionalPropertyTypes` on. In it, every optional property of an interface, a type literal
 * or a class, and every optional method.
 *
 * A property is judged BY TYPE: the checker is asked whether `undefined` is assignable to the type
 * the member declares. Syntax would get both directions wrong. `children?: ReactNode` writes no
 * `undefined` and takes one, because the alias holds it; `onChange?: (next: T) => void | undefined`
 * writes one and refuses it, because the `undefined` there belongs to the return type.
 *
 * A property whose declared type reads as `any` fails as well, whatever it would admit: the house
 * rules refuse `any`, and a member the program could not resolve reads as `any` too, which is the
 * case where this gate would otherwise pass by understanding nothing.
 *
 * An optional METHOD (`onSettled?(): void`) has no type position to widen, so it never takes an
 * explicit `undefined` under the flag. It fails unless {@link EXEMPT} carries it.
 *
 * `Partial<T>` and the other mapped types declare no member of their own and are outside this
 * walk. A member one of them copies (`Omit` over the map's options) is as wide as the member it
 * copies, which the walk has read. The optionality `Partial` adds takes no explicit `undefined`
 * under the flag, and no rule here asks it to.
 *
 * ## The probes
 *
 * `tests/consumer/exact/` holds one module per package, and beside them the modules
 * {@link GENERATED_PROBES} names: `client.generated.ts` covers the half of the client a generator
 * writes. Each writes the call a consumer writes (a client option, a `<MapView>` handler, a studio
 * seam, a tool input) with `undefined` passed explicitly, by specifier, the way the other consumer
 * suites reach the packages. They are compiled in the same program, so with the flag, and each
 * must report nothing.
 *
 * The walk and the probes overlap on purpose. The walk is exhaustive and reads declarations; a
 * probe is a sample and reads what a call site resolves, which includes the types a declaration
 * builds out of `Omit` and an inferred schema, where no member is written down.
 *
 * ## The list
 *
 * {@link EXEMPT} names the members that keep a shape which cannot take `undefined`, each with the
 * sentence saying why. It is held in both directions, and the count line prints it on every run.
 *
 * ## The generated modules
 *
 * A `*.gen.ts` is held like a hand-written module. `packages/client/src` is written by
 * `scripts/generate-sdks.sh` in `mountaya/platform` and the agent playbook by its
 * `generate-agent.sh`, and both widen every member they print. So a generated member that fails
 * here is repaired in its generator and regenerated, never by hand.
 *
 * ## How it runs
 *
 * Against source, so it reads no build. The program is built once for the file, and the two
 * fixture controls build one of their own over a module that exists only in memory.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PACKAGES = join(ROOT, "packages");
const CONSUMER = join(ROOT, "tests", "consumer");
const PROBES = join(CONSUMER, "exact");

/**
 * The members that keep a shape which takes no explicit `undefined`, as `"path Name.member"`
 * with the sentence saying why.
 *
 * A reason is a claim that widening the member would cost more than the flag does, never that
 * the edit is inconvenient: for a property the repair is `| undefined` and there is nothing to
 * argue. The length floor below holds an entry to a sentence, and an entry that names no live
 * member fails, so the list only shrinks.
 */
const EXEMPT = [
  {
    member:
      "packages/elements/src/agent/rules/conversationFaults.ts ConversationFaultsConfig.invalidateAiConfig",
    why:
      "An optional method. Written as a function-typed property it would check its parameter " +
      "contravariantly where a method checks it bivariantly, so a host handing in a handler " +
      "declared over a narrower id type would stop compiling. Under the flag a host leaves the " +
      "key out.",
  },
  {
    member:
      "packages/elements/src/agent/rules/conversationFaults.ts ConversationFaultsConfig.invalidateMemberships",
    why:
      "An optional method with no parameter, on an interface declared in methods. It stays one " +
      "so ConversationFaultsConfig reads one way throughout, beside invalidateAiConfig, which " +
      "cannot change for the variance reason given there. Under the flag a host leaves the key out.",
  },
  {
    member:
      "packages/elements/src/agent/rules/conversationFaults.ts ConversationFaultsConfig.onSettled",
    why:
      "An optional method with no parameter, on an interface declared in methods. It stays one " +
      "so ConversationFaultsConfig reads one way throughout, beside invalidateAiConfig, which " +
      "cannot change for the variance reason given there. Under the flag a host leaves the key out.",
  },
  {
    member:
      "packages/elements/src/agent/rules/conversationHost.ts ConversationHostConfig.routeForMessage",
    why:
      "An optional method. Written as a function-typed property it would check its parameter " +
      "contravariantly where a method checks it bivariantly, and every other member of " +
      "ConversationHostConfig is a method checked the second way. Under the flag a host leaves " +
      "the key out.",
  },
  {
    member:
      "packages/elements/src/agent/rules/conversationHost.ts ConversationHostConfig.routeForState",
    why:
      "An optional method with no parameter, documented as the twin of routeForMessage. It " +
      "stays declared as that one is, which cannot change for the variance reason given there. " +
      "Under the flag a host leaves the key out.",
  },
];

/** The shortest reason an exemption may give: a label is not a sentence. */
const REASON_FLOOR = 80;

/**
 * How long the program may take to build and answer, and why it is not the default five seconds.
 *
 * It parses and binds every module of the six packages and asks the checker about every optional
 * member, which is several seconds alone and more beside the other root gates.
 */
const PROGRAM_TIMEOUT_MS = 120_000;

/** The diagnostics the flag raises at a call site that passes `undefined` to a member without it. */
const EXACT_OPTIONAL_CODES = [2375, 2379];

/**
 * The probes that sit beside a package's own, each covering the half of that package a generator
 * writes, by the name `tests/consumer/exact/` holds them under.
 *
 * The generated half has a probe of its own because its members are written in
 * `mountaya/platform`: a regeneration that drops `| undefined` from one fails that probe by
 * name, apart from the members a hand wrote.
 */
const GENERATED_PROBES = ["client.generated"];

/** A repository-relative, slash-separated path: the shape every key in the lists takes. */
const keyOf = (file) => relative(ROOT, file).split(sep).join("/");

/** Every module under a directory, by absolute path. */
const modulesUnder = (directory, found = []) => {
  if (!existsSync(directory)) return found;
  for (const entry of readdirSync(directory).sort()) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) modulesUnder(path, found);
    else if (/\.tsx?$/.test(entry) && !entry.endsWith(".d.ts")) found.push(path);
  }
  return found;
};

/** Whether a module is a test, which declares nothing a consumer compiles. */
const isTest = (file) => /\.test\.tsx?$/.test(file);

/** Whether a module is generated: one this walk holds and a generator in `mountaya/platform` repairs. */
const isGenerated = (file) => file.endsWith(".gen.ts");

/** The packages, by directory name. */
const packageNames = () =>
  readdirSync(PACKAGES)
    .filter((name) => existsSync(join(PACKAGES, name, "src")))
    .sort();

/** Every module a package ships from, tests apart. */
const sourceModules = () =>
  packageNames().flatMap((name) =>
    modulesUnder(join(PACKAGES, name, "src")).filter((file) => !isTest(file)),
  );

/** The probes, by absolute path. */
const probeModules = () => modulesUnder(PROBES);

/**
 * The options the consumer suites compile with, plus the flag.
 *
 * Read from `tests/consumer/tsconfig.json` and not restated, so a probe is checked the way
 * `npm run typecheck:consumer` checks it in every respect but the one this gate is about.
 */
const consumerOptions = () => {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(CONSUMER, "tsconfig.json"),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );
  if (config === undefined)
    throw new Error("optional-members: tests/consumer/tsconfig.json did not parse");
  return { ...config.options, exactOptionalPropertyTypes: true, noEmit: true, rootDir: ROOT };
};

/** Whether a node is an optional property of an interface, a type literal or a class. */
const isOptionalProperty = (node) =>
  (ts.isPropertySignature(node) || ts.isPropertyDeclaration(node)) &&
  node.questionToken !== undefined;

/** Whether a node is an optional method of an interface, a type literal or a class. */
const isOptionalMethod = (node) =>
  (ts.isMethodSignature(node) || ts.isMethodDeclaration(node)) && node.questionToken !== undefined;

/** The kinds of declaration whose name joins a member's key, outermost first. */
const namesItsMembers = (node) =>
  ts.isPropertySignature(node) ||
  ts.isPropertyDeclaration(node) ||
  ts.isMethodSignature(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) ||
  ts.isClassDeclaration(node) ||
  ts.isFunctionDeclaration(node) ||
  ts.isVariableDeclaration(node) ||
  ts.isParameter(node);

/** The name a member is listed under: every named declaration it sits in, then its own. */
const nameOf = (member, source) => {
  const names = [];
  for (let node = member; node !== undefined && !ts.isSourceFile(node); node = node.parent) {
    if (namesItsMembers(node) && node.name !== undefined) names.unshift(node.name.getText(source));
  }
  return names.join(".");
};

/**
 * What the checker says of one optional member.
 *
 * `refuses` is the defect. `method` has no type to widen. `any` is a member the gate cannot
 * judge, typed `any` outright or through an import the program resolved to nothing.
 */
const verdictOf = (checker, member) => {
  if (isOptionalMethod(member)) return "method";
  if (member.type === undefined) return "any";
  // The type node, never the property's symbol: the symbol's type already carries the absence
  // an optional member reads as, which is the half the flag takes out of what a caller may write.
  const declared = checker.getTypeFromTypeNode(member.type);
  if ((declared.flags & ts.TypeFlags.Any) !== 0) return "any";
  return checker.isTypeAssignableTo(checker.getUndefinedType(), declared) ? "admits" : "refuses";
};

/** Every optional member of one module, with the checker's verdict. */
const optionalMembers = (checker, source, file) => {
  const found = [];
  const visit = (node) => {
    if (isOptionalProperty(node) || isOptionalMethod(node)) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      found.push({
        file,
        key: `${file} ${nameOf(node, source)}`,
        line: line + 1,
        verdict: verdictOf(checker, node),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

/** How a failure names a member: where it is, then the key an exemption would take. */
const located = ({ file, key, line, verdict }) =>
  `${file}:${line} ${key.slice(file.length + 1)} (${verdict})`;

/**
 * A program over modules that exist only in memory, under the options the real one takes.
 *
 * The controls' harness. `types` is emptied because the modules sit in no directory a
 * `node_modules` could be found from, and nothing a control states needs Node.
 */
const fixtureProgram = (files) => {
  const options = { ...consumerOptions(), types: [] };
  const host = ts.createCompilerHost(options);
  const virtual = new Map(Object.entries(files).map(([name, text]) => [join(ROOT, name), text]));
  const original = {
    fileExists: host.fileExists.bind(host),
    getSourceFile: host.getSourceFile.bind(host),
    readFile: host.readFile.bind(host),
  };
  host.fileExists = (path) => virtual.has(path) || original.fileExists(path);
  host.readFile = (path) => virtual.get(path) ?? original.readFile(path);
  host.getSourceFile = (path, languageVersion, ...rest) =>
    virtual.has(path)
      ? ts.createSourceFile(path, virtual.get(path), languageVersion, true)
      : original.getSourceFile(path, languageVersion, ...rest);
  return ts.createProgram({ host, options, rootNames: [...virtual.keys()] });
};

/** The diagnostics the checker raises in one module, as `TS<code> <line>: <message>`. */
const diagnosticsOf = (program, file) => {
  const source = program.getSourceFile(file);
  if (source === undefined) throw new Error(`optional-members: ${file} is not in the program`);
  return [
    ...program.getSyntacticDiagnostics(source),
    ...program.getSemanticDiagnostics(source),
  ].map((diagnostic) => ({
    code: diagnostic.code,
    text:
      `TS${diagnostic.code} line ` +
      `${source.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1}: ` +
      ts.flattenDiagnosticMessageText(diagnostic.messageText, " ").slice(0, 240),
  }));
};

/** How many times a module writes `undefined` as a property's value or a JSX attribute's. */
const explicitUndefineds = (source) => {
  let count = 0;
  const isUndefined = (node) =>
    node !== undefined && ts.isIdentifier(node) && node.text === "undefined";
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && isUndefined(node.initializer)) count += 1;
    if (
      ts.isJsxAttribute(node) &&
      node.initializer !== undefined &&
      ts.isJsxExpression(node.initializer)
    ) {
      if (isUndefined(node.initializer.expression)) count += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return count;
};

/** A package's directory name as a probe is named: `client-react` reads `clientReact`. */
const probeNameOf = (name) => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

describe("optional members", () => {
  /** The one program, and every optional member it holds, built once for the file. */
  let program;
  let members;

  beforeAll(() => {
    const sources = sourceModules();
    program = ts.createProgram({
      options: consumerOptions(),
      rootNames: [...sources, ...probeModules()],
    });
    const checker = program.getTypeChecker();
    members = sources.flatMap((path) => {
      const source = program.getSourceFile(path);
      if (source === undefined) throw new Error(`optional-members: ${path} is not in the program`);
      return optionalMembers(checker, source, keyOf(path));
    });
  }, PROGRAM_TIMEOUT_MS);

  it("reads every package from its source", () => {
    // The walk's controls. A program that resolved a sibling package into `dist/` would judge
    // last build's declarations, and one that found no member would report a clean tree in the
    // words a clean tree uses.
    const built = program
      .getSourceFiles()
      .map((source) => keyOf(source.fileName))
      .filter((file) => /^packages\/[^/]+\/dist\//.test(file));
    expect(built, "these modules were read from a build, not from source").toEqual([]);

    for (const name of packageNames()) {
      expect(
        members.filter(({ file }) => file.startsWith(`packages/${name}/src/`)).length,
        `the walk found no optional member in packages/${name}`,
      ).toBeGreaterThan(0);
    }
    expect(members.length, "the walk found almost no optional member").toBeGreaterThan(1_000);
  });

  it("holds every optional member, hand-written or generated, to a type that takes undefined", () => {
    const exempt = new Set(EXEMPT.map(({ member }) => member));
    const offenders = members
      .filter(({ key, verdict }) => verdict !== "admits" && !exempt.has(key))
      .map(located);

    // Printed on every run, green or red, so a list that grows is something a reader sees.
    console.log(`optional-members: ${members.length} checked, ${EXEMPT.length} exempt`);

    expect(
      offenders,
      "these optional members take no explicit `undefined`, so a consumer compiling with " +
        "exactOptionalPropertyTypes cannot forward a value it may not have. Write the type as " +
        "`T | undefined` (`(…) | undefined` around a function, a constructor, a conditional or an " +
        "intersection type). A member reported as `any` is one the program could not resolve, or " +
        "one typed `any` outright. A member of a `*.gen.ts` is repaired in its generator, in " +
        "mountaya/platform, and regenerated",
    ).toEqual([]);
  });

  it("reads the modules a generator writes", () => {
    // The generated half is held by the walk above and by nothing else, so the walk has to have
    // reached it: a skip that swallowed every `*.gen.ts` would pass with most members unread.
    const generated = members.filter(({ file }) => isGenerated(file));

    for (const name of ["client", "studio"]) {
      expect(
        generated.filter(({ file }) => file.startsWith(`packages/${name}/src/`)).length,
        `the walk found no optional member in a generated module of packages/${name}`,
      ).toBeGreaterThan(0);
    }
    expect(
      generated.length,
      "the walk found almost no optional member in the generated modules",
    ).toBeGreaterThan(1_000);
  });

  it("carries no exemption for a member that needs none, and a reason for each it keeps", () => {
    // The other direction. An exemption for a member that takes `undefined`, or that is gone,
    // is a licence nobody revoked, and the next member under that name inherits it.
    const refused = new Set(
      members.filter(({ verdict }) => verdict !== "admits").map(({ key }) => key),
    );

    expect(
      EXEMPT.map(({ member }) => member).filter((member) => !refused.has(member)),
      "these EXEMPT entries name no optional member that refuses `undefined`. Delete each",
    ).toEqual([]);
    expect(new Set(EXEMPT.map(({ member }) => member)).size, "EXEMPT names a member twice").toBe(
      EXEMPT.length,
    );

    for (const { member, why } of EXEMPT) {
      expect(why.length, `${member} needs a reason, not a label`).toBeGreaterThan(REASON_FLOOR);
    }
  });

  it("has a probe for every package, and each passes undefined explicitly", () => {
    const probes = probeModules().map((path) => keyOf(path));
    const expected = [...packageNames().map(probeNameOf), ...GENERATED_PROBES].map(
      (name) => `tests/consumer/exact/${name}`,
    );

    expect(
      probes.map((file) => file.replace(/\.tsx?$/, "")).sort(),
      "one probe per package, named for its directory, and the generated probes beside them",
    ).toEqual(expected.sort());

    // A probe that passes nothing compiles under any declaration at all.
    for (const path of probeModules()) {
      const source = program.getSourceFile(path);
      expect(source, `${keyOf(path)} is not in the program`).toBeDefined();
      expect(
        explicitUndefineds(source),
        `${keyOf(path)} passes no explicit undefined, so it proves nothing about the flag`,
      ).toBeGreaterThan(0);
    }
  });

  it.each(probeModules().map((path) => [keyOf(path), path]))(
    "compiles %s under exactOptionalPropertyTypes",
    (file, path) => {
      expect(
        diagnosticsOf(program, path).map(({ text }) => text),
        `${file} is what a consumer writes, compiled with exactOptionalPropertyTypes against ` +
          "source. TS2375 and TS2379 name a member written without `| undefined`",
      ).toEqual([]);
    },
  );

  it("tells a member that takes undefined from one that only writes it", () => {
    // The reader's control, on a module of its own. Each line is a shape the rule turns on, and
    // a reader that judged syntax would get four of them wrong: the alias, the indexed access
    // and `unknown`, which write no `undefined` and take one, and the function whose return
    // type writes one.
    const fixture = fixtureProgram({
      "fixture/members.ts": [
        "type Absent = string | undefined;",
        "interface Source { held?: number | undefined; required: string }",
        "export interface Subject<T> {",
        "  plain?: string;",
        "  written?: string | undefined;",
        "  byAlias?: Absent;",
        "  byIndex?: Source['held'];",
        "  byRequiredIndex?: Source['required'];",
        "  open?: unknown;",
        "  handler?: (next: string) => void;",
        "  wrapped?: ((next: string) => void) | undefined;",
        "  returnsIt?: () => string | undefined;",
        "  excluded?: never;",
        "  generic?: T;",
        "  method?(): void;",
        "  nested?: { inner?: number } | undefined;",
        "  required: string;",
        "}",
        "export class Holder {",
        "  field?: number;",
        "  widened?: number | undefined;",
        "}",
        "export type Mapped = Partial<Source>;",
        "",
      ].join("\n"),
    });
    const path = join(ROOT, "fixture", "members.ts");
    const read = optionalMembers(
      fixture.getTypeChecker(),
      fixture.getSourceFile(path),
      "fixture/members.ts",
    );

    expect(
      Object.fromEntries(read.map(({ key, verdict }) => [key.split(" ")[1], verdict])),
    ).toEqual({
      "Holder.field": "refuses",
      "Holder.widened": "admits",
      "Source.held": "admits",
      "Subject.byAlias": "admits",
      "Subject.byIndex": "admits",
      "Subject.byRequiredIndex": "refuses",
      "Subject.excluded": "refuses",
      "Subject.generic": "refuses",
      "Subject.handler": "refuses",
      "Subject.method": "method",
      "Subject.nested": "admits",
      "Subject.nested.inner": "refuses",
      "Subject.open": "admits",
      "Subject.plain": "refuses",
      "Subject.returnsIt": "refuses",
      "Subject.wrapped": "admits",
      "Subject.written": "admits",
    });

    // A member the program cannot resolve reads as `any`, and is refused rather than passed.
    const unresolved = fixtureProgram({
      "fixture/unresolved.ts":
        'import type { Missing } from "./nowhere.js";\nexport interface Subject { lost?: Missing }\n',
    });
    const lost = join(ROOT, "fixture", "unresolved.ts");
    expect(
      optionalMembers(
        unresolved.getTypeChecker(),
        unresolved.getSourceFile(lost),
        "fixture/unresolved.ts",
      ).map(({ verdict }) => verdict),
    ).toEqual(["any"]);
  });

  it("compiles the probes with the flag on", () => {
    // The probes' control. Without the flag every probe compiles against any declaration, so
    // the options are proven on a call the flag must refuse and on its repaired twin.
    const fixture = fixtureProgram({
      "fixture/refused.ts": [
        "interface Options { timeoutMs?: number }",
        "const take = (options: Options): Options => options;",
        "export const assigned: Options = { timeoutMs: undefined };",
        "export const passed = take({ timeoutMs: undefined });",
        "",
      ].join("\n"),
      "fixture/taken.ts": [
        "interface Options { timeoutMs?: number | undefined }",
        "const take = (options: Options): Options => options;",
        "export const assigned: Options = { timeoutMs: undefined };",
        "export const passed = take({ timeoutMs: undefined });",
        "",
      ].join("\n"),
    });

    expect(
      diagnosticsOf(fixture, join(ROOT, "fixture", "refused.ts")).map(({ code }) => code),
    ).toEqual(EXACT_OPTIONAL_CODES);
    expect(diagnosticsOf(fixture, join(ROOT, "fixture", "taken.ts"))).toEqual([]);
  });
});
