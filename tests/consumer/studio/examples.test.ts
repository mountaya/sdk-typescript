/**
 * The Node program under `examples/`, run.
 *
 * `examples/studio-node` is the first program the README of `@mountaya/studio` shows, quoted
 * byte for byte, and every other gate reads it without running it: a type-check, and a
 * comparison of its text with the README's. Neither sees what the program does. It prints two
 * outcomes and sets an exit code, and it builds the tool context a reader copies, so a context
 * that hands a handler more than the README says it does compiles and compares equal.
 *
 * The program is imported by its path, the one specifier in this directory that names a file,
 * since an example is an application and has no entry point to resolve.
 */

import { join } from "node:path";

import { expect, test, vi } from "vite-plus/test";

import { ToolBus } from "@mountaya/studio";

/** The directory the example applications live in. */
const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");

/** The `bus` member of a tool context a dispatch was handed, read without trusting its type. */
const contextBusOf = (context: unknown): object => {
  if (typeof context !== "object" || context === null || !("bus" in context)) {
    throw new Error("The dispatch was handed no tool context with a bus.");
  }

  const { bus } = context;

  if (typeof bus !== "object" || bus === null) {
    throw new Error("The tool context's bus is no object.");
  }

  return bus;
};

test("examples/studio-node hands its handlers the dispatch surface alone, prints its two outcomes and leaves the exit code as it was", async () => {
  const dispatch = vi.spyOn(ToolBus.prototype, "dispatch");
  const printed: unknown[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
    printed.push(line);
  });
  const exitCode = process.exitCode;

  try {
    await import(join(EXAMPLES, "studio-node", "src", "main.ts"));

    expect(process.exitCode).toBe(exitCode);
  } finally {
    // A program that failed set the code for its own process, which here is the suite's.
    process.exitCode = exitCode;
  }

  // A read that answers and a refusal with its code, in the order the program dispatches them.
  expect(log).toHaveBeenCalledTimes(2);
  expect(printed[0]).toMatch(/^studio\.state\.get: \S/);
  expect(printed[1]).toMatch(/^studio\.map\.zoomIn: refused with no-map \(.+\)$/);

  // The context each dispatch ran with is the one a reader copies. Its bus is what a handler
  // and a plugin reach through `ctx.bus`: the two dispatch verbs, and neither `register`,
  // `unregister` nor `observe`, in plain JavaScript as well as under the compiler.
  const buses = dispatch.mock.calls.map(([context]) => contextBusOf(context));

  expect(buses).toHaveLength(2);

  for (const bus of buses) {
    expect(Object.keys(bus).sort()).toEqual(["dispatch", "dispatchUnsafe"]);
    expect("unregister" in bus).toBe(false);
    expect("register" in bus).toBe(false);
    expect("observe" in bus).toBe(false);
  }
});
