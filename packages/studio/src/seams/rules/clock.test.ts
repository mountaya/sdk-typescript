import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, test } from "vite-plus/test";

import {
  manualClock as elementsManualClock,
  repeatEvery as elementsRepeatEvery,
  systemClock as elementsSystemClock,
} from "@mountaya/elements/seams";

import { systemClock } from "../index.js";
import { MAX_TIMER_MS, manualClock, repeatEvery } from "./clock.js";

const SOURCE_ROOT = join(import.meta.dirname, "..", "..");

/** Every hand-written production module of the package, as a slash-separated path under `src/`. */
const productionModules = (directory: string = SOURCE_ROOT): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return productionModules(path);
    }

    const isModule = entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts");
    const isTest = entry.name.endsWith(".test.ts");
    const isGenerated = entry.name.endsWith(".gen.ts");

    return isModule && !isTest && !isGenerated
      ? [relative(SOURCE_ROOT, path).split(sep).join("/")]
      : [];
  });

/** A binding initialized with the ceiling, as a power, a literal or a literal with separators. */
const ceilingStated = /=\s*(?:2 \*\* 31 - 1|2147483647|2_147_483_647)\b/;

/** The production modules that state the ceiling, the clock seam's own among them. */
const modulesStatingTheCeiling = (): string[] =>
  productionModules().filter((path) =>
    ceilingStated.test(readFileSync(join(SOURCE_ROOT, path), "utf8")),
  );

/**
 * The engines that state the ceiling themselves where they will import it. Each entry leaves in
 * the change that makes its engine read {@link MAX_TIMER_MS}, and no entry is ever added: a new
 * engine imports the constant. An entry whose engine states no ceiling fails its own case.
 */
const AWAITING_IMPORT: readonly string[] = [];

describe("MAX_TIMER_MS", () => {
  test("is the largest signed 32-bit integer", () => {
    expect(MAX_TIMER_MS).toBe(2_147_483_647);
    expect(MAX_TIMER_MS | 0).toBe(MAX_TIMER_MS);
    expect((MAX_TIMER_MS + 1) | 0).toBeLessThan(0);
  });

  test("is stated beside the clock seam, and elsewhere by no module but the listed engines", () => {
    // A second statement of the number is a second ceiling, free to differ from this one.
    const stating = modulesStatingTheCeiling();

    expect(stating).toContain("seams/rules/clock.ts");
    expect(
      stating.filter((path) => path !== "seams/rules/clock.ts" && !AWAITING_IMPORT.includes(path)),
    ).toEqual([]);
  });

  test("is still stated by every listed engine, so the list only shrinks", () => {
    const stating = modulesStatingTheCeiling();

    expect(AWAITING_IMPORT.filter((path) => !stating.includes(path))).toEqual([]);
  });
});

describe("the clock seam", () => {
  test("is the elements' own, so a host hands one clock to the studio and to the elements", () => {
    expect(manualClock).toBe(elementsManualClock);
    expect(repeatEvery).toBe(elementsRepeatEvery);
    expect(systemClock).toBe(elementsSystemClock);
  });
});
