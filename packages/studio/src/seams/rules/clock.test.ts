import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, test, vi } from "vitest";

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

describe("manualClock", () => {
  test("reads the instant it was advanced to", () => {
    const clock = manualClock(1_000);

    clock.advance(250);

    expect(clock.now()).toBe(1_250);
  });

  test("never runs a timer cancelled before its instant", () => {
    const clock = manualClock();
    const ran = vi.fn();

    clock.after(1_000, ran)();
    clock.advance(5_000);

    expect(ran).not.toHaveBeenCalled();
  });

  test("never runs a timer that an earlier timer of the same advance cancelled", () => {
    // A cleared timer never fires on a real timer queue, whichever task cleared it. A snapshot
    // of the due timers that is run without asking again would fire this one.
    const clock = manualClock();
    const cancelled = vi.fn();
    let cancelLater: () => void = () => undefined;

    clock.after(1_000, () => {
      cancelLater();
    });
    cancelLater = clock.after(2_000, cancelled);

    clock.advance(3_000);

    expect(cancelled).not.toHaveBeenCalled();
  });

  test("leaves a timer armed during an advance for the next one", () => {
    // What keeps a self-rescheduling hint from looping inside one advance.
    const clock = manualClock();
    const order: string[] = [];

    clock.after(1_000, () => {
      order.push("first");
      clock.after(0, () => order.push("armed inside"));
    });

    clock.advance(5_000);
    expect(order).toEqual(["first"]);

    clock.advance(0);
    expect(order).toEqual(["first", "armed inside"]);
  });

  test("cancels safely twice, and after the timer ran", () => {
    const clock = manualClock();
    const ran = vi.fn();
    const cancel = clock.after(10, ran);

    clock.advance(10);
    cancel();
    cancel();

    expect(ran).toHaveBeenCalledTimes(1);
  });
});

describe("repeatEvery", () => {
  test("runs once per interval until its cancel is called", () => {
    const clock = manualClock();
    const ran = vi.fn();
    const cancel = repeatEvery(clock, 1_000, ran);

    clock.advance(999);
    expect(ran).not.toHaveBeenCalled();

    clock.advance(1);
    clock.advance(1_000);
    clock.advance(1_000);
    expect(ran).toHaveBeenCalledTimes(3);

    cancel();
    clock.advance(10_000);
    expect(ran).toHaveBeenCalledTimes(3);
  });

  test("arms the next run after the body, so a slow body never stacks runs behind itself", () => {
    const clock = manualClock();
    const instants: number[] = [];

    repeatEvery(clock, 1_000, () => {
      instants.push(clock.now());
    });

    // One advance past several intervals runs the body once: the next run is armed by the run
    // that just ended, from the instant it ended at.
    clock.advance(3_500);
    clock.advance(1_000);

    expect(instants).toEqual([3_500, 4_500]);
  });

  test("stops when its cancel is called from inside the body", () => {
    const clock = manualClock();
    const ran = vi.fn();
    let cancel: () => void = () => undefined;

    cancel = repeatEvery(clock, 1_000, () => {
      ran();
      cancel();
    });

    clock.advance(1_000);
    clock.advance(1_000);
    clock.advance(1_000);

    expect(ran).toHaveBeenCalledTimes(1);
  });
});
