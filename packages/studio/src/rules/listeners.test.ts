import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { notifyListeners, surfaceFault } from "./listeners.js";

const SOURCE_ROOT = join(import.meta.dirname, "..");

/** Every hand-written engine of the package, as a slash-separated path under `src/`. */
const engineModules = (directory: string = SOURCE_ROOT): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return engineModules(path);
    }

    const key = relative(SOURCE_ROOT, path).split(sep).join("/");

    return /\/engines\/[^/]+\.ts$/.test(key) && !key.endsWith(".test.ts") ? [key] : [];
  });

/** What one engine module does with its listeners, read off its syntax tree. */
interface EngineRead {
  /** Whether it imports this rule. */
  readonly readsTheRule: boolean;
  /** Whether it loops over its own listeners, or queues a microtask, itself. */
  readonly tellsListenersItself: boolean;
}

/**
 * Reads one engine through the parser, so a comment that names a loop or a microtask is prose
 * and never a finding.
 */
const readEngine = (path: string, text: string): EngineRead => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  let readsTheRule = false;
  let tellsListenersItself = false;

  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteralLike(node.moduleSpecifier) &&
      /(?:^|\/)rules\/listeners\.js$/.test(node.moduleSpecifier.text)
    ) {
      readsTheRule = true;
    }

    if (
      ts.isForOfStatement(node) &&
      /\b(?:listeners|subscriptions|observers)\b/.test(node.expression.getText(source))
    ) {
      tellsListenersItself = true;
    }

    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "queueMicrotask"
    ) {
      tellsListenersItself = true;
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return { readsTheRule, tellsListenersItself };
};

/** Holds every task queued on a microtask, where the runtime would raise it uncaught. */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("surfaceFault", () => {
  test("throws nothing where it is called, and the fault as thrown on a microtask", () => {
    const surfaced = surfacedFaults();
    const fault = { reason: "not even an Error" };

    expect(() => {
      surfaceFault(fault);
    }).not.toThrow();

    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(expect.objectContaining(fault));
  });
});

describe("the rule the studio's engines read", () => {
  test("the root publishes no surfaceFault: the rule is read where the engines are, and by no module outside the package", async () => {
    // A published name nobody reads is an obligation that buys nothing. The engines that hand a
    // fault to the runtime read the rule from its module.
    const root: Readonly<Record<string, unknown>> = await import("../index.js");

    expect(Object.keys(root)).not.toContain("surfaceFault");
    // The cost is the first load of the whole root barrel, which a runner shared with the other
    // packages' suites stretches past the five-second default.
  }, 30_000);
});

describe("notifyListeners", () => {
  test("tells every listener, in order, with what the round carries", () => {
    const surfaced = surfacedFaults();
    const told: string[] = [];

    notifyListeners(
      [
        (event: string, count: number) => told.push(`first ${event} ${count}`),
        (event: string, count: number) => told.push(`second ${event} ${count}`),
      ],
      "changed",
      2,
    );

    expect(told).toEqual(["first changed 2", "second changed 2"]);
    expect(surfaced).toEqual([]);
  });

  test("tells the listeners after one that throws, and surfaces the first fault once", () => {
    const surfaced = surfacedFaults();
    const first = new Error("the first listener broke");
    const after = vi.fn();

    expect(() => {
      notifyListeners([
        () => {
          throw first;
        },
        () => {
          throw new Error("the second listener broke too");
        },
        after,
      ]);
    }).not.toThrow();

    expect(after).toHaveBeenCalledTimes(1);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(first);
  });

  test("tells the listeners held when the round starts, whatever one does to the set", () => {
    surfacedFaults();
    const listeners = new Set<() => void>();
    const late = vi.fn();
    const detached = vi.fn();

    listeners.add(() => {
      listeners.add(late);
      listeners.delete(detached);
    });
    listeners.add(detached);

    notifyListeners(listeners);

    expect(detached).toHaveBeenCalledTimes(1);
    expect(late).not.toHaveBeenCalled();
  });

  test("tells nobody and surfaces nothing over an empty set", () => {
    const surfaced = surfacedFaults();

    notifyListeners(new Set<() => void>());

    expect(surfaced).toEqual([]);
  });
});

describe("the rule's one home", () => {
  /**
   * The engines that queue a microtask or swallow a listener's fault themselves where they will
   * call this module. Each entry leaves in the change that makes its engine read the rule, and no
   * entry is ever added: a new engine imports it. An entry whose engine reads the rule, or tells
   * no listener itself, fails its own case.
   */
  const AWAITING_THE_RULE: readonly string[] = [];

  /** The engines that tell their listeners themselves and import no rule. */
  const enginesWithoutTheRule = (modules: readonly string[] = engineModules()): string[] =>
    modules.filter((path) => {
      const read = readEngine(path, readFileSync(join(SOURCE_ROOT, path), "utf8"));

      return read.tellsListenersItself && !read.readsTheRule;
    });

  test("every listed engine still tells its listeners without it, so the list only shrinks", () => {
    const without = enginesWithoutTheRule();

    expect(AWAITING_THE_RULE.filter((path) => !without.includes(path))).toEqual([]);
  });

  test("no engine past the listed ones tells its listeners without it", () => {
    const modules = engineModules();
    const without = enginesWithoutTheRule(modules);

    // Positive controls: the walk reads the engines, the registry is one that reads the rule,
    // and the reader sees a loop and a microtask where a module writes them and not in prose.
    expect(modules.length).toBeGreaterThan(5);
    expect(
      readEngine(
        "plugins/engines/studioPlugin.ts",
        readFileSync(join(SOURCE_ROOT, "plugins/engines/studioPlugin.ts"), "utf8"),
      ),
    ).toEqual({ readsTheRule: true, tellsListenersItself: false });
    expect(
      readEngine("probe.ts", "for (const listener of [...this.listeners]) {\n  listener();\n}\n"),
    ).toEqual({ readsTheRule: false, tellsListenersItself: true });
    expect(readEngine("probe.ts", "queueMicrotask(() => {});\n").tellsListenersItself).toBe(true);
    expect(
      readEngine(
        "probe.ts",
        "// for (const listener of this.listeners) is the rule's, and so is queueMicrotask\n",
      ),
    ).toEqual({ readsTheRule: false, tellsListenersItself: false });

    expect(without.filter((path) => !AWAITING_THE_RULE.includes(path))).toEqual([]);
  });
});
