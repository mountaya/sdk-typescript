import { expect, expectTypeOf, it, vi } from "vite-plus/test";
import { z } from "zod";

import { ToolBus } from "./bus.js";
import { isConfirmationWithheld } from "./confirmation.js";
import {
  type ToolBusContext,
  type ToolErrorCode,
  type ToolResult,
  toolErrorCodeSchema,
} from "./types.js";

it.each<ToolErrorCode>(["confirmation-denied", "confirmation-timeout"])(
  "reads a %s as a withheld confirmation",
  (code) => {
    expect(isConfirmationWithheld({ code, error: "withheld", ok: false })).toBe(true);
  },
);

it("reads the refusal of a context with no confirm seam as withheld too, since no verb ran", async () => {
  // Nobody is asked here: the bus refuses a destructive verb outright when the context carries
  // no `confirm`, and answers with the code a declined prompt gets. The predicate is written
  // against the code, so it holds for this case by construction, and this pins it to the bus.
  const bus = new ToolBus<ToolBusContext>();
  const handler = vi.fn(() => ({ ok: true as const, summary: "deleted" }));
  bus.register({
    capability: "editor",
    description: "a destructive verb",
    handler,
    input: z.object({}),
    name: "test.delete",
    requiresConfirmation: true,
  });

  const result = await bus.dispatchUnsafe({ capabilities: new Set(["editor"]) }, "test.delete", {});

  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(isConfirmationWithheld(result)).toBe(true);
  expect(handler).not.toHaveBeenCalled();
});

it("reads every other code, an uncoded refusal and a success as something else", () => {
  // Walked over the whole vocabulary rather than a sample, so a code added to it later is held
  // to the rule on the day it exists.
  const others = toolErrorCodeSchema.options.filter(
    (code) => code !== "confirmation-denied" && code !== "confirmation-timeout",
  );
  const results: ToolResult[] = [
    ...others.map((code): ToolResult => ({ code, error: code, ok: false })),
    { error: "no code", ok: false },
    { ok: true, summary: "done" },
  ];

  expect(others.length).toBeGreaterThan(10);
  for (const result of results) {
    expect(isConfirmationWithheld(result), JSON.stringify(result)).toBe(false);
  }
});

it("narrows a withheld result to a refusal carrying one of the two codes", () => {
  // The narrowing is the point of a predicate: past it, the code is one of the two and the
  // refusal's fields are in reach without a second check.
  const result: ToolResult = { code: "confirmation-timeout", error: "expired", ok: false };

  if (isConfirmationWithheld(result)) {
    expectTypeOf(result.code).toEqualTypeOf<"confirmation-denied" | "confirmation-timeout">();
    expect(result.error).toBe("expired");
  } else {
    expect.unreachable("a timed-out confirmation reads as withheld");
  }
});
