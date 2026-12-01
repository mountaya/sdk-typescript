import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";

import { ToolBus } from "./bus.js";
import type { ConfirmationRequest, Tool, ToolBusContext } from "./types.js";

/**
 * What the confirm gate is asked, and what a values resolver that fails costs the prompt.
 *
 * The resolver fills the placeholders of the prompt's sentences. It runs outside the try that
 * wraps the handler, so what a throw from it does is the bus's own decision, and the cases below
 * state it: the question is still asked, with no values.
 */

interface PromptContext extends ToolBusContext {
  /** The label the resolver reads off the context, to show it is handed one. */
  readonly label: string;
}

/** promptContext builds a context whose gate records each request and answers `approve`. */
const promptContext = (
  approve: boolean,
): { readonly asked: ConfirmationRequest[]; readonly ctx: PromptContext } => {
  const asked: ConfirmationRequest[] = [];

  return {
    asked,
    ctx: {
      capabilities: new Set(["editor"]),
      confirm: async (request) => {
        asked.push(request);

        return approve;
      },
      label: "Tour du Mont Blanc",
    },
  };
};

/** What the destructive tool takes: a count the schema fills when the caller names none. */
const deleteInput = z.object({ count: z.number().default(1) });

type DeleteTool = Tool<PromptContext, typeof deleteInput>;

/** destructiveTool builds a tool that asks before it runs and records each run in `ran`. */
const destructiveTool = (ran: number[], overrides: Partial<DeleteTool> = {}): DeleteTool => ({
  capability: "editor",
  confirmation: { confirmLabel: "confirm.delete", titleLabel: "confirm.deleteItinerary.title" },
  description: "Deletes the thing.",
  handler: (_ctx, input) => {
    ran.push(input.count);

    return { ok: true, summary: "deleted" };
  },
  input: deleteInput,
  name: "test.delete",
  requiresConfirmation: true,
  ...overrides,
});

describe("the values a confirm gate is handed", () => {
  test("a resolver that throws costs the prompt its values, and the question is still asked", async () => {
    const bus = new ToolBus<PromptContext>();
    const ran: number[] = [];
    bus.register(
      destructiveTool(ran, {
        confirmationValues: () => {
          throw new Error("the entity left the store");
        },
      }),
    );
    const { asked, ctx } = promptContext(true);

    const result = await bus.dispatchUnsafe(ctx, "test.delete", { count: 2 });

    expect(result).toEqual({ ok: true, summary: "deleted" });
    expect(ran).toEqual([2]);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.values).toBeUndefined();
    expect(asked[0]?.titleLabel).toBe("confirm.deleteItinerary.title");
  });

  test("a resolver that throws leaves a declined prompt declined: nothing runs", async () => {
    const bus = new ToolBus<PromptContext>();
    const ran: number[] = [];
    bus.register(
      destructiveTool(ran, {
        confirmationValues: () => {
          throw new Error("the entity left the store");
        },
      }),
    );
    const { asked, ctx } = promptContext(false);

    const result = await bus.dispatchUnsafe(ctx, "test.delete", {});

    expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
    expect(asked).toHaveLength(1);
    expect(ran).toEqual([]);
  });

  test("the resolver reads the context and the input as the schema parsed it, defaults filled", async () => {
    const bus = new ToolBus<PromptContext>();
    const read: z.infer<typeof deleteInput>[] = [];
    bus.register(
      destructiveTool([], {
        confirmationValues: (context, input) => {
          read.push(input);

          return { count: 3, name: context.label };
        },
      }),
    );
    const { asked, ctx } = promptContext(true);

    await bus.dispatchUnsafe(ctx, "test.delete", {});

    expect(read).toEqual([{ count: 1 }]);
    expect(asked[0]?.values).toEqual({ count: 3, name: "Tour du Mont Blanc" });
    expect(asked[0]?.input).toEqual({ count: 1 });
  });

  test("a tool that states no resolver asks with no values", async () => {
    const bus = new ToolBus<PromptContext>();
    bus.register(destructiveTool([]));
    const { asked, ctx } = promptContext(true);

    await bus.dispatchUnsafe(ctx, "test.delete", {});

    expect(asked).toHaveLength(1);
    expect(asked[0]?.values).toBeUndefined();
  });

  test("no resolver runs for a call refused before the question: an input the schema refuses, a context with no gate", async () => {
    const bus = new ToolBus<PromptContext>();
    let resolved = 0;
    bus.register(
      destructiveTool([], {
        confirmationValues: () => {
          resolved += 1;

          return {};
        },
      }),
    );
    const { asked, ctx } = promptContext(true);

    const invalid = await bus.dispatchUnsafe(ctx, "test.delete", { count: "two" });
    const ungated = await bus.dispatchUnsafe({ ...ctx, confirm: undefined }, "test.delete", {});

    expect(invalid).toMatchObject({ code: "invalid-input", ok: false });
    expect(ungated).toMatchObject({ code: "confirmation-denied", ok: false });
    expect(asked).toEqual([]);
    expect(resolved).toBe(0);
  });
});
