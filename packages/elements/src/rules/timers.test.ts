import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, test } from "vite-plus/test";

import { MAX_TIMER_MS } from "./timers.js";

const SOURCE_ROOT = join(import.meta.dirname, "..");

/** Every hand-written production module of the package, as a path under `src/`. */
const productionModules = (directory: string = SOURCE_ROOT): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return productionModules(path);
    }

    const isModule = entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts");
    const isTest = entry.name.endsWith(".test.ts");
    const isGenerated = entry.name.endsWith(".gen.ts");

    return isModule && !isTest && !isGenerated ? [relative(SOURCE_ROOT, path)] : [];
  });

/** A binding initialized with the ceiling, as a power, a literal or a literal with separators. */
const ceilingStated = /=\s*(?:2 \*\* 31 - 1|2147483647|2_147_483_647)\b/;

describe("MAX_TIMER_MS", () => {
  test("is the largest signed 32-bit integer", () => {
    expect(MAX_TIMER_MS).toBe(2_147_483_647);
    expect(MAX_TIMER_MS | 0).toBe(MAX_TIMER_MS);
    expect((MAX_TIMER_MS + 1) | 0).toBeLessThan(0);
  });

  test("is stated by this module alone", () => {
    // An engine that refuses a delay no timer keeps imports the ceiling. A second statement of
    // the number is a second ceiling, free to differ from this one.
    const stating = productionModules().filter((path) =>
      ceilingStated.test(readFileSync(join(SOURCE_ROOT, path), "utf8")),
    );

    expect(stating).toEqual([["rules", "timers.ts"].join(sep)]);
  });
});
