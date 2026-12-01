import { readdirSync } from "node:fs";
import { join, sep } from "node:path";

import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { moduleAt, readModule } from "../test/moduleReader.js";

/**
 * Every component this package renders once per row is memoized.
 *
 * The cost this exists to prevent is not a slow component (each of these is cheap); it is the
 * MULTIPLIER. A studio holds lists whose length is the user's data rather than the design's: a
 * segment chain of dozens, a search that answers as fast as somebody types, a video plan of one
 * shot per waypoint, a collection picker over an organization's whole tree. In every one of
 * them the thing that moves is one row's own prop, and the thing that re-renders without a
 * boundary is all of them.
 *
 * It is a policy rather than a benchmark because the failure is invisible at the size the tests
 * and the development data run at. Ten rows rebuilding on a keystroke is nothing; the same code
 * at four hundred rows is a list that stutters while typing, and nothing in between reports it.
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
 * DESIGN rather than by the user's data, so the rebuild it costs is a fixed handful. Every other
 * list this package maps is over something a user can grow, which is why the record is short.
 * The exemption-freshness test below keeps an entry from outliving what it exempted.
 */
const notMappedOverData: Record<string, string> = {
  PluginBoundary:
    "mapped over one slot's plugin contributions, which the HOST installs: a fixed handful " +
    "decided where the studio is mounted, not a list a user grows. And a memo could never hold " +
    "anyway: its `children` is inline JSX, a fresh element on every render, which defeats a " +
    "shallow compare by construction.",
};

/** Mantine's own components, which this package does not get to memoize. */
const isOurs = (name: string, sources: Map<string, string>): boolean =>
  [...sources.values()].some((source) =>
    new RegExp(`^(export )?const ${name}(Base)? = `, "m").test(source),
  );

/**
 * Every non-test `.tsx` under `src/`, by path, as its code with every comment taken out.
 *
 * Without the comments, because each rule below is a pattern, and a docblock that writes
 * `<Row onSelect={() => pick(row)} />` to say what a row must not be handed is prose.
 */
const components = (): Map<string, string> => {
  const found = new Map<string, string>();

  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);

      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx")) {
        found.set(path, moduleAt(path).code);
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

/** unwrapped reads an expression past the parentheses and the type assertions around it. */
const unwrapped = (expression: ts.Expression): ts.Expression => {
  let read = expression;
  while (
    ts.isParenthesizedExpression(read) ||
    ts.isAsExpression(read) ||
    ts.isSatisfiesExpression(read) ||
    ts.isNonNullExpression(read)
  ) {
    read = read.expression;
  }

  return read;
};

/** The identifier a chain of member reads starts from, or `undefined` for any other shape. */
const memberRoot = (expression: ts.Expression): string | undefined => {
  let read = expression;
  let members = 0;
  while (ts.isPropertyAccessExpression(read) || ts.isElementAccessExpression(read)) {
    read = read.expression;
    members += 1;
  }

  return members > 0 && ts.isIdentifier(read) ? read.text : undefined;
};

/** What the call-site rule found in one module. */
interface UncomparableProps {
  /** How many elements of a memoized component, inside a `.map(` callback, were read. */
  readonly inspected: number;
  /** Each prop handed a value a shallow compare never finds equal, as `<Name prop={value}>`. */
  readonly offenders: readonly string[];
}

/**
 * uncomparableProps reads every element of a memoized component rendered inside a `.map(`
 * callback of `source`, and answers the props handed a value that is another on every render.
 *
 * Read off the tree. An attribute's value is an expression, and a pattern over the text ends an
 * element at the first `>`, which for a prop handed an arrow is the one in `=>`.
 *
 * Three shapes are reported: an object or an array literal, a function written in place, and a
 * member read off an object or an array the callback itself builds, which is whatever the
 * literal put there. A member read off the callback's own parameter is none: it is data from
 * props, as stable as whatever produced it.
 *
 * @param source - The module's parsed tree.
 * @param memoized - The names bound to `memo(` anywhere in the package.
 * @param exempt - Whether `<Name prop>` is on record as unstable by necessity.
 */
const uncomparableProps = (
  source: ts.SourceFile,
  memoized: ReadonlySet<string>,
  exempt: (name: string, prop: string) => boolean,
): UncomparableProps => {
  const offenders: string[] = [];
  let inspected = 0;

  const readCallback = (callback: ts.Node): void => {
    // Objects and arrays the callback BUILDS, by the name each is bound to.
    const built = new Set<string>();
    const collect = (node: ts.Node): void => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer !== undefined
      ) {
        const initializer = unwrapped(node.initializer);
        if (ts.isObjectLiteralExpression(initializer) || ts.isArrayLiteralExpression(initializer)) {
          built.add(node.name.text);
        }
      }

      ts.forEachChild(node, collect);
    };
    collect(callback);

    const readElements = (node: ts.Node): void => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const name = node.tagName.getText(source);
        if (memoized.has(name)) {
          inspected += 1;

          for (const attribute of node.attributes.properties) {
            if (
              !ts.isJsxAttribute(attribute) ||
              attribute.initializer === undefined ||
              !ts.isJsxExpression(attribute.initializer) ||
              attribute.initializer.expression === undefined
            ) {
              continue;
            }

            // `key` is React's own, never compared by `memo`, and it is a primitive at every
            // call site here.
            const prop = attribute.name.getText(source);
            if (prop === "key" || exempt(name, prop)) {
              continue;
            }

            const value = unwrapped(attribute.initializer.expression);
            const literal =
              ts.isObjectLiteralExpression(value) || ts.isArrayLiteralExpression(value);
            const written = ts.isArrowFunction(value) || ts.isFunctionExpression(value);
            const derived = built.has(memberRoot(value) ?? "");

            if (literal || written || derived) {
              offenders.push(`<${name} ${prop}={${value.getText(source)}}>`);
            }
          }
        }
      }

      ts.forEachChild(node, readElements);
    };
    readElements(callback);
  };

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "map"
    ) {
      for (const argument of node.arguments) {
        if (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) {
          readCallback(argument);
        }
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(source);

  return { inspected, offenders };
};

/**
 * The other multiplier, and the one the row rules cannot see.
 *
 * A memoized row stops re-rendering when its own props hold still. A context value that changes
 * identity every render defeats every one of them at once, because `use()` is not a prop: React
 * re-renders every consumer of the context whatever `memo` is wrapped around it. So a fresh
 * object in a provider's `value` is the one edit in this package that can undo the row rules in
 * one line, and it is invisible: `value={{ a, b }}` reads exactly like the version that works.
 *
 * A memo is not enough on its own. One keyed on a prop its caller writes inline is a new value at
 * every render of the caller, so the rules read each context value's memo keys as well, and a
 * provider whose value IS one of its props is recorded here, with the reason the identity is
 * its caller's.
 */
const passesThePropStraightThrough: Readonly<Record<string, string>> = {
  "agent/providers/PromptPanelConversation.tsx":
    "the value IS the `value` prop, which the panel that mounts the provider builds with " +
    "`useMemo`, so the identity is the mounting surface's to hold",
  "headless/providers/billingGate.tsx":
    "the value IS the `seam` prop, a function the host declares, for the same reason the " +
    "co-pilot's is",
  "headless/providers/copilot.tsx":
    "the value IS the `seam` prop, so its identity is the host's and wrapping it would make a " +
    "stable prop no more stable",
  "headless/providers/navigationBlocker.tsx":
    "the value IS the `blocker` prop, a function the host declares, for the same reason",
  "headless/providers/notify.tsx": "the value IS the `notify` prop, for the same reason",
  "headless/providers/organizations.tsx":
    "the value IS the `organizations` prop, for the same reason",
  "headless/providers/plugins.tsx":
    "the value IS the `plugins` prop; `MountayaStudioHost` builds the binding with `useMemo`, " +
    "for the same reason it builds the host registry one level up",
  "host/providers/hostRegistry.tsx":
    "the value IS the `registry` prop; `MountayaStudioHost` builds it with `useMemo` and hands " +
    "it down, so the identity is already owned one level up",
  "host/providers/hostSurface.tsx":
    "the value IS the `surface` prop, a string literal compared by its value, so a host restating " +
    "the same product hands React the same value",
  "internal/providers/studioEditorRoot.tsx":
    "the value IS the `rootRef` prop, a ref object the studio that mounts the provider holds " +
    "for its life",
};

/**
 * The props a context value's memo is keyed on whose identity is the caller's, each with the
 * reason, keyed `"path name"`.
 *
 * A memo keyed on a prop holds still only while the caller hands the same value. A function a
 * surface calls during render cannot be held through a ref, since the held one would answer for
 * a render it was not written for, so its identity is the host's to keep, as its published
 * docblock states.
 */
const identityIsTheCallers: Readonly<Record<string, string>> = {
  "headless/providers/studio.tsx activities":
    "a query's data handed straight through, which the query client holds, as its docblock asks",
  "headless/providers/studio.tsx activityIconUrl":
    "a function a surface calls during render; its identity is the host's, as its docblock states",
  "headless/providers/studio.tsx languageMark":
    "a function a surface calls during render; its identity is the host's, as its docblock states",
  "headless/providers/studio.tsx layerThumbnail":
    "a function a surface calls during render; its identity is the host's, as its docblock states",
  "headless/providers/studio.tsx bus":
    "the bus a host builds once and hands down; `MountayaStudioHost` builds it for its mount",
  "headless/providers/studio.tsx context":
    "the tool context a host builds and hands down; `MountayaStudioHost` holds it while what a " +
    "surface renders from it stands",
  "headless/providers/studio.tsx resolvePeerName":
    "a function a surface calls during render; its identity is the host's, as its docblock states",
  "headless/providers/studio.tsx store":
    "the store a host creates once with `createUiStore()` and hands down",
  "itinerary/providers/ItineraryViewProvider.tsx source":
    "the draft a preview renders, read off the store by the surface that mounts it; the view is " +
    "memoized over its identity, as the part's docblock states",
};

/** Every flag of a primitive type: a value of one is compared by its value, never its identity. */
const PRIMITIVE_FLAGS =
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.EnumLike |
  ts.TypeFlags.ESSymbolLike |
  ts.TypeFlags.Null |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Void;

/** isPrimitive reports whether every member of `type` is a primitive. */
const isPrimitive = (type: ts.Type): boolean =>
  type.isUnion() ? type.types.every(isPrimitive) : (type.flags & PRIMITIVE_FLAGS) !== 0;

/**
 * The hooks whose answer holds still by their own contract, each with the reason. A hook outside
 * the list may answer a new value at every render (a seam a host hands as given, read through a
 * hook), so a memo key it answers is judged like any other.
 */
const holdingHooks: Readonly<Record<string, string>> = {
  useCallback: "answers one function for as long as its keys hold",
  useCapabilitySet: "answers one set for as long as the grants it reads are the same",
  useMemo: "answers one value for as long as its keys hold",
  useRef: "answers one object for the mount",
  useSafeMantineTheme: "answers the enclosing provider's theme, a context value it holds",
  useSettledBundle: "answers one bundle for as long as the words it resolves are the same",
  useStableBundle: "answers one bundle for as long as the overrides it reads are the same",
  useStableMembers: "answers one object for as long as its members are the same",
  useState: "answers one value until it is set, and one setter for the mount",
  useStudioHostSurfaces:
    "answers members that each hold: the map client is state and the registrations a memo",
  useStudioToolBus: "answers one bus for as long as the set of verbs it holds is the same",
  useUiStore: "answers a slice of the store's state, which a write alone replaces",
};

/** hookCalled answers the hook `expression` calls, `useX(…)` or `React.useX(…)`, if it calls one. */
const hookCalled = (expression: ts.Expression | undefined): string | undefined => {
  const read = expression === undefined ? undefined : unwrapped(expression);
  if (read === undefined || !ts.isCallExpression(read)) {
    return undefined;
  }

  const callee = ts.isPropertyAccessExpression(read.expression)
    ? read.expression.name
    : read.expression;

  return ts.isIdentifier(callee) && /^use[A-Z]/.test(callee.text) ? callee.text : undefined;
};

/** isHookCall reports whether `expression` calls a hook of {@link holdingHooks}. */
const isHookCall = (expression: ts.Expression | undefined): boolean => {
  const hook = hookCalled(expression);

  return hook !== undefined && Object.hasOwn(holdingHooks, hook);
};

/** The identifier a dependency is read through: itself, or the root of a chain of member reads. */
const dependencyRoot = (expression: ts.Expression): ts.Identifier | undefined => {
  let read = unwrapped(expression);
  while (ts.isPropertyAccessExpression(read) || ts.isElementAccessExpression(read)) {
    read = unwrapped(read.expression);
  }

  return ts.isIdentifier(read) ? read : undefined;
};

/** What the context-memo rule found across the package. */
interface MemoKeys {
  /** Each `"path name"` of {@link identityIsTheCallers} a memo was keyed on. */
  readonly excused: ReadonlySet<string>;
  /** Each key of a context value's memo whose identity nothing holds, as `path: value <- key`. */
  readonly offenders: readonly string[];
  /** How many context values were resolved to a memo and read. */
  readonly read: number;
}

/**
 * readMemoKeys reads every context value of the package that is a `useMemo`, and answers the
 * keys of its dependency list whose identity nothing holds still.
 *
 * Read through the type checker, because whether a key holds still turns on where it was
 * declared and what it is: a binding a hook of {@link holdingHooks} answers holds still by that
 * hook's contract, a binding any other hook answers is reported, a binding of the module's scope
 * is one value for the module's life, and a value of a primitive type is compared by its value.
 * A prop of any other type is the caller's, and is recorded in {@link identityIsTheCallers}. A
 * binding derived from other bindings is judged by what it was derived from.
 */
const readMemoKeys = (): MemoKeys => {
  const providers = [...components()]
    .filter(([, code]) => /<\w*Context\s+value=\{\w+\}/.test(code))
    .map(([path]) => path);
  const { config } = ts.readConfigFile(join(SRC, "..", "tsconfig.json"), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, join(SRC, ".."));
  const program = ts.createProgram({ options: { ...options, noEmit: true }, rootNames: providers });
  const checker = program.getTypeChecker();
  const excused = new Set<string>();
  const offenders: string[] = [];
  let read = 0;

  for (const path of providers) {
    const where = path
      .slice(SRC.length + 1)
      .split(sep)
      .join("/");
    const source = program.getSourceFile(path);
    if (source === undefined || where in passesThePropStraightThrough) {
      continue;
    }

    /** Whether a dependency holds still, following a derived binding to what it was built from. */
    const holds = (node: ts.Expression, seen: Set<ts.Node>): string[] => {
      if (isPrimitive(checker.getTypeAtLocation(node))) {
        return [];
      }

      const root = dependencyRoot(node);
      const declaration =
        root === undefined ? undefined : checker.getSymbolAtLocation(root)?.declarations?.[0];
      if (root === undefined || declaration === undefined || seen.has(declaration)) {
        return root === undefined ? [node.getText(source)] : [];
      }

      seen.add(declaration);

      // Declared outside the module, or at its top: one value for the module's life.
      if (declaration.getSourceFile() !== source || declaration.parent === source) {
        return [];
      }

      let binding: ts.Node = declaration;
      while (ts.isBindingElement(binding) || ts.isObjectBindingPattern(binding)) {
        binding = binding.parent;
      }

      if (ts.isParameter(binding)) {
        const key = `${where} ${root.text}`;
        if (key in identityIsTheCallers) {
          excused.add(key);

          return [];
        }

        return [root.text];
      }

      if (ts.isVariableDeclaration(binding)) {
        if (
          ts.isVariableStatement(binding.parent.parent) &&
          binding.parent.parent.parent === source
        ) {
          return [];
        }

        if (isHookCall(binding.initializer)) {
          return [];
        }

        const hook = hookCalled(binding.initializer);
        if (hook !== undefined) {
          return [`${root.text} (${hook})`];
        }

        const initializer = binding.initializer;
        if (initializer === undefined) {
          return [root.text];
        }

        const found: string[] = [];
        const visit = (child: ts.Node): void => {
          if (ts.isIdentifier(child) && !ts.isPropertyAccessExpression(child.parent)) {
            found.push(...holds(child, seen));
          } else if (ts.isPropertyAccessExpression(child)) {
            visit(child.expression);
          } else if (!ts.isArrowFunction(child) && !ts.isFunctionExpression(child)) {
            ts.forEachChild(child, visit);
          }
        };
        visit(initializer);

        return found;
      }

      return [];
    };

    const visit = (node: ts.Node): void => {
      if (
        ts.isJsxAttribute(node) &&
        node.name.getText(source) === "value" &&
        node.initializer !== undefined &&
        ts.isJsxExpression(node.initializer) &&
        node.initializer.expression !== undefined &&
        ts.isIdentifier(node.initializer.expression) &&
        /Context$/.test(node.parent.parent.tagName.getText(source))
      ) {
        const value = node.initializer.expression;
        const declaration = checker.getSymbolAtLocation(value)?.declarations?.[0];
        const initializer =
          declaration !== undefined && ts.isVariableDeclaration(declaration)
            ? declaration.initializer
            : undefined;
        const memo = initializer === undefined ? undefined : unwrapped(initializer);

        let binding: ts.Node | undefined = declaration;
        while (
          binding !== undefined &&
          (ts.isBindingElement(binding) || ts.isObjectBindingPattern(binding))
        ) {
          binding = binding.parent;
        }
        if (binding !== undefined && ts.isParameter(binding)) {
          const key = `${where} ${value.text}`;
          if (key in identityIsTheCallers) {
            excused.add(key);
          }
        }

        if (
          memo !== undefined &&
          ts.isCallExpression(memo) &&
          /^useMemo$/.test(memo.expression.getText(source))
        ) {
          const keys = memo.arguments[1];
          read += 1;

          if (keys !== undefined && ts.isArrayLiteralExpression(keys)) {
            for (const key of keys.elements) {
              for (const unheld of holds(key, new Set())) {
                offenders.push(`${where}: ${value.text} <- ${unheld}`);
              }
            }
          }
        }
      }

      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  return { excused, offenders: [...new Set(offenders)], read };
};

/** The rule's one reading of the package: the program it type-checks is built once per file. */
let memoKeys: MemoKeys | undefined;

/** unstableMemoKeys answers {@link readMemoKeys}, read once for every case that asks. */
const unstableMemoKeys = (): MemoKeys => {
  memoKeys ??= readMemoKeys();

  return memoKeys;
};

describe("memo policy", () => {
  // Every component is read through the parser here, once, and inside no case: the read of the
  // whole tree is the suite's cost, and on a loaded machine it outlasts the time one case has.
  // So is the program the context values' memo keys are type-checked in, which two cases read.
  beforeAll(() => {
    components();
    unstableMemoKeys();
  }, 120_000);

  it("exports every row a *Row.tsx publishes through memo", () => {
    // The row files, found on disk rather than listed, so a row added tomorrow is governed the
    // day its file exists, which is the property that makes this a policy rather than a
    // snapshot of the rows that happen to be here.
    //
    // Every exported component of the file, not the one named after it. `EditorSegmentRow.tsx`
    // publishes a persisted row and a draft one, which is the ordinary shape for a row that has
    // two postures, and a rule keyed on the filename would check neither.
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

  /**
   * Props a memoized row is handed that cannot compare equal, with the reason each stays.
   *
   * An entry is a claim that the cost is somebody else's or unavoidable, not that it is absent.
   */
  const unstableByNecessity: Readonly<Record<string, string>> = {
    "SegmentRow.indicators":
      "a ReactNode from the host's own `renderIndicators(segmentId)`. The list cannot memoize a " +
      "node it did not build and whose inputs it cannot name: the host owns that identity, and " +
      "the slot is optional, so a host that does not pass one pays nothing.",
    "SegmentRow.peerLockHint":
      "a STRING from the host's `peerLockHint(holderId)`. A string compares by value, so a fresh " +
      "call returning the same sentence is equal; only a host returning a different sentence per " +
      "render would defeat the memo, and that is a defect in the host.",
  };

  it("hands a memoized row nothing it cannot compare", () => {
    // The half `memo(` alone does not buy. The two rules above assert that a mapped component IS
    // memoized; neither looks at what it is HANDED, and a shallow compare over one object literal
    // is a memo that never holds.
    //
    // The failure reads as ordinary code: a list that builds `row.chain` as a fresh object inside
    // its `.map` and passes `chain={row.chain}`, as `SegmentList` would, or a panel that passes a
    // fresh arrow per row. Every row then re-renders on every render of its list (on a slider
    // drag, on a hover, on a panel opening), and a rule that checks only that `memo(` is applied
    // stays green throughout.
    //
    // A MEMBER EXPRESSION on something declared inside the callback is the clause that catches
    // `chain={row.chain}`, and it is why this is worth a static rule: the literal is one level
    // away from the call site, so nothing at the call site looks wrong.
    //
    // Read through the parser, by `uncomparableProps`. Narrow to literals on purpose:
    // flagging every member expression on a callback-local name would report `segment.id`,
    // `card.label` and `option.value`, primitives that compare by value and are the ordinary
    // way to hand a row its data. A rule that broad reports call sites that are nearly all
    // correct, which is a gate that gets an allowlist and then gets deleted.
    const sources = components();
    const memoized = new Set(
      // Spread BEFORE mapping. `RegExp.prototype.matchAll` returns an iterator, and iterator
      // helpers are ES2025: one package keeping this rule targets a lib that has them and
      // another does not, which is a difference worth not depending on.
      [...sources.values()].flatMap((source) =>
        [...source.matchAll(/const (\w+) = memo\(/g)].map((match) => match[1] ?? ""),
      ),
    );
    const offenders: string[] = [];
    let inspected = 0;

    for (const path of sources.keys()) {
      const where = path.slice(SRC.length + 1);
      const read = uncomparableProps(
        moduleAt(path).source,
        memoized,
        (name, prop) => unstableByNecessity[`${name}.${prop}`] !== undefined,
      );

      inspected += read.inspected;
      offenders.push(...read.offenders.map((offender) => `${where}: ${offender}`));
    }

    // The control. Every assertion here is an empty-list one, so a pattern that stopped matching
    // would report a clean package over nothing at all.
    expect(inspected).toBeGreaterThan(3);
    expect(
      offenders,
      "Hoist it out of the `.map`: a memoized row handed a fresh object, array or function " +
        "compares unequal every render, and the memo does nothing. Or record it in " +
        "unstableByNecessity with the reason.",
    ).toEqual([]);
  });

  it("reads a prop handed an inline arrow, an object, a function or a member of a built literal", () => {
    // The reader's own control, on a fragment: each shape the rule names is found, an arrow
    // first, since an attribute read by a pattern ends at the `>` of `=>` and is never seen.
    // What compares by value or by a stable identity is none of them.
    const fragment = readModule(
      "fragment.tsx",
      `
        const List = ({ rows, pick, held }) =>
          rows.map((row) => {
            const chain = { after: row.after };

            return (
              <Row
                key={row.id}
                chain={chain.after}
                label={row.label}
                onPick={() => pick(row)}
                onHold={held}
                onLeave={function leave() {}}
                style={{ gap: 4 }}
                tags={[row.tag]}
              />
            );
          });
        const Outside = () => <Row onPick={() => undefined} />;
      `,
    );

    const read = uncomparableProps(fragment.source, new Set(["Row"]), () => false);

    expect(read.inspected).toBe(1);
    expect(read.offenders).toEqual([
      "<Row chain={chain.after}>",
      "<Row onPick={() => pick(row)}>",
      "<Row onLeave={function leave() {}}>",
      "<Row style={{ gap: 4 }}>",
      "<Row tags={[row.tag]}>",
    ]);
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
    const sources = components();
    const offenders: string[] = [];

    for (const [path, source] of sources) {
      const where = path
        .slice(SRC.length + 1)
        .split(sep)
        .join("/");

      for (const [, expression] of source.matchAll(/<\w*Context\s+value=\{([^}]*)\}/g)) {
        const value = (expression ?? "").trim();

        // An object or array literal in the `value` is the defect outright: a new identity per
        // render, no exemption available, and nothing about the source looking wrong.
        if (value.startsWith("{") || value.startsWith("[")) {
          offenders.push(`${where}: value={${value}} is a fresh literal every render`);
          continue;
        }

        // Otherwise the value is a name, and the question is where the name comes from. A
        // `useMemo`/`useRef` binding in the same module is stable by construction; a bare prop is
        // the caller's to keep stable, and those are recorded above.
        // The generic argument list is optional in the pattern and that is load-bearing: every
        // memo in this package is written `useMemo<DirectorChatValue>(…)`, so a pattern demanding
        // `useMemo(` matched none of them and reported the whole package as unstable. A gate whose
        // first run is wrong in the safe direction is still a gate nobody will keep.
        const stable =
          new RegExp(
            `\\b${value}\\s*=\\s*(?:useMemo|useRef|use[A-Z]\\w*)\\s*(?:<[^(]*>)?\\s*\\(`,
          ).test(source) ||
          where in passesThePropStraightThrough ||
          `${where} ${value}` in identityIsTheCallers;

        if (!stable) {
          offenders.push(`${where}: value={${value}} is neither memoized nor a prop on record`);
        }
      }
    }

    // The walk's control. Every assertion here is an empty-list one, so a pattern that stopped
    // matching would report a clean package over nothing at all.
    const found = [...sources.values()].flatMap((source) => [
      ...source.matchAll(/<\w*Context\s+value=\{/g),
    ]);

    expect(found.length).toBeGreaterThan(5);
    expect(
      offenders,
      "Wrap it in useMemo, or record the module in passesThePropStraightThrough or the prop in " +
        "identityIsTheCallers.",
    ).toEqual([]);

    // At least one module has to be recognised through the GENERIC spelling, or the arm that
    // accepts it is untested and the next person reads it as noise and deletes it.
    expect([...sources.values()].some((source) => /=\s*useMemo<[^(]*>\s*\(/.test(source))).toBe(
      true,
    );
  });

  it("keys every context value's memo on values whose identity holds still", () => {
    const { offenders, read } = unstableMemoKeys();

    // The walk's control: a reader that resolved no memo would report a clean package.
    expect(read).toBeGreaterThan(5);
    expect(
      offenders,
      "Hold the prop by its members (useStableMembers) or by its content, or record it in " +
        "identityIsTheCallers with its sentence.",
    ).toEqual([]);
  });

  it("keeps every caller-held identity on record still a key of a context value's memo", () => {
    // The freshness half: an entry whose prop stopped keying a memo exempts nothing.
    const { excused } = unstableMemoKeys();

    expect(Object.keys(identityIsTheCallers).filter((key) => !excused.has(key))).toEqual([]);
  });

  it("keeps every pass-through on record still passing a prop through", () => {
    // The freshness half. A provider that grew a computed value while listed here would be exempt
    // from the rule for exactly the reason it had stopped qualifying for the exemption.
    const sources = components();

    for (const where of Object.keys(passesThePropStraightThrough)) {
      const path = join(SRC, ...where.split("/"));
      const source = sources.get(path);

      expect(source, `${where} is recorded and no longer exists`).toBeDefined();

      const value = /<\w*Context\s+value=\{(\w+)\}/.exec(source ?? "")?.[1];

      expect(value, `${where} no longer renders a context with a named value`).toBeDefined();
      // In either spelling: a props member is one with the `readonly` modifier or without.
      expect(
        new RegExp(`^\\s+(?:readonly )?${value}[?]?:`, "m").test(source ?? ""),
        `${where}: value={${value}} is no longer one of its own props`,
      ).toBe(true);
    }
  });
});
