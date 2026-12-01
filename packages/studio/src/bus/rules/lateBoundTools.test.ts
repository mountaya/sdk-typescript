import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";

import { ToolBus } from "./bus.js";
import { lateBoundTools } from "./lateBoundTools.js";
import type { Tool, ToolBusContext } from "./types.js";

/**
 * A bus holds a name for good, so a host that states another handler under one reaches it
 * through the tool the bus already holds. These cases hold what such a tool reads, and when.
 */

/** The context the tools of this suite run in: one word a handler can report back. */
interface ProbeContext extends ToolBusContext {
  readonly word: string;
}

/** probeContext is a context that holds the grant every tool of this suite is gated on. */
const probeContext = (word: string): ProbeContext => ({
  capabilities: new Set(["authenticated"]),
  word,
});

type ProbeTool = Tool<ProbeContext>;

/** probeTool builds a tool that answers `summary`, with every optional member left out. */
const probeTool = (name: string, summary: string, patch: Partial<ProbeTool> = {}): ProbeTool => ({
  capability: "authenticated",
  description: `Answers ${summary}.`,
  handler: (ctx) => ({ ok: true, summary: `${summary} ${ctx.word}` }),
  input: z.object({}),
  name,
  ...patch,
});

describe("lateBoundTools", () => {
  test("a dispatch runs the handler the entry holds when it is dispatched", async () => {
    let entry: Readonly<Record<string, ProbeTool>> = {
      "host.probe": probeTool("host.probe", "first"),
    };
    const bus = new ToolBus<ProbeContext>();
    bus.registerAll(lateBoundTools(["host.probe"], () => entry));

    await expect(bus.dispatchUnsafe(probeContext("run"), "host.probe", {})).resolves.toMatchObject({
      summary: "first run",
    });

    entry = { "host.probe": probeTool("host.probe", "second") };

    await expect(bus.dispatchUnsafe(probeContext("run"), "host.probe", {})).resolves.toMatchObject({
      summary: "second run",
    });
  });

  test("a manifest and a confirmation read the entry of the moment too", async () => {
    let entry: Readonly<Record<string, ProbeTool>> = {
      "host.probe": probeTool("host.probe", "first"),
    };
    const bus = new ToolBus<ProbeContext>();
    bus.registerAll(lateBoundTools(["host.probe"], () => entry));

    expect(bus.manifest(new Set(["authenticated"]))).toMatchObject([
      { description: "Answers first.", requiresConfirmation: false },
    ]);

    entry = {
      "host.probe": probeTool("host.probe", "second", {
        input: z.object({ id: z.string() }),
        requiresConfirmation: true,
      }),
    };

    expect(bus.manifest(new Set(["authenticated"]))).toMatchObject([
      {
        description: "Answers second.",
        inputSchema: { properties: { id: { type: "string" } } },
        requiresConfirmation: true,
      },
    ]);
    // No confirm gate stands on the context, so the policy the entry states now is what refuses.
    await expect(
      bus.dispatchUnsafe(probeContext("run"), "host.probe", { id: "a" }),
    ).resolves.toMatchObject({ code: "confirmation-denied", ok: false });
  });

  test("every member a tool states is read off the entry, and one it leaves out reads as absent", () => {
    const stated: Required<ProbeTool> = {
      agentHidden: true,
      capability: "editor",
      confirmation: { tone: "cautionary" },
      confirmationValues: () => ({ name: "a" }),
      description: "States every member.",
      handler: () => ({ ok: true, summary: "stated" }),
      input: z.object({ id: z.string() }),
      name: "host.stated",
      output: z.object({ id: z.string() }),
      precondition: () => null,
      requiresConfirmation: true,
    };
    const bare = probeTool("host.bare", "bare");
    const bound = lateBoundTools(["host.bare", "host.stated"], () => ({
      "host.bare": bare,
      "host.stated": stated,
    }));

    for (const [member, value] of Object.entries(stated)) {
      expect(bound["host.stated"], member).toHaveProperty(member, value);
    }
    for (const member of Object.keys(stated)) {
      expect(bound["host.bare"], member).toHaveProperty(member, Reflect.get(bare, member));
    }
  });

  test("a name the entries stop holding keeps the last tool it held", async () => {
    let entry: Readonly<Record<string, ProbeTool>> = {
      "host.probe": probeTool("host.probe", "first"),
    };
    const bus = new ToolBus<ProbeContext>();
    bus.registerAll(lateBoundTools(["host.probe"], () => entry));

    entry = { "host.probe": probeTool("host.probe", "second") };
    await bus.dispatchUnsafe(probeContext("run"), "host.probe", {});
    entry = {};

    await expect(bus.dispatchUnsafe(probeContext("late"), "host.probe", {})).resolves.toMatchObject(
      {
        summary: "second late",
      },
    );
  });

  test("a name the entries do not hold when the tools are built is bound to nothing", () => {
    const bound = lateBoundTools(["host.probe", "host.absent"], () => ({
      "host.probe": probeTool("host.probe", "first"),
    }));

    expect(Object.keys(bound)).toEqual(["host.probe"]);
  });

  test("the entries are read once a name when the tools are built, and again at each read", () => {
    let reads = 0;
    const entry = { "host.probe": probeTool("host.probe", "first") };
    const bound = lateBoundTools(["host.probe"], () => {
      reads += 1;

      return entry;
    });

    expect(reads).toBe(1);
    expect(bound["host.probe"]?.description).toBe("Answers first.");
    expect(reads).toBe(2);
  });
});
