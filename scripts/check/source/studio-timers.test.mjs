import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

/**
 * `@mountaya/studio` waits for product time through its `Clock` seam, and on the runtime's timer
 * only at a rate a machine keeps.
 *
 * The clock rule has two halves. A duration the product CHOSE (four seconds of banner, a minute
 * between age readings, a deadline owed to a host) goes through `Clock`, because a host embedding
 * the studio in a server-side frame render, a kiosk or a test may need a clock that does not wait
 * at all. A debounce or a throttle keeps the RATE a request or a redraw is worth making at, which
 * is the platform's rather than the product's: it runs on the runtime's own timer, behind an
 * injectable option naming its rate (`ItineraryPaceEngine` takes `debounceMs`), since routing it
 * through a seam a host can freeze would freeze every request behind it. `ItineraryPaceEngine` is
 * the precedent, and every engine `@mountaya/studio/engines` publishes lands under the same rule.
 *
 * `@mountaya/studio-react`'s `boundary.test.ts` holds its own tree to this with a list named
 * `renderingTimers`. Without the same rule here, a product delay written with `setTimeout` in an
 * engine or a handler is invisible exactly where the machines live, and a port reading this
 * package for its rules cannot tell a rate from a product decision.
 *
 * ## What it reads
 *
 * A reference to a runtime scheduler (`setTimeout`, `setInterval`, `setImmediate`,
 * `requestAnimationFrame`) in value position, bare or read off a global object (`globalThis`,
 * `window`, `self`, `global`): a call, and a reference handed on (`const schedule = setTimeout`).
 * `AbortSignal.timeout` is read the same way: the signal it answers aborts on the runtime's
 * timer, so a deadline written with it is a wait no clock seam holds.
 * Parsed with `ts.createSourceFile`, so a comment or a string naming a scheduler is not read, and
 * neither is a type (`ReturnType<typeof setTimeout>`), a member of another object (a seam method
 * named after what it wraps), a property name, or `clearTimeout`, which schedules nothing.
 * Reading the time rather than waiting for it (`Date.now`) is the rule of
 * `packages/studio/src/boundary.test.ts`, which keeps it inside `seams/`.
 *
 * ## The lists
 *
 * Each is permanent, keyed by a repository-relative path and valued by a sentence.
 *
 * - `CLOCK_SEAM` names the modules that implement `Clock` over the runtime's timer. Product time
 *   meets the runtime there and nowhere else.
 * - `RENDERING_TIMERS` names the modules that keep a rate, each valued by the rate it keeps.
 * - `HOST_IMPLEMENTATIONS` names the modules that implement another seam by reading the host,
 *   and wait on the host's timer for a span that is the host's own. A host that answers the seam
 *   itself runs none of it, and the seam's signature hands its implementation no clock.
 *
 * A module that reaches a scheduler and is on no list fails. A listed module that no longer
 * exists, or that reaches no scheduler, fails as stale: an entry that outlived its reason excuses
 * nothing and would hide the next module arriving under the same path. Every count is printed on
 * every run.
 *
 * ## What it walks
 *
 * Every `.ts` and `.tsx` under `packages/studio/src`, except a `*.test.*` (a suite may drive fake
 * timers however it likes) and a `*.gen.ts` (its code is the contract's).
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const STUDIO_SRC = join(ROOT, "packages", "studio", "src");

/** The runtime schedulers a module reaches when it waits on the platform's timer. */
const SCHEDULERS = new Set(["requestAnimationFrame", "setImmediate", "setInterval", "setTimeout"]);

/**
 * The static methods that start a runtime timer, keyed by the global that holds each: a module
 * reaches one as `AbortSignal.timeout`, bare or with the global read off a global object.
 */
const schedulerMethods = { AbortSignal: new Set(["timeout"]) };

/** The global objects a scheduler may be read off, which make `globalThis.setTimeout` a reach. */
const GLOBAL_OBJECTS = new Set(["global", "globalThis", "self", "window"]);

/**
 * The modules that implement the `Clock` seam over the runtime's timer, keyed by path and valued
 * by what each one is.
 *
 * Empty: the studio's clock seam is the elements' (`systemClock` of `@mountaya/elements/seams`,
 * declared in `packages/elements/src/seams/rules/clock.ts`), so the one module that meets the
 * runtime's timer for product time is outside this walk, and no studio module implements `Clock`.
 */
const CLOCK_SEAM = {};

/**
 * The modules that keep a rate on the runtime's timer, keyed by path and valued by the rate each
 * one keeps.
 */
const RENDERING_TIMERS = {
  "packages/studio/src/itinerary/engines/itineraryPace.ts":
    "debounces a pace step to the rate a re-time request is worth making, behind the engine's " +
    "debounceMs option.",
  "packages/studio/src/itinerary/engines/profileMarker.ts":
    "throttles the follow-marker of the elevation profile to the rate a map redraws at, behind " +
    "the engine's throttleMs option.",
  "packages/studio/src/zones/engines/zoneForm.ts":
    "debounces a reachability zone's parameters to the rate a preview request is worth making, " +
    "behind the engine's debounceMs option.",
};

/**
 * The modules that implement a seam other than `Clock` by reading the host, and wait on the
 * host's own timer, keyed by path and valued by the span each one waits for.
 */
const HOST_IMPLEMENTATIONS = {
  "packages/studio/src/seams/rules/saveFile.ts":
    "browserSaveFile is the save-file seam's browser implementation: it holds a saved file's " +
    "object URL for the span a browser starts a download within, since no event tells a page " +
    "the read has begun.",
};

/** Every list, by the name a failure reports it under. */
const LISTS = { CLOCK_SEAM, HOST_IMPLEMENTATIONS, RENDERING_TIMERS };

/** A repository-relative, slash-separated path. */
const keyOf = (file) => relative(ROOT, file).split(sep).join("/");

/** Every `.ts` and `.tsx` under a directory, except a suite and a generated module. */
const sourcesIn = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return sourcesIn(path);
    }

    return /\.tsx?$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith(".gen.ts")
      ? [path]
      : [];
  });

/** Whether a node sits inside a type, where naming a scheduler schedules nothing. */
const inType = (node) => {
  for (let current = node.parent; current !== undefined; current = current.parent) {
    if (ts.isTypeNode(current) || ts.isExpressionWithTypeArguments(current)) {
      return true;
    }
  }

  return false;
};

/**
 * Whether an identifier named after a scheduler reaches the runtime's own.
 *
 * It does as a bare reference, and as a member read off a global object. It does not as a member
 * of anything else, as the name of a property, a declaration or an import specifier, or inside a
 * type.
 */
const reachesScheduler = (identifier) => {
  const parent = identifier.parent;

  if (inType(identifier)) {
    return false;
  }

  if (ts.isPropertyAccessExpression(parent) && parent.name === identifier) {
    return ts.isIdentifier(parent.expression) && GLOBAL_OBJECTS.has(parent.expression.text);
  }

  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isBindingElement(parent)) &&
    parent.name === identifier
  ) {
    return false;
  }

  if (
    ts.isImportSpecifier(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isQualifiedName(parent)
  ) {
    return false;
  }

  return true;
};

/**
 * The scheduler a property access reaches as a static method of a global, as
 * `<global>.<method>`, or null. The global counts bare and read off a global object, and never as
 * a member of anything else or inside a type.
 */
const schedulerMethodOf = (access) => {
  const holder = access.expression;
  const global = ts.isIdentifier(holder)
    ? holder.text
    : ts.isPropertyAccessExpression(holder) &&
        ts.isIdentifier(holder.expression) &&
        GLOBAL_OBJECTS.has(holder.expression.text)
      ? holder.name.text
      : null;

  return global !== null &&
    Object.hasOwn(schedulerMethods, global) &&
    schedulerMethods[global].has(access.name.text) &&
    !inType(access)
    ? `${global}.${access.name.text}`
    : null;
};

/** The schedulers one module reaches, by name, in source order. */
const schedulersIn = (path, text) => {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.ESNext,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found = [];

  const visit = (node) => {
    if (ts.isIdentifier(node) && SCHEDULERS.has(node.text) && reachesScheduler(node)) {
      found.push(node.text);
    }

    const method = ts.isPropertyAccessExpression(node) ? schedulerMethodOf(node) : null;
    if (method !== null) {
      found.push(method);
    }

    ts.forEachChild(node, visit);
  };
  visit(source);

  return found;
};

/** Whether a path is listed, on any list. */
const isListed = (key) => Object.values(LISTS).some((list) => key in list);

/**
 * The verdict over a set of modules: the paths that reach a scheduler and are on no list, and the
 * paths that reach one at all.
 */
const judge = (modules) => {
  const reaching = modules
    .filter((module) => schedulersIn(module.key, module.text).length > 0)
    .map((module) => module.key);

  return { reaching, unlisted: reaching.filter((key) => !isListed(key)) };
};

/** The studio's shipped source, read once. */
const scanTree = () => {
  const modules = sourcesIn(STUDIO_SRC).map((file) => ({
    key: keyOf(file),
    text: readFileSync(file, "utf8"),
  }));

  return { modules, ...judge(modules) };
};

const TREE = scanTree();

describe("the reader", () => {
  const PROBE = "packages/studio/src/probe/engines/probe.ts";

  it("reads a scheduler however it is reached", () => {
    for (const [text, expected] of [
      ["export const later = (run: () => void) => setTimeout(run, 10);\n", ["setTimeout"]],
      ["export const tick = (run: () => void) => setInterval(run, 1000);\n", ["setInterval"]],
      ["export const soon = (run: () => void) => globalThis.setTimeout(run, 0);\n", ["setTimeout"]],
      [
        "export const frame = (run: () => void) => window.requestAnimationFrame(run);\n",
        ["requestAnimationFrame"],
      ],
      ["export const next = (run: () => void) => setImmediate(run);\n", ["setImmediate"]],
      ["const schedule = setTimeout;\nexport const later = schedule;\n", ["setTimeout"]],
      [
        "export const deadline = (ms: number): AbortSignal => AbortSignal.timeout(ms);\n",
        ["AbortSignal.timeout"],
      ],
      [
        "export const owed = (): AbortSignal => globalThis.AbortSignal.timeout(5_000);\n",
        ["AbortSignal.timeout"],
      ],
      [
        "const expire = AbortSignal.timeout;\nexport const later = expire;\n",
        ["AbortSignal.timeout"],
      ],
    ]) {
      expect(schedulersIn(PROBE, text), text).toEqual(expected);
    }
  });

  it("reads nothing a comment, a string, a type or another object only names", () => {
    for (const text of [
      "// setTimeout(run, 10) would freeze with a host's clock.\nexport const x = 1;\n",
      '/** Not `setTimeout`. */\nexport const label = "setTimeout";\n',
      "export let timer: ReturnType<typeof setTimeout> | null = null;\n",
      "export const later = (clock: { after: (ms: number) => void }) => clock.after(10);\n",
      "export const seam = { setTimeout: (run: () => void) => run() };\n",
      "export const later = (timers: { setTimeout: () => void }) => timers.setTimeout();\n",
      "export const stop = (handle: number) => clearTimeout(handle);\n",
      "export const stopped = (): AbortSignal => AbortSignal.abort();\n",
      "export const either = (a: AbortSignal, b: AbortSignal) => AbortSignal.any([a, b]);\n",
      "export const wait = (options: { timeout: number }) => options.timeout;\n",
      "export const seam = (signals: { AbortSignal: { timeout: () => void } }) =>\n" +
        "  signals.AbortSignal.timeout();\n",
      "export type Expiry = ReturnType<typeof AbortSignal.timeout>;\n",
    ]) {
      expect(schedulersIn(PROBE, text), text).toEqual([]);
    }
  });

  it("fails a planted scheduler outside the lists, and passes the same line where it is listed", () => {
    // The positive control of the verdict itself: the same source is a violation or an entry,
    // decided by its path alone.
    const planted = "export const later = (run: () => void) => setTimeout(run, 10);\n";
    const listed = "packages/studio/src/itinerary/engines/itineraryPace.ts";

    expect(judge([{ key: PROBE, text: planted }]).unlisted).toEqual([PROBE]);
    expect(judge([{ key: listed, text: planted }]).unlisted).toEqual([]);

    // A deadline behind a signal is a wait on the runtime's timer like any other.
    const deadline = "export const owed = (): AbortSignal => AbortSignal.timeout(4_000);\n";

    expect(judge([{ key: PROBE, text: deadline }]).unlisted).toEqual([PROBE]);
    expect(judge([{ key: listed, text: deadline }]).unlisted).toEqual([]);
  });
});

describe("@mountaya/studio keeps product time on its clock seam", () => {
  it("reaches the runtime's timer only from a listed module", () => {
    const exempt = TREE.reaching.filter(isListed).length;

    // Positive controls: a walk that read almost nothing reports a clean tree in a clean tree's
    // words, and the engine the rule was written for is found reaching its timer.
    expect(TREE.modules.length, "the walk found almost no studio source files").toBeGreaterThan(
      200,
    );
    expect(TREE.reaching).toContain("packages/studio/src/itinerary/engines/itineraryPace.ts");

    // Printed before the assertions, so a growing list is something a reader SEES on a red run
    // as well as a green one.
    console.log(
      `studio-timers: ${TREE.modules.length} checked, ${exempt} exempt ` +
        `(CLOCK_SEAM ${Object.keys(CLOCK_SEAM).length}, ` +
        `HOST_IMPLEMENTATIONS ${Object.keys(HOST_IMPLEMENTATIONS).length}, ` +
        `RENDERING_TIMERS ${Object.keys(RENDERING_TIMERS).length})`,
    );

    expect(
      TREE.unlisted,
      "these modules wait on the runtime's timer. A duration the product chose goes through the " +
        "context's clock (clock.after); a debounce or a throttle keeps its rate behind a " +
        "debounceMs or throttleMs option and is listed in RENDERING_TIMERS with the rate it " +
        "keeps; a seam's implementation that reads the host is listed in HOST_IMPLEMENTATIONS " +
        "with the span it waits for",
    ).toEqual([]);
  });

  it("keeps every entry true: a module in the walk, reaching a scheduler", () => {
    const present = new Set(TREE.modules.map((module) => module.key));
    const reaching = new Set(TREE.reaching);

    for (const [name, list] of Object.entries(LISTS)) {
      const stale = Object.keys(list).filter((key) => !present.has(key) || !reaching.has(key));

      expect(
        stale,
        `these ${name} entries name a module that is gone or reaches no scheduler. Delete each`,
      ).toEqual([]);
    }
  });
});

describe("the lists", () => {
  it("value every entry by a sentence of its own", () => {
    for (const [name, list] of Object.entries(LISTS)) {
      for (const [key, reason] of Object.entries(list)) {
        expect(typeof reason, `${name} ${key}`).toBe("string");
        expect(
          reason.length,
          `${name} ${key} needs a reason, not a label: say what the module keeps`,
        ).toBeGreaterThanOrEqual(30);
        expect(reason, `${name} ${key} is not a sentence`).toMatch(/\.$/);
      }
    }
  });

  it("give a module one list, under the package the rule walks", () => {
    const keys = Object.values(LISTS).flatMap((list) => Object.keys(list));

    expect(new Set(keys).size, "a module is on both lists").toBe(keys.length);
    for (const key of keys) {
      expect(key.startsWith("packages/studio/src/"), key).toBe(true);
    }
  });
});
