import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

/**
 * Every component this package renders once per row is memoized.
 *
 * The cost this exists to prevent is not a slow component (each of these is cheap), it is the
 * MULTIPLIER. The tables here are the elements a consumer points at an itinerary, and an
 * itinerary's length is its author's decision: a long-distance route is hundreds of waypoints
 * and dozens of segments. In each table the thing that moves is one row's own prop (a hover,
 * a selection, a unit switch), and the thing that re-renders without a boundary is all of them.
 *
 * It matters more here than one level up, not less. A consumer mounts these tables inside a
 * page this package knows nothing about, so there is no studio shell above them absorbing a
 * re-render, and no opportunity to fix it in their application either: the boundary has to be
 * inside the component they imported.
 *
 * It is a policy rather than a benchmark because the failure is invisible at the size the tests
 * and the development data run at. Ten rows rebuilding on a hover is nothing; the same code at
 * four hundred rows is a table that lags the pointer, and nothing in between reports it.
 *
 * The rule is stated twice, deliberately, because neither half alone is the thing meant:
 *
 * 1. **Every `*Row.tsx` publishes every component it publishes through `memo(`.** A name is a
 *    claim about the shape a component is used in, and this is the cheap half: it holds for a
 *    row added before the list that maps it exists.
 * 2. **Every component of this package's own rendered directly inside a `.map(` is memoized.**
 *    This is the half that says what is actually meant, and it catches the row that was not
 *    named one: a card, an option, a checkbox.
 *
 * Neither is derived from the other: a row can be mapped without being called a row, and a row
 * can be written before anything maps it.
 */

const SRC = import.meta.dirname;

/**
 * Components mapped over but deliberately unmemoized, with the reason.
 *
 * An entry here is a claim that the multiplier does not apply: that the list is bounded by the
 * DESIGN rather than by the user's data, so the rebuild it costs is a fixed handful. The
 * freshness test below keeps an entry from outliving what it exempted, which is the way a list
 * like this one otherwise rots: each line was true when it was written.
 */
const notMappedOverData: Record<string, string> = {
  // Not a row: one glyph per marker KIND, from the package's own fixed vocabulary, inside a
  // cell that is already memoized by the row containing it.
  Glyph: "one per waypoint marker kind, a fixed vocabulary inside an already-memoized row",
};

/**
 * A context being handed its value, with the expression handed captured.
 *
 * `Provider` as well as `Context`, because a context is not always mounted under the name it was
 * created with: the profile's plot context is exported as `ProfilePlotProvider`, and it is the
 * one a scrub would cost most if its value moved, since every mark a caller composed over the
 * curve reads it. A pattern that asks for `Context` alone does not see it.
 */
const contextValue = /<\w*(?:Context|Provider)\s+value=\{([^}]*)\}/g;

/** A context being created, in the bare and the generic spelling. */
const contextCreated = /\bcreateContext\s*[<(]/g;

/** Components declared outside this package, which it does not get to memoize. */
const isOurs = (name: string, sources: Map<string, string>): boolean =>
  [...sources.values()].some((source) =>
    new RegExp(`^(export )?const ${name}(Base)? = `, "m").test(source),
  );

/** Every non-test `.tsx` under `src/`, by path. */
const components = (): Map<string, string> => {
  const found = new Map<string, string>();

  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);

      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx")) {
        found.set(path, readFileSync(path, "utf8"));
      }
    }
  };

  walk(SRC);

  return found;
};

/**
 * The component named directly inside a `.map(` callback.
 *
 * Anchored on the callback's arrow so it reads the ELEMENT the row renders rather than any
 * capitalised name that happens to follow a `.map(` on the same line.
 */
const mappedComponentPattern =
  /\.map\((?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>\s*\(?\s*<([A-Z][A-Za-z0-9_]*)/g;

/**
 * Where the bracket opened at `open` closes, or the end of the text when it never does.
 *
 * Counts round, square and curly brackets together and skips what a string holds, which is
 * enough for the spans this file reads to their end: a `.map(` call and one attribute's `{…}`. A
 * template literal is skipped as a string, substitutions included.
 */
const closingOf = (text: string, open: number): number => {
  const closes: Readonly<Record<string, string>> = { "(": ")", "[": "]", "{": "}" };
  let depth = 0;

  for (let index = open; index < text.length; index += 1) {
    const character = text[index] ?? "";

    if (character === '"' || character === "'" || character === "`") {
      const end = text.indexOf(character, index + 1);
      index = end === -1 ? text.length : end;
    } else if (character in closes) {
      depth += 1;
    } else if (character === ")" || character === "]" || character === "}") {
      depth -= 1;

      if (depth === 0) {
        return index;
      }
    }
  }

  return text.length;
};

/**
 * One prop a JSX tag is handed as an expression: its name and the expression between its braces.
 */
interface HandedProp {
  readonly prop: string;
  readonly value: string;
}

/** One opening tag of a capitalised component, with the props it is handed as expressions. */
interface OpeningTag {
  readonly name: string;
  readonly props: readonly HandedProp[];
}

/**
 * The opening tags of capitalised components in `body`, each read to the `>` that closes the tag.
 *
 * An attribute's expression is read to its balancing brace and skipped whole, so the `>` of an
 * arrow, the `}` of an object literal and a tag nested inside an expression each stay inside the
 * prop they belong to. A pattern that stops at the first `>` ends the tag at an arrow's own, and
 * then sees neither that prop nor any prop written after it.
 */
const openingTags = (body: string): OpeningTag[] => {
  const tags: OpeningTag[] = [];

  for (const opened of body.matchAll(/<([A-Z][A-Za-z0-9_]*)(?=[\s/>])/g)) {
    const props: HandedProp[] = [];
    let index = (opened.index ?? 0) + opened[0].length;

    while (index < body.length && body[index] !== ">") {
      const character = body[index] ?? "";

      if (character === "{") {
        const end = closingOf(body, index);
        const prop = /(\w+)=$/.exec(body.slice(0, index))?.[1];

        if (prop !== undefined) {
          props.push({ prop, value: body.slice(index + 1, end).trim() });
        }

        index = end + 1;
      } else if (character === '"' || character === "'") {
        const end = body.indexOf(character, index + 1);
        index = end === -1 ? body.length : end + 1;
      } else {
        index += 1;
      }
    }

    tags.push({ name: opened[1] ?? "", props });
  }

  return tags;
};

/**
 * The props a `.map(` callback hands a memoized component that cannot compare equal from one
 * render to the next, as `where: <Name prop={value}>` lines, with how many memoized tags it read.
 *
 * The shapes it reports: an object or array literal, a function written at the call site, and a
 * member read off an object or array the callback itself builds.
 */
const uncomparableProps = (
  where: string,
  source: string,
  memoized: ReadonlySet<string>,
  excused: Readonly<Record<string, string>>,
): { readonly inspected: number; readonly offenders: readonly string[] } => {
  const offenders: string[] = [];
  let inspected = 0;

  // Each `.map(` callback, read to the parenthesis that closes the call.
  for (const opened of source.matchAll(/\.map\(\s*(?:\([^)]*\)|\w+)\s*=>/g)) {
    const start = opened.index ?? 0;
    const body = source.slice(start, closingOf(source, start + ".map".length) + 1);
    // Objects and arrays the callback BUILDS. A member read off one of these yields whatever
    // the literal put there, and if that is itself an object it is fresh every render, which
    // is the `chain={row.chain}` shape exactly.
    //
    // Narrow to literals on purpose. Flagging every member expression on a callback-local
    // name would report `segment.id`, `card.label` and `option.value`: primitives, which
    // compare by value and are the ordinary way to hand a row its data. A rule that broad
    // reports call sites nearly all of which are correct, which is a gate that gets an
    // allowlist and then gets deleted.
    //
    // The `.map` PARAMETER is deliberately not in this set. It is data from props, often out of
    // a `useMemo`, so its members are as stable as whatever produced them, and that is the
    // caller's property to keep rather than this rule's.
    const built = new Set(
      [...body.matchAll(/\bconst\s+(\w+)(?::[^=]+)?\s*=\s*[{[]/g)].map((match) => match[1] ?? ""),
    );

    for (const { name, props } of openingTags(body)) {
      if (!memoized.has(name)) {
        continue;
      }

      inspected += 1;

      for (const { prop, value } of props) {
        // `key` is React's own, never compared by `memo`, and it is a primitive at every
        // call site here.
        if (prop === "key" || excused[`${name}.${prop}`] !== undefined) {
          continue;
        }

        const literal = value.startsWith("{") || value.startsWith("[");
        const written = /=>/.test(value) || /^(?:async\s+)?function\b/.test(value);
        const derived = built.has(/^(\w+)\./.exec(value)?.[1] ?? "");

        if (literal || written || derived) {
          offenders.push(`${where}: <${name} ${prop}={${value}}>`);
        }
      }
    }
  }

  return { inspected, offenders };
};

/**
 * The names a module hands a context as its value that it binds to a `useMemo`.
 *
 * A value bound to another hook is that hook's to hold, and a literal is reported by the case
 * that reads every context's value.
 */
const memoizedContextValues = (source: string): string[] =>
  [...source.matchAll(contextValue)]
    .map(([, value]) => (value ?? "").trim())
    .filter((value) =>
      new RegExp(`\\b${value}\\s*=\\s*useMemo\\s*(?:<[^(]*>)?\\s*\\(`).test(source),
    );

/** A type the checker reads as a primitive in every arm: one value whatever the render. */
const isPrimitive = (type: ts.Type): boolean =>
  (type.isUnion() ? type.types : [type]).every(
    (arm) =>
      (arm.flags &
        (ts.TypeFlags.StringLike |
          ts.TypeFlags.NumberLike |
          ts.TypeFlags.BooleanLike |
          ts.TypeFlags.BigIntLike |
          ts.TypeFlags.ESSymbolLike |
          ts.TypeFlags.Null |
          ts.TypeFlags.Undefined |
          ts.TypeFlags.Void |
          ts.TypeFlags.Never)) !==
      0,
  );

/**
 * The dependencies of the memo behind each context value of `modules` that may move at a render
 * where nothing they state changed, as `where: value depends on name, …` lines.
 *
 * The modules are compiled together under the package's options, so a dependency is judged by
 * the type the checker gives it and by the declaration it resolves to.
 */
const unstableMemoDependencies = (
  modules: ReadonlyMap<string, string>,
  identityByDesign: Readonly<Record<string, string>>,
): { offenders: string[]; read: number } => {
  const options: ts.CompilerOptions = {
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    noEmit: true,
    skipLibCheck: true,
    strict: true,
    target: ts.ScriptTarget.ES2022,
  };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.readFile = (path) => modules.get(path) ?? readFile(path);
  host.fileExists = (path) => modules.has(path) || ts.sys.fileExists(path);
  host.getSourceFile = (path, version, onError, shouldCreate) => {
    const text = modules.get(path);

    return text === undefined
      ? getSourceFile(path, version, onError, shouldCreate)
      : ts.createSourceFile(path, text, version, true, ts.ScriptKind.TSX);
  };
  const program = ts.createProgram([...modules.keys()], options, host);
  const checker = program.getTypeChecker();
  const offenders: string[] = [];
  let read = 0;

  /** Whether `expression` names a value that holds still from one render to the next. */
  const holds = (expression: ts.Expression, where: string, seen: Set<ts.Node>): boolean => {
    if (isPrimitive(checker.getTypeAtLocation(expression))) {
      return true;
    }

    if (ts.isParenthesizedExpression(expression) || ts.isNonNullExpression(expression)) {
      return holds(expression.expression, where, seen);
    }

    if (ts.isPropertyAccessExpression(expression)) {
      return holds(expression.expression, where, seen);
    }

    if (ts.isConditionalExpression(expression)) {
      return holds(expression.whenTrue, where, seen) && holds(expression.whenFalse, where, seen);
    }

    if (
      ts.isBinaryExpression(expression) &&
      (expression.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
        expression.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    ) {
      return holds(expression.left, where, seen) && holds(expression.right, where, seen);
    }

    if (ts.isCallExpression(expression)) {
      if (!ts.isIdentifier(expression.expression)) {
        return false;
      }

      // A memo answers a new value whenever a dependency moves, so it holds as its list does.
      if (/^use(?:Memo|Callback)$/.test(expression.expression.text)) {
        const dependencies = expression.arguments[1];

        return (
          dependencies !== undefined &&
          ts.isArrayLiteralExpression(dependencies) &&
          dependencies.elements.every((dependency) => holds(dependency, where, seen))
        );
      }

      // Any other hook is trusted to answer a held value: holding is what it is called for.
      return /^use(?:[A-Z]\w*)?$/.test(expression.expression.text);
    }

    if (!ts.isIdentifier(expression) || `${where} ${expression.text}` in identityByDesign) {
      return ts.isIdentifier(expression);
    }

    const declaration = checker.getSymbolAtLocation(expression)?.valueDeclaration;

    if (
      declaration === undefined ||
      seen.has(declaration) ||
      !ts.isVariableDeclaration(declaration) ||
      declaration.initializer === undefined ||
      !ts.isIdentifier(declaration.name)
    ) {
      return false;
    }

    seen.add(declaration);

    return holds(declaration.initializer, where, seen);
  };

  for (const path of modules.keys()) {
    const file = program.getSourceFile(path);
    const names = new Set(memoizedContextValues(modules.get(path) ?? ""));
    const where = path
      .slice(SRC.length + 1)
      .split(sep)
      .join("/");

    const visit = (node: ts.Node): void => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        names.has(node.name.text) &&
        node.initializer !== undefined &&
        ts.isCallExpression(node.initializer)
      ) {
        const dependencies = node.initializer.arguments[1];
        read += 1;

        if (dependencies === undefined || !ts.isArrayLiteralExpression(dependencies)) {
          offenders.push(`${where}: ${node.name.text} states no dependency list`);
        } else {
          for (const dependency of dependencies.elements) {
            if (!holds(dependency, where, new Set())) {
              offenders.push(
                `${where}: ${node.name.text} depends on ${dependency.getText()}, an object that is not held`,
              );
            }
          }
        }
      }

      ts.forEachChild(node, visit);
    };

    if (file !== undefined) {
      visit(file);
    }
  }

  return { offenders, read };
};

describe("memo policy", () => {
  it("exports every row a *Row.tsx publishes through memo", () => {
    // The row files, found on disk rather than listed, so a row added tomorrow is governed the
    // day its file exists, which is the property that makes this a policy rather than a
    // snapshot of the rows that happened to be here when it was written.
    //
    // Every exported component of the file, not the one named after it. A row file may publish
    // two (a persisted row and a draft one), which is the ordinary shape for a row that has two
    // postures, and a rule keyed on the filename would check neither.
    // A PascalCase `export const` is the proxy for "a component": this package spells its
    // constants in screaming case and its types with `type`, so nothing else lands here.
    const unmemoized: string[] = [];

    for (const [path, source] of components()) {
      if (!path.endsWith("Row.tsx")) {
        continue;
      }

      for (const match of source.matchAll(/^export const ([A-Z][A-Za-z0-9_]*) = (\w*)/gm)) {
        if (match[2] !== "memo") {
          unmemoized.push(`${match[1]} in ${path.slice(SRC.length + 1)}`);
        }
      }
    }

    expect(unmemoized).toEqual([]);
  });

  it("memoizes every component of ours that a list maps over", () => {
    const sources = components();
    const mapped = new Map<string, string>();

    for (const [path, source] of sources) {
      for (const match of source.matchAll(mappedComponentPattern)) {
        const name = match[1];
        if (name !== undefined && !mapped.has(name)) {
          mapped.set(name, path.slice(SRC.length + 1));
        }
      }
    }

    const unmemoized = [...mapped]
      .filter(([name]) => isOurs(name, sources))
      .filter(([name]) => notMappedOverData[name] === undefined)
      .filter(
        ([name]) =>
          ![...sources.values()].some((source) =>
            new RegExp(`const ${name} = memo\\(`).test(source),
          ),
      )
      .map(([name, path]) => `${name} (mapped in ${path})`);

    expect(unmemoized).toEqual([]);
  });

  /**
   * Props a memoized row is handed that cannot compare equal, with the reason each stays.
   *
   * Empty here, unlike `@mountaya/studio-react`'s copy: nothing this package maps over takes a
   * render slot from the host, so there is no node whose identity belongs to somebody else.
   */
  const unstableByNecessity: Readonly<Record<string, string>> = {};

  it("hands a memoized row nothing it cannot compare", () => {
    // The half `memo(` alone does not buy. The two rules above assert that a mapped component IS
    // memoized; neither looks at what it is HANDED, and a shallow compare over one object literal
    // is a memo that never holds.
    //
    // Each shape reads as ordinary code: a row's `chain` built as a fresh object inside the `.map`
    // and passed as `chain={row.chain}`, or a fresh arrow handed to every row. Every row then
    // re-renders on every render of its list (on a slider drag, on a hover, on a panel opening),
    // and a check that `memo(` is applied stays green throughout, because it does not ask whether
    // the memo can work.
    //
    // A MEMBER EXPRESSION on something declared inside the callback is the clause that catches
    // `chain={row.chain}`, and it is why this is worth a static rule: the literal is one level
    // away from the call site, so nothing at the call site looks wrong.
    const sources = components();
    const memoized = new Set(
      // Spread BEFORE mapping. `RegExp.prototype.matchAll` returns an iterator, and iterator
      // helpers are ES2025: one of these two packages targets a lib that has them and the other
      // does not, which is a difference worth not depending on in a rule that lives in both.
      [...sources.values()].flatMap((source) =>
        [...source.matchAll(/const (\w+) = memo\(/g)].map((match) => match[1] ?? ""),
      ),
    );
    const offenders: string[] = [];
    let inspected = 0;

    for (const [path, source] of sources) {
      const read = uncomparableProps(
        path.slice(SRC.length + 1),
        source,
        memoized,
        unstableByNecessity,
      );

      inspected += read.inspected;
      offenders.push(...read.offenders);
    }

    // The control. Every assertion here is an empty-list one, so a pattern that stopped matching
    // would report a clean package over nothing at all.
    expect(inspected).toBeGreaterThan(3);
    expect(
      offenders,
      "Hoist it out of the `.map` — a memoized row handed a fresh object, array or function " +
        "compares unequal every render, and the memo does nothing. Or record it in " +
        "unstableByNecessity with the reason.",
    ).toEqual([]);
  });

  it("reads a tag to its own close, so an arrow hides neither itself nor the props after it", () => {
    // The rule over planted rows, because every assertion above is an empty list: a reader that
    // lost a shape would report a clean package for as long as nobody wrote that shape again.
    const memoized = new Set(["Row"]);
    const planted = (attributes: string): string =>
      `const List = () => items.map((item) => (\n  <Row ${attributes} />\n));`;
    const reported = (attributes: string): readonly string[] =>
      uncomparableProps("planted.tsx", planted(attributes), memoized, {}).offenders;

    // An arrow, and the props written after it: the `>` of `=>` is not the end of the tag.
    expect(reported("id={item.id} onSelect={() => pick(item.id)} style={{ gap: 4 }}")).toEqual([
      "planted.tsx: <Row onSelect={() => pick(item.id)}>",
      "planted.tsx: <Row style={{ gap: 4 }}>",
    ]);
    // An arrow with a block body, whose own braces close before the prop does.
    expect(reported("onSelect={() => { pick(item.id); }} label={item.label}")).toEqual([
      "planted.tsx: <Row onSelect={() => { pick(item.id); }}>",
    ]);
    // A function written out, an array, and a node built in a slot.
    expect(reported("onSelect={function () {}} values={[item.a]}")).toHaveLength(2);
    expect(reported("badge={<Badge tone={{ a: 1 }} />}")).toEqual([]);
    // What compares equal is left alone: a primitive, a stable name, a string.
    expect(reported('id={item.id} onSelect={pick} label="A > B" checked={a > b}')).toEqual([]);

    // A member of an object the callback built is fresh with it.
    expect(
      uncomparableProps(
        "planted.tsx",
        "items.map((item) => {\n  const row = { chain: [item] };\n  return <Row chain={row.chain} />;\n});",
        memoized,
        {},
      ).offenders,
    ).toEqual(["planted.tsx: <Row chain={row.chain}>"]);

    // And the walk stops where the callback does: a row handed an arrow after the list is not a
    // row the list maps.
    expect(
      uncomparableProps(
        "planted.tsx",
        "items.map((item) => <Row id={item.id} />);\nconst after = <Row onSelect={() => 1} />;",
        memoized,
        {},
      ),
    ).toEqual({ inspected: 1, offenders: [] });
  });

  it("keeps every unstable-by-necessity entry pointing at a prop still passed", () => {
    // The freshness half, as the exemption lists above have. An entry whose prop is gone is a
    // claim nobody is checking.
    const sources = components();

    for (const entry of Object.keys(unstableByNecessity)) {
      const [name, prop] = entry.split(".");

      expect(
        [...sources.values()].some((source) =>
          new RegExp(`<${name}[^>]*\\s${prop}=`, "s").test(source),
        ),
        `${entry} is exempted but nothing passes it any more`,
      ).toBe(true);
    }
  });

  it("gives every context a value whose identity holds still", () => {
    // The rule `@mountaya/studio-react` keeps, on the package where a context reaches FURTHER.
    // One of the contexts here is `MountayaElementsProvider`'s, which sits above every element a
    // consumer mounts, so a fresh value per render is not one component re-rendering: it is
    // every table, every profile and every control below it, on a parent render this package
    // cannot see and the consumer has no reason to suspect.
    //
    // It is also the rule that gets undone by an ordinary edit. `value={{ language, strings }}`
    // is what an added field looks like when someone reaches for the quickest spelling, and it
    // compiles, renders and tests identically to the memoized version at the sizes a suite runs
    // at.
    //
    // A literal in the `value` is the defect outright: a new identity per render, no exemption
    // available. Otherwise the value is a name, and the question is where the name comes from: a
    // `useMemo`/`useRef`/`use*` binding in the same module is stable by construction, and
    // anything else has to be recorded with its reason.
    //
    // The optional generic argument list in the pattern is load-bearing: the provider here is
    // written `useMemo<MountayaContextValue>(…)`, so a pattern demanding `useMemo(` matches none
    // of them and reports the whole package as unstable.
    const passesAStableValueThrough: Readonly<Record<string, string>> = {
      "panels/providers/panelTitle.tsx":
        "The value is the control's label, a string: a primitive, equal at every render that " +
        "keeps the label, with no identity to hold.",
      "theme/providers/tokenScope.tsx":
        "The value is the literal `true`, a primitive: one value at every render, with no " +
        "identity to hold.",
    };

    const sources = components();
    const offenders: string[] = [];

    for (const [path, source] of sources) {
      const where = path
        .slice(SRC.length + 1)
        .split(sep)
        .join("/");

      for (const [, expression] of source.matchAll(contextValue)) {
        const value = (expression ?? "").trim();

        if (value.startsWith("{") || value.startsWith("[")) {
          offenders.push(`${where}: value={${value}} is a fresh literal every render`);
          continue;
        }

        const stable =
          new RegExp(
            `\\b${value}\\s*=\\s*(?:useMemo|useRef|use[A-Z]\\w*)\\s*(?:<[^(]*>)?\\s*\\(`,
          ).test(source) || where in passesAStableValueThrough;

        if (!stable) {
          offenders.push(`${where}: value={${value}} is neither memoized nor a module on record`);
        }
      }
    }

    // The walk's control. The assertion is an empty-list one, so a pattern that stopped matching
    // would report a clean package over nothing at all. The floor is the contexts this package
    // creates: each is handed its value somewhere this rule reads, so a context mounted under a
    // name the pattern does not know fails here, and the day the last one goes this fails too
    // and somebody decides whether the rule still has a subject.
    const found = [...sources.values()].flatMap((source) => [...source.matchAll(contextValue)]);
    const created = [...sources.values()].flatMap((source) => [...source.matchAll(contextCreated)]);

    expect(created.length).toBeGreaterThan(0);
    expect(found.length).toBeGreaterThanOrEqual(created.length);
    expect(
      offenders,
      "Wrap it in useMemo, or record the module in passesAStableValueThrough with its reason.",
    ).toEqual([]);

    // At least one module has to be recognised through the GENERIC spelling, or the arm that
    // accepts it is untested and the next reader takes it for noise and deletes it.
    expect([...sources.values()].some((source) => /=\s*useMemo<[^(]*>\s*\(/.test(source))).toBe(
      true,
    );

    // And at least one context has to be found under an alias, for the same reason: the arm
    // that reads `Provider` is the one that holds the profile's plot.
    expect(found.some(([mount]) => /^<\w*Provider\s/.test(mount))).toBe(true);
  });

  it("builds every memoized context value over dependencies that hold still", () => {
    // The other half of the rule above. A value bound to a `useMemo` is new whenever one of
    // its dependencies is, so a dependency a host writes inline (`tokens={{ … }}`) rebuilds it
    // at each render of that host, and every element below renders with it. A dependency holds
    // still when the checker types it as a primitive, when it is the answer of a hook (the hook
    // holds its identity, as `useHeldByContent` and `useStableBundle` do), when it is a member,
    // a conditional or a coalescing of such names, or when it is recorded below with its reason.
    // The program the providers are type-checked in is the case's cost, and on a loaded machine
    // it outlasts the time one case has, so the case states its own.
    const identityByDesign: Readonly<Record<string, string>> = {
      "elements/components/ItineraryProfile.tsx domain":
        "A parameter of the hook that builds the plot, memoized by its caller over the series.",
      "elements/components/ItineraryProfile.tsx onScrub":
        "A parameter of the hook that builds the plot, a `useCallback` of its caller.",
      "elements/components/ItineraryProfile.tsx series":
        "A parameter of the hook that builds the plot, the answer of `useElevationSeries`.",
      "elements/components/ItineraryProfile.tsx window":
        "A parameter of the hook that builds the plot, the profile's range state.",
      "headless/providers/MountayaElementsProvider.tsx activeControlIcons":
        "The control set `scopeOf` answers: the one this provider holds by content, or the enclosing provider's.",
      "headless/providers/MountayaElementsProvider.tsx activeMarkerIcons":
        "The marker set `scopeOf` answers: the one this provider holds by content, or the enclosing provider's.",
      "headless/providers/MountayaElementsProvider.tsx activeStrings":
        "The words `scopeOf` answers: the enclosing provider's, or the bundle `useSettledBundle` holds.",
      "headless/providers/MountayaElementsProvider.tsx activeUiIcons":
        "The studio's set `scopeOf` answers: one of the sets this provider holds by content, or the enclosing provider's.",
      "headless/providers/MountayaElementsProvider.tsx client":
        "An instance: a new client is a new value, and a host holds the one it built.",
      "headless/providers/MountayaElementsProvider.tsx clock":
        "An instance: a clock keeps the time it was advanced to, so a host holds the one it " +
        "built, and it is handed to a context of its own, which few elements read.",
      "headless/providers/MountayaElementsProvider.tsx map":
        "An instance: a new map is a new value, and a host holds the one `onReady` handed it.",
    };

    const sources = components();
    const memoized = new Map(
      [...sources].filter(([, source]) => memoizedContextValues(source).length > 0),
    );

    const { offenders, read } = unstableMemoDependencies(memoized, identityByDesign);

    // The walk's control: the provider's value is one of the memos read, so a walk that stopped
    // finding them fails here rather than passing over nothing.
    expect(read).toBeGreaterThan(0);
    expect(
      offenders,
      "Hold the dependency through a hook (useHeldByContent for an object a host writes " +
        "inline), or record it in identityByDesign with its reason.",
    ).toEqual([]);

    for (const entry of Object.keys(identityByDesign)) {
      const [where, name] = entry.split(" ");

      expect(
        [...memoized.keys()].some(
          (path) =>
            path.endsWith(where ?? "") &&
            new RegExp(`\\[[^\\]]*\\b${name}\\b[^\\]]*\\]`).test(memoized.get(path) ?? ""),
        ),
        `${entry} is recorded but no memo of that module depends on it any more`,
      ).toBe(true);
    }
  }, 120_000);

  it("reads an object a provider takes as a prop as a dependency that moves", () => {
    // The rule's own control, over a planted module: an object prop in the dependency list is
    // reported, and the same prop held through a hook is not. Each reading type-checks its
    // planted module, which on a loaded machine outlasts the time one case has.
    const planted = (body: string): string =>
      [
        'import { createContext, useMemo } from "react";',
        "const useHeld = <T,>(value: T): T => value;",
        "const PlantedContext = createContext<{ readonly theme: { readonly accent: string } | null }>({",
        "  theme: null,",
        "});",
        "export const PlantedProvider = ({ theme }: { readonly theme: { readonly accent: string } }) => {",
        body,
        "  return <PlantedContext value={value}>{null}</PlantedContext>;",
        "};",
      ].join("\n");

    expect(
      unstableMemoDependencies(
        new Map([
          [
            join(SRC, "planted.tsx"),
            planted("  const value = useMemo(() => ({ theme }), [theme]);"),
          ],
        ]),
        {},
      ).offenders,
    ).toEqual(["planted.tsx: value depends on theme, an object that is not held"]);
    expect(
      unstableMemoDependencies(
        new Map([
          [
            join(SRC, "planted.tsx"),
            planted(
              "  const held = useHeld(theme);\n  const value = useMemo(() => ({ theme: held }), [held]);",
            ),
          ],
        ]),
        {},
      ).offenders,
    ).toEqual([]);
    // A memo between the two is as still as its own dependencies: one over the prop moves with
    // it, and one over a held value does not.
    expect(
      unstableMemoDependencies(
        new Map([
          [
            join(SRC, "planted.tsx"),
            planted(
              "  const inner = useMemo(() => ({ theme }), [theme]);\n" +
                "  const value = useMemo(() => ({ theme: inner }), [inner]);",
            ),
          ],
        ]),
        {},
      ).offenders,
    ).toEqual(["planted.tsx: value depends on inner, an object that is not held"]);
    expect(
      unstableMemoDependencies(
        new Map([
          [
            join(SRC, "planted.tsx"),
            planted(
              "  const held = useHeld(theme);\n" +
                "  const inner = useMemo(() => ({ theme: held }), [held]);\n" +
                "  const value = useMemo(() => ({ theme: inner }), [inner]);",
            ),
          ],
        ]),
        {},
      ).offenders,
    ).toEqual([]);
  }, 120_000);

  it("keeps every exemption pointing at something still mapped", () => {
    // An exemption whose component is gone is a claim nobody is checking any more, and it is
    // the shape a list of exceptions rots into: each one was true when written.
    const sources = components();
    const mapped = new Set<string>();

    for (const source of sources.values()) {
      for (const match of source.matchAll(mappedComponentPattern)) {
        if (match[1] !== undefined) {
          mapped.add(match[1]);
        }
      }
    }

    for (const name of Object.keys(notMappedOverData)) {
      expect(mapped, `${name} is exempted but nothing maps over it any more`).toContain(name);
    }
  });
});
