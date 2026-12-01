import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";

import { describe, expect, test } from "vite-plus/test";

import * as clientReact from "./index.js";

/**
 * The shape of this package's public API, held to the rules its siblings keep.
 *
 * Most of those rules apply here. A consumer moving between `@mountaya/client-react` and
 * `@mountaya/elements-react` is moving between two packages of hooks, and a convention that
 * holds in one and is merely habitual in the other is a convention with a hole in it exactly
 * where a reader would not look for one.
 *
 * The hook-naming rule is stated here, over this tree alone: a package's API rules belong to
 * the package, and a sibling's `apiShape.test.tsx` that reached into this `src/` by relative
 * path would point from a package this one does not depend on, and fail naming a file in the
 * wrong directory.
 *
 * Two of the sibling guard suites have NO subject here, and each is asserted as an absence
 * rather than left unmentioned, so the day one gains a subject, this file fails and somebody
 * writes the rule rather than discovering later that nobody had:
 *
 *  - **`className`/`style` forwarding.** This package renders no DOM node at all. `<MountayaProvider>`
 *    is a context and nothing else, so there is no outermost element for a consumer's class to
 *    land on.
 *  - **Compound elements and the row memo policy.** Both are about components a list maps over,
 *    and this package publishes no component but the provider.
 */

const SRC = join(import.meta.dirname, ".");

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }

    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });

const files = sourceFiles(SRC);

/** Every suffix that has ever named a hook's argument or return type, so a revert is caught. */
const hookTypeSuffixPattern = /(Options|Result|Input|Value)$/;

/**
 * The names a hook module's argument and return types must carry, from the module's own name.
 *
 * Reading the FILENAME rather than the exported hook is deliberate, and it is `@mountaya/elements-react`'s
 * reasoning unchanged: a module that renamed its hook and left its types behind is exactly the
 * drift this catches, and a rule anchored on the hook would follow the rename.
 */
const expectedHookTypeNames = (file: string): string[] => {
  const hook = (file.split(sep).at(-1) ?? "").replace(/\.tsx?$/, "");

  return ["Options", "Result"].map((suffix) => `Use${hook.slice(3)}${suffix}`);
};

describe("hook argument and return type names", () => {
  test("spell every one Use<Hook>Options or Use<Hook>Result", () => {
    // TanStack Query's own vocabulary, which this package re-exports and every consumer of it
    // already knows. The alternative is three conventions in one barrel (`Options` beside
    // `Input`, `Result` beside `Value`), which reads as three kinds of thing and is one.
    //
    // Nothing else in the toolchain can see this. `tsc` is satisfied by any spelling, the README
    // generator prints whatever the barrel exports, and a reviewer comparing this package's
    // hooks against the elements' is comparing files that are never open at the same time.
    const wrong: string[] = [];
    let checked = 0;

    for (const file of files) {
      if (!new RegExp(`\\${sep}use[A-Z]\\w*\\.tsx?$`).test(file)) {
        continue;
      }

      const allowed = expectedHookTypeNames(file);

      for (const match of readFileSync(file, "utf8").matchAll(
        /^export (?:type|interface) (\w+)\b/gm,
      )) {
        const name = match[1] ?? "";
        if (!hookTypeSuffixPattern.test(name)) {
          continue;
        }

        checked += 1;

        if (!allowed.includes(name)) {
          wrong.push(
            `${name} in ${file.split(sep).slice(-2).join("/")}: expected one of ${allowed.join(", ")}`,
          );
        }
      }
    }

    // The honesty half: a walk that matched no hook module would report a clean sweep of
    // nothing. The floor of 2 is `useSessionToken`'s pair of types, and it is a control against
    // a broken walk rather than a ratchet on how many hooks exist.
    expect(checked).toBeGreaterThanOrEqual(2);
    expect(wrong).toEqual([]);
  });

  test("rejects the spellings this convention replaced", () => {
    // The predicate's own control. `Input` and `Value` are in the suffix pattern precisely so
    // that reintroducing one is a failure and not a file the scan skips.
    expect(hookTypeSuffixPattern.test("UseSessionTokenInput")).toBe(true);
    expect(hookTypeSuffixPattern.test("SessionTokenOptions")).toBe(true);
    expect(hookTypeSuffixPattern.test("MountayaProviderProps")).toBe(false);

    expect(expectedHookTypeNames(join("x", "src", "hooks", "useSessionToken.ts"))).toEqual([
      "UseSessionTokenOptions",
      "UseSessionTokenResult",
    ]);
  });
});

describe("context identity", () => {
  test("gives every context a value whose identity holds still", () => {
    // The memo policy's one applicable half. `<MountayaProvider>` sits above every hook in this
    // package and above whatever the consumer mounted under it, so a fresh value per render is
    // not one component re-rendering: it is every query hook below it re-reading the client, on
    // a parent render this package cannot see.
    //
    // It is also the rule an ordinary edit undoes. `value={{ client, queryClient }}` is what an
    // added field looks like when somebody reaches for the quickest spelling, and it compiles,
    // renders and tests identically at the sizes a suite runs at.
    const offenders: string[] = [];
    let found = 0;

    for (const file of files) {
      const source = readFileSync(file, "utf8");
      const where = file
        .slice(SRC.length + 1)
        .split(sep)
        .join("/");

      for (const [, expression] of source.matchAll(/<\w*Context\s+value=\{([^}]*)\}/g)) {
        found += 1;
        const value = (expression ?? "").trim();

        // A literal in the `value` is the defect outright: a new identity every render, and no
        // exemption available.
        if (value.startsWith("{") || value.startsWith("[")) {
          offenders.push(`${where}: value={${value}} is a fresh literal every render`);
          continue;
        }

        // Otherwise the value is a name, and the question is where it comes from. A
        // `useMemo`/`useRef`/`use*` binding in the same module is stable by construction. The
        // optional generic argument list is load-bearing: `useMemo<T>(…)` is a spelling both
        // sibling packages use, and a pattern demanding `useMemo(` matches none of them.
        const stable = new RegExp(
          `\\b${value}\\s*=\\s*(?:useMemo|useRef|use[A-Z]\\w*)\\s*(?:<[^(]*>)?\\s*\\(`,
        ).test(source);

        if (!stable) {
          offenders.push(`${where}: value={${value}} is neither memoized nor a stable binding`);
        }
      }
    }

    // The walk's control. The assertion is an empty-list one, so a pattern that stopped matching
    // would report a clean package over nothing at all.
    expect(found).toBeGreaterThanOrEqual(1);
    expect(offenders, "Wrap it in useMemo.").toEqual([]);
  });
});

describe("the rules with no subject here", () => {
  test("publishes no component but the provider", () => {
    // The absence that makes the compound and row-memo guards unnecessary, asserted rather than
    // assumed. A component published from this barrel is a rendering surface in a package whose
    // whole claim is that it renders nothing, so it is a boundary question before it is an API
    // one, and it fails here on the day it appears.
    const isComponent = (value: unknown): boolean =>
      typeof value === "function" ||
      (typeof value === "object" && value !== null && "$$typeof" in value);

    // Read as a record of unknown values: inferring one type for every value the barrel
    // publishes, each hook typed over every operation of the client, builds a union past what the
    // compiler represents.
    const published: Readonly<Record<string, unknown>> = clientReact;
    const components = Object.entries(published)
      .filter(([name, value]) => /^[A-Z]/.test(name) && isComponent(value))
      .map(([name]) => name)
      .sort();

    expect(components).toEqual(["MountayaProvider"]);
  });

  test("renders no DOM node, so there is nothing for className or style to land on", () => {
    // The other absence. `@mountaya/elements-react` and `@mountaya/studio-react` each hold every
    // published component to declaring `className` and `style` and forwarding both to its
    // outermost node; here there is no outermost node. A host element appearing in this package
    // is the signal that the contract applies.
    //
    // A lowercase tag whose `<` opens an expression rather than a generic's argument list: the
    // lookbehind is what separates `<div` from `useState<foo>` and from `a<b`.
    const hostElement = /(?<![\w.])<[a-z][a-z0-9-]*[\s/>]/;

    const renders = files.filter((file) =>
      hostElement.test(
        readFileSync(file, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\/\/.*$/gm, ""),
      ),
    );

    expect(renders).toEqual([]);
  });
});
