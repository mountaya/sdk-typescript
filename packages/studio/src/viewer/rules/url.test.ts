import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, test, vi } from "vite-plus/test";

import { inertStudioUrlSeam, type MirroredSearch, type StudioUrlSeam } from "./url.js";

/**
 * The URL seam's absence, and the rule its shape is held to: a package that names no framework
 * declares no member a host can only answer with a hook.
 */

const SOURCE_ROOT = join(import.meta.dirname, "..", "..");

/** Every hand-written production module of the package, as a slash-separated path under `src/`. */
const productionModules = (directory: string = SOURCE_ROOT): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return productionModules(path);
    }

    const key = relative(SOURCE_ROOT, path).split(sep).join("/");

    return /\.ts$/.test(key) && !/\.(?:test|gen)\.ts$/.test(key) ? [key] : [];
  });

/**
 * Every member of an interface or an object type whose name is a hook's, `use` followed by a
 * capital, as `path Owner.member`. Read through the parser, so a comment that names a hook is
 * prose and never a finding.
 */
const hookShapedMembers = (path: string, text: string): string[] => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  const found: string[] = [];

  const visit = (node: ts.Node, owner: string): void => {
    const named =
      ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) ? node.name.text : owner;

    if (
      (ts.isPropertySignature(node) || ts.isMethodSignature(node)) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
      /^use[A-Z]/.test(node.name.text)
    ) {
      found.push(`${path} ${named}.${node.name.text}`);
    }

    ts.forEachChild(node, (child) => visit(child, named));
  };

  visit(source, "");

  return found;
};

describe("inertStudioUrlSeam", () => {
  test("reads an empty slice, and the same object on every read", () => {
    expect(inertStudioUrlSeam.readOnce()).toEqual({});
    expect(inertStudioUrlSeam.read()).toBe(inertStudioUrlSeam.read());
    expect(inertStudioUrlSeam.read()).toBe(inertStudioUrlSeam.readOnce());
  });

  test("takes a subscriber it never tells, and hands back a release that may run twice", () => {
    const listener = vi.fn();
    const release = inertStudioUrlSeam.subscribe(listener);

    // A write is dropped, so the slice never changes and there is nothing to tell.
    inertStudioUrlSeam.write({ terrain: "winter" });
    release();
    release();

    expect(listener).not.toHaveBeenCalled();
    expect(inertStudioUrlSeam.read()).toEqual({});
  });

  test("drops a write, and answers nothing to wait on", () => {
    expect(inertStudioUrlSeam.write({ itinerary_id: "itin-1" }, { hash: "#view" })).toBeUndefined();
    expect(inertStudioUrlSeam.readOnce()).toEqual({});
  });
});

describe("a seam a host with no framework can answer", () => {
  test("a store of its own answers the read and the subscription, and a subscriber reads what a write left", () => {
    // What a host with no router writes: the slice in a variable, a set of listeners, and a
    // write that replaces the one and tells the other. No hook, so a port answers it too.
    let slice: MirroredSearch = {};
    const listeners = new Set<() => void>();
    const seam: StudioUrlSeam = {
      read: () => slice,
      readOnce: () => slice,
      subscribe: (listener) => {
        listeners.add(listener);

        return () => {
          listeners.delete(listener);
        };
      },
      write: (patch) => {
        slice = { ...slice, ...patch };
        for (const listener of listeners) {
          listener();
        }
      },
    };
    const seen: MirroredSearch[] = [];
    const release = seam.subscribe(() => seen.push(seam.read()));

    void seam.write({ terrain: "winter" });
    release();
    void seam.write({ terrain: "topo" });

    expect(seen).toEqual([{ terrain: "winter" }]);
    // Between two changes the read is one object, which is what a subscriber compares by.
    expect(seam.read()).toBe(seam.read());
  });
});

describe("no member of a framework-free type is shaped as a hook", () => {
  /** Every hook-shaped member the package's production modules declare. */
  const declared = (): string[] =>
    productionModules().flatMap((path) =>
      hookShapedMembers(path, readFileSync(join(SOURCE_ROOT, path), "utf8")),
    );

  test("the reader sees a hook-shaped member where a type declares one, and not in prose", () => {
    expect(
      hookShapedMembers("probe.ts", "export interface Seam {\n  useSlice: () => number;\n}\n"),
    ).toEqual(["probe.ts Seam.useSlice"]);
    expect(
      hookShapedMembers("probe.ts", "export type Seam = { useSlice(): number; used: boolean };\n"),
    ).toEqual(["probe.ts Seam.useSlice"]);
    expect(
      hookShapedMembers(
        "probe.ts",
        "/** useSlice is a hook. */\nexport interface Seam {\n  user: string;\n  reuse: boolean;\n}\n",
      ),
    ).toEqual([]);
    expect(productionModules().length).toBeGreaterThan(100);
  });

  test("no type declares a hook-shaped member: a seam a port answers is a read and a subscription", () => {
    expect(declared()).toEqual([]);
  });
});
