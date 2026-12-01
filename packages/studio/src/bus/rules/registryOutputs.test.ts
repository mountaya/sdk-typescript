import { describe, expect, it, vi } from "vite-plus/test";

import { createCheckedToolBus } from "../../testing/checkedBus.js";
import { ToolBus } from "./bus.js";
import { registerStudioTools, type StudioHandlers, studioRegistry } from "./studioRegistry.js";
import type { ToolBusContext, ToolResult } from "./types.js";

/**
 * The path a stated output travels: from a contract, through a registry, onto a bus.
 *
 * A contract states `output`, a registry builds the tool from the contract, and the testing bus
 * checks an answer against the `output` of the tool it registered. Each link is small and each
 * is silent when it breaks: a registry that left the member behind would leave every stated
 * output checked by nothing, with every suite green.
 *
 * The published table is replaced here by one of this suite's own, because the subject is the
 * path and no studio verb's output is this suite's to state. The registry reads the table it is
 * handed exactly as it reads the studio's.
 */

const local = await vi.hoisted(async () => {
  const { z } = await import("zod");

  return {
    contracts: {
      "local.open": {
        capability: "editor",
        description: "Opens the thing a test names, and says whether it did.",
        input: z.object({ id: z.string() }),
        output: z.object({ opened: z.boolean() }),
      },
      "local.silent": {
        capability: "editor",
        description: "States nothing about what it answers.",
        input: z.object({ id: z.string() }),
      },
    },
  };
});

vi.mock("../contracts/studioTools.js", () => ({ studioToolContracts: local.contracts }));

interface TestContext extends ToolBusContext {
  readonly seen: string[];
}

const ctx = (): TestContext => ({ capabilities: new Set(["editor"]), seen: [] });

/** unchecked hands a map to a builder as a caller with no type checker would: unverified. */
const unchecked = <TMap>(map: Record<string, unknown>): TMap => map as TMap;

/** handlers answers `open` from `local.open`, and data no schema describes from `local.silent`. */
const handlers = (open: ToolResult): StudioHandlers<TestContext> =>
  unchecked<StudioHandlers<TestContext>>({
    "local.open": () => open,
    "local.silent": () => ({ data: { anything: 1 }, ok: true, summary: "done" }),
  });

const inside: ToolResult = { data: { opened: true }, ok: true, summary: "opened" };
const outside: ToolResult = { data: { opened: "yes" }, ok: true, summary: "opened" };

describe("a contract's output, from the table to the bus", () => {
  it("is carried onto the tool a registry builds, the same schema", () => {
    const registry: Record<string, { output?: unknown }> = studioRegistry<TestContext>()(
      handlers(inside),
    );

    expect(registry["local.open"]?.output).toBe(local.contracts["local.open"].output);
    expect(registry["local.silent"]?.output).toBeUndefined();
  });

  it("is what the testing bus holds the registered handler's answer to", async () => {
    const bus = createCheckedToolBus<TestContext>();
    registerStudioTools(bus, handlers(outside));

    await expect(bus.dispatchUnsafe(ctx(), "local.open", { id: "it-1" })).rejects.toThrow(
      /^local\.open answered data outside its output schema: opened: /,
    );
  });

  it("passes an answer inside it, and leaves a verb that states none unchecked", async () => {
    const bus = createCheckedToolBus<TestContext>();
    registerStudioTools(bus, handlers(inside));

    await expect(bus.dispatchUnsafe(ctx(), "local.open", { id: "it-1" })).resolves.toBe(inside);
    await expect(bus.dispatchUnsafe(ctx(), "local.silent", { id: "it-1" })).resolves.toMatchObject({
      data: { anything: 1 },
      ok: true,
    });
  });

  it("is parsed by no bus a studio runs", async () => {
    const bus = new ToolBus<TestContext>();
    registerStudioTools(bus, handlers(outside));

    await expect(bus.dispatchUnsafe(ctx(), "local.open", { id: "it-1" })).resolves.toBe(outside);
  });
});
