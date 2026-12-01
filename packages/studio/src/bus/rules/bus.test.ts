import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { holds } from "../../../test/typeProbes.js";
import * as busModule from "./bus.js";
import {
  ToolBus,
  type ToolBusObserve,
  type ToolBusObserveOverrides,
  type ToolDispatchEvent,
} from "./bus.js";
import type {
  ConfirmationRequest,
  Tool,
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  ToolFailure,
} from "./types.js";

/**
 * The bus's behaviour with NO host attached.
 *
 * `createStudioToolBus` builds the studio's bus with its handlers, its recognizers and its
 * reserved namespaces, and its own suite holds that bus. This one holds the case a consumer of
 * `ToolBus` alone meets: a bus given none of them. Every default below is a promise to that
 * consumer, and each one is a promise the studio's own suite would pass whether or not it held.
 */

interface TestContext extends ToolBusContext {
  readonly seen: string[];
}

const ctx = (
  capabilities: readonly ToolCapability[] = ["editor"],
  confirm?: (request: ConfirmationRequest) => Promise<boolean>,
): TestContext => ({
  capabilities: new Set(capabilities),
  confirm,
  seen: [],
});

const tool = (overrides: Partial<Tool<TestContext>> = {}): Tool<TestContext> => ({
  capability: "editor",
  description: "inline description",
  handler: () => ({ ok: true, summary: "done" }),
  input: z.object({ value: z.number() }),
  name: "test.act",
  ...overrides,
});

/**
 * unreadableError is an Error whose `message` getter throws: the one read every narration of a
 * thrown Error makes, so the one that tests whether the narration can itself reject.
 */
const unreadableError = (): Error =>
  Object.defineProperty(new Error(), "message", {
    get: () => {
      throw new Error("the message cannot be read");
    },
  });

describe("the one way a bus is built", () => {
  it("is the constructor: the module publishes no factory beside the class", () => {
    expect(Object.keys(busModule)).not.toContain("createToolBus");
    expect(new busModule.ToolBus<TestContext>()).toBeInstanceOf(busModule.ToolBus);
  });
});

describe("a bus built with no host options", () => {
  it("dispatches a valid call and returns the handler's result", async () => {
    const bus = new ToolBus<TestContext>();
    bus.register(tool());

    await expect(bus.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toEqual({
      ok: true,
      summary: "done",
    });
  });

  it("refuses a second tool under a name it holds, naming the name and how to replace it", () => {
    const bus = new ToolBus<TestContext>();
    bus.register(tool());

    expect(() => bus.register(tool())).toThrow(
      'tool already registered: test.act. Take it off with unregister("test.act"), then register the replacement.',
    );
  });

  it("refuses a second tool under a reserved segment, naming where its replacement goes", () => {
    // unregister refuses a reserved name, so the advice it gives elsewhere would fail here.
    const bus = new ToolBus<TestContext>({ reserved: ["studio"] });
    bus.register(tool({ name: "studio.act" }));

    expect(() => bus.register(tool({ name: "studio.act" }))).toThrow(
      'tool already registered: studio.act. Its "studio" segment is reserved on this bus, so unregister keeps it: hand the replacement to the handlers the bus is built with (overrideStudioHandler replaces one studio verb).',
    );
  });

  it("refuses an unregistered name rather than throwing", async () => {
    const bus = new ToolBus<TestContext>();

    const result = await bus.dispatchUnsafe(ctx(), "test.missing", {});

    expect(result).toMatchObject({ code: "unknown-tool", ok: false });
  });

  it("refuses a tool whose capability the context does not hold", async () => {
    const bus = new ToolBus<TestContext>();
    bus.register(tool({ capability: "authenticated" }));

    const result = await bus.dispatchUnsafe(ctx(["editor"]), "test.act", { value: 1 });

    expect(result).toMatchObject({ code: "capability-denied", ok: false });
  });

  it("gates on a capability this package never heard of", async () => {
    // `ToolCapability` names the studio's own grants and stays open, because the rest of a host's
    // authorization model is the host's: a surface class, what an agreement covers, a
    // membership role. The gate is a set membership over strings, so a word only the host knows
    // gates exactly like one this package defines, which is the whole reason the union has an
    // open arm, and the one property nothing else here asserts.
    const bus = new ToolBus<TestContext>();
    bus.register(tool({ capability: "kiosk" }));

    await expect(bus.dispatchUnsafe(ctx(["kiosk"]), "test.act", { value: 1 })).resolves.toEqual({
      ok: true,
      summary: "done",
    });

    expect(await bus.dispatchUnsafe(ctx(["editor"]), "test.act", { value: 1 })).toMatchObject({
      code: "capability-denied",
      ok: false,
    });
  });

  it("rejects input the schema refuses, and says what was accepted", async () => {
    const bus = new ToolBus<TestContext>();
    bus.register(tool());

    const result = await bus.dispatchUnsafe(ctx(), "test.act", { value: "1" });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("invalid-input");
      // The message re-states the accepted shape, which is the whole reason
      // describeInvalidInput exists: a caller that guessed the type can see the right one
      // without another round trip.
      expect(result.error).toContain("value");
    }
  });

  it("REFUSES a destructive tool when the context carries no confirm gate", async () => {
    // The promise that makes an absent gate safe by construction. A bus that fell through to
    // the handler here would let a read-only surface perform a destructive verb purely
    // because nobody wired a prompt.
    const bus = new ToolBus<TestContext>();
    const handler = vi.fn(() => ({ ok: true as const, summary: "deleted" }));
    bus.register(tool({ handler, requiresConfirmation: true }));

    const result = await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
    expect(handler).not.toHaveBeenCalled();
  });

  it("runs a destructive tool once the gate approves, and not when it declines", async () => {
    const bus = new ToolBus<TestContext>();
    const handler = vi.fn(() => ({ ok: true as const, summary: "deleted" }));
    bus.register(tool({ handler, requiresConfirmation: true }));

    await bus.dispatchUnsafe(
      ctx(["editor"], async () => false),
      "test.act",
      { value: 1 },
    );
    expect(handler).not.toHaveBeenCalled();

    await bus.dispatchUnsafe(
      ctx(["editor"], async () => true),
      "test.act",
      { value: 1 },
    );
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("answers confirmation-denied when the confirm gate throws, and runs nothing", async () => {
    // A gate that throws (a prompt unmounted mid-question, a host bug in the dialog) answered
    // nothing, and nothing is not consent. The dispatch still RESOLVES: a rejection here is an
    // unhandled one in a click handler and a dead run in the agent.
    const bus = new ToolBus<TestContext>();
    const handler = vi.fn(() => ({ ok: true as const, summary: "deleted" }));
    bus.register(tool({ handler, requiresConfirmation: true }));

    const rejecting = await bus.dispatchUnsafe(
      ctx(["editor"], async () => {
        throw new Error("the prompt unmounted");
      }),
      "test.act",
      { value: 1 },
    );
    const throwing = await bus.dispatchUnsafe(
      ctx(["editor"], () => {
        throw new Error("the dialog is not mounted");
      }),
      "test.act",
      { value: 1 },
    );

    expect(rejecting).toMatchObject({ code: "confirmation-denied", ok: false });
    expect(throwing).toMatchObject({ code: "confirmation-denied", ok: false });
    expect(handler).not.toHaveBeenCalled();
  });

  it("answers invalid-input when the input schema throws while parsing, and runs nothing", async () => {
    // A transform that throws, and an async refinement met by a synchronous parse, both throw
    // out of `safeParse` rather than returning a failed result. Either is the tool refusing the
    // input it was given, so the answer is the refusal a caller already branches on.
    const bus = new ToolBus<TestContext>();
    const handler = vi.fn(() => ({ ok: true as const, summary: "done" }));
    bus.register(
      tool({
        handler,
        input: z.object({ value: z.number() }).transform(() => {
          throw new Error("the value cannot be converted");
        }),
      }),
    );
    bus.register(
      tool({
        handler,
        input: z.object({ value: z.number() }).refine(async () => true),
        name: "test.async",
      }),
    );

    const transformed = await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });
    const refined = await bus.dispatchUnsafe(ctx(), "test.async", { value: 1 });

    expect(transformed).toEqual({
      code: "invalid-input",
      error: "invalid input for test.act: the value cannot be converted",
      ok: false,
    });
    expect(refined).toMatchObject({ code: "invalid-input", ok: false });
    expect(refined.ok ? "" : refined.error).toMatch(/^invalid input for test\.async: /);
    expect(handler).not.toHaveBeenCalled();
  });

  it("reports a throwing parse to its observers as the refusal it answers", async () => {
    const bus = new ToolBus<TestContext>();
    const events: unknown[] = [];
    bus.observe((event) => events.push(event));
    bus.register(
      tool({
        input: z.object({ value: z.number() }).transform(() => {
          throw new Error("no");
        }),
      }),
    );

    await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    expect(events).toEqual([
      expect.objectContaining({
        errorClass: "invalid-input",
        errorCode: "invalid-input",
        name: "test.act",
        ok: false,
      }),
    ]);
  });

  it("still resolves when a host recognizer throws while classifying a handler's throw", async () => {
    // A recognizer is host code on the error path. One that throws must not turn a refusal into
    // a rejection: the throw is classified without the host's table instead.
    const bus = new ToolBus<TestContext>({
      recognizers: [
        () => {
          throw new Error("the recognizer has a bug");
        },
      ],
    });
    bus.register(
      tool({
        handler: () => {
          throw Object.assign(new Error("not found"), { errors: [], status: 404 });
        },
      }),
    );

    const result = await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    expect(result).toMatchObject({ code: "not-found", error: "not found", ok: false });
  });

  it("still resolves when a handler throws a value that cannot be printed", async () => {
    // `String()` throws for an object with no prototype, which is the one step of classifying a
    // throw that can itself throw.
    const bus = new ToolBus<TestContext>();
    bus.register(
      tool({
        handler: () => {
          throw Object.create(null);
        },
      }),
    );

    const result = await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    expect(result).toMatchObject({ code: "internal", ok: false });
  });

  it("still resolves when a handler throws an Error whose message cannot be read", async () => {
    // Every classification of a thrown Error reads its `message`, so a getter that throws is
    // met on each fallback in turn, the last one included.
    const bus = new ToolBus<TestContext>();
    bus.register(
      tool({
        handler: () => {
          throw unreadableError();
        },
      }),
    );

    await expect(bus.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toEqual({
      code: "internal",
      error: "a value that cannot be printed",
      ok: false,
    });
  });

  it("answers a string when a handler throws an Error whose message is not a string", async () => {
    // Classifying a throw hands its `message` over as it is, so a symbol there would reach the
    // caller as `error`, where a sentence is promised and interpolating it throws.
    const bus = new ToolBus<TestContext>();
    bus.register(
      tool({
        handler: () => {
          throw Object.defineProperty(new Error(), "message", { value: Symbol("unprintable") });
        },
      }),
    );

    await expect(bus.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toEqual({
      code: "internal",
      error: "Symbol(unprintable)",
      ok: false,
    });
  });

  it("gives no detail when an envelope entry's message is not a string", async () => {
    // `detail` is the envelope's first sentence, promised as a string; a value of any other type
    // there is no sentence to show, and the status still classifies the throw.
    const bus = new ToolBus<TestContext>();
    bus.register(
      tool({
        handler: () => {
          throw Object.assign(new Error("conflict"), {
            errors: [{ code: "CONFLICT", message: Symbol("unprintable") }],
            status: 409,
          });
        },
      }),
    );

    const result = await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    expect(result).toEqual({ code: "conflict", error: "conflict", ok: false });
    expect(result.ok === false && result.detail).toBeUndefined();
  });

  it("still resolves when a transform throws an Error whose message cannot be read", async () => {
    const bus = new ToolBus<TestContext>();
    bus.register(
      tool({
        input: z.object({ value: z.number() }).transform(() => {
          throw unreadableError();
        }),
      }),
    );

    await expect(bus.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toEqual({
      code: "invalid-input",
      error: "invalid input for test.act: a value that cannot be printed",
      ok: false,
    });
  });

  it("still resolves when a transform throws an Error whose message is not a string", async () => {
    // A template literal converts what it is given, and a symbol refuses to convert, so the
    // narration prints the message rather than interpolating it.
    const bus = new ToolBus<TestContext>();
    bus.register(
      tool({
        input: z.object({ value: z.number() }).transform(() => {
          throw Object.defineProperty(new Error(), "message", { value: Symbol("unprintable") });
        }),
      }),
    );

    await expect(bus.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toEqual({
      code: "invalid-input",
      error: "invalid input for test.act: Symbol(unprintable)",
      ok: false,
    });
  });

  it("still resolves when a failed input names a path that holds a symbol", async () => {
    // A symbol key has no implicit string form, so the refusal prints it and still names the
    // member the input got wrong.
    const bus = new ToolBus<TestContext>();
    const handler = vi.fn(() => ({ ok: true as const, summary: "done" }));
    bus.register(tool({ handler, input: z.record(z.symbol(), z.number()) }));

    const result = await bus.dispatchUnsafe(ctx(), "test.act", {
      [Symbol("key")]: "not a number",
    });

    expect(result).toMatchObject({ code: "invalid-input", ok: false });
    expect(result.ok ? "" : result.error).toMatch(
      /^invalid input for test\.act: Symbol\(key\) must be number, not string/,
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it("turns a handler throw into a structured failure instead of rejecting", async () => {
    const bus = new ToolBus<TestContext>();
    bus.register(
      tool({
        handler: () => {
          throw new Error("upstream exploded");
        },
      }),
    );

    const result = await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    expect(result).toMatchObject({ code: "internal", error: "upstream exploded", ok: false });
  });

  it("classifies an API-shaped throw by its status, with no client import anywhere", async () => {
    // The classifier matches the envelope STRUCTURALLY. A consumer whose client resolves to a
    // second copy of the package would fail an `instanceof` and have every wire failure
    // degrade to "internal"; this is the assertion that says we do not do that.
    const bus = new ToolBus<TestContext>();
    bus.register(
      tool({
        handler: () => {
          throw Object.assign(new Error("not found"), {
            errors: [{ message: "No such itinerary." }],
            status: 404,
          });
        },
      }),
    );

    const result = await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    expect(result).toMatchObject({ code: "not-found", detail: "No such itinerary.", ok: false });
  });

  it("asks a host recognizer before the status table, so a domain error wins", async () => {
    class RevisionConflict extends Error {}
    const bus = new ToolBus<TestContext>({
      recognizers: [(error) => (error instanceof RevisionConflict ? "conflict" : undefined)],
    });
    bus.register(
      tool({
        handler: () => {
          // A 409 would map to "conflict" anyway; a 400 would map to "invalid-input". Using
          // 400 here is what proves the recognizer ran FIRST rather than agreeing by luck.
          throw Object.assign(new RevisionConflict("stale"), { status: 400 });
        },
      }),
    );

    const result = await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    expect(result).toMatchObject({ code: "conflict", ok: false });
  });
});

describe("what a tool refuses before it asks", () => {
  const refusal: ToolFailure = { code: "conflict", error: "the two cannot be merged", ok: false };

  it("answers the precondition's refusal, asks nothing and runs nothing", async () => {
    const bus = new ToolBus<TestContext>();
    const confirm = vi.fn(async () => true);
    const handler = vi.fn(() => ({ ok: true as const, summary: "merged" }));
    bus.register(tool({ handler, precondition: () => refusal, requiresConfirmation: true }));

    const result = await bus.dispatchUnsafe(ctx(["editor"], confirm), "test.act", { value: 1 });

    expect(result).toBe(refusal);
    expect(confirm).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("asks, then runs, once the precondition answers null", async () => {
    const bus = new ToolBus<TestContext>();
    const order: string[] = [];
    bus.register(
      tool({
        handler: () => {
          order.push("handler");

          return { ok: true, summary: "merged" };
        },
        precondition: () => {
          order.push("precondition");

          return null;
        },
        requiresConfirmation: true,
      }),
    );

    const result = await bus.dispatchUnsafe(
      ctx(["editor"], async () => {
        order.push("confirm");

        return true;
      }),
      "test.act",
      { value: 1 },
    );

    expect(result).toEqual({ ok: true, summary: "merged" });
    expect(order).toEqual(["precondition", "confirm", "handler"]);
  });

  it("hands the precondition the parsed input and the context the handler gets", async () => {
    const bus = new ToolBus<TestContext>();
    const precondition = vi.fn(() => null);
    const handler = vi.fn(() => ({ ok: true as const, summary: "done" }));
    bus.register(
      tool({
        handler,
        input: z.object({ value: z.number().default(7) }),
        precondition,
      }),
    );
    const context = ctx();

    await bus.dispatchUnsafe(context, "test.act", {});

    expect(precondition).toHaveBeenCalledTimes(1);
    expect(precondition.mock.calls[0]).toEqual([context, { value: 7 }]);
    expect(handler.mock.calls[0]).toEqual([context, { value: 7 }]);
  });

  it("holds a tool that asks nothing to its precondition as well", async () => {
    const bus = new ToolBus<TestContext>();
    const handler = vi.fn(() => ({ ok: true as const, summary: "done" }));
    bus.register(tool({ handler, precondition: () => refusal }));

    await expect(bus.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toBe(refusal);
    expect(handler).not.toHaveBeenCalled();
  });

  it("answers a precondition that throws as it answers a handler that throws", async () => {
    const bus = new ToolBus<TestContext>({
      recognizers: [
        (err) => (err instanceof Error && err.name === "ChainRefused" ? "conflict" : undefined),
      ],
    });
    const confirm = vi.fn(async () => true);
    const handler = vi.fn(() => ({ ok: true as const, summary: "merged" }));
    bus.register(
      tool({
        handler,
        precondition: () => {
          throw Object.assign(new Error("the chain refuses it"), { name: "ChainRefused" });
        },
        requiresConfirmation: true,
      }),
    );
    bus.register(
      tool({
        handler,
        name: "test.unreadable",
        precondition: () => {
          throw new Error("the store is gone");
        },
        requiresConfirmation: true,
      }),
    );

    const recognized = await bus.dispatchUnsafe(ctx(["editor"], confirm), "test.act", { value: 1 });
    const unclassified = await bus.dispatchUnsafe(ctx(["editor"], confirm), "test.unreadable", {
      value: 1,
    });

    expect(recognized).toEqual({ code: "conflict", error: "the chain refuses it", ok: false });
    expect(unclassified).toEqual({ code: "internal", error: "the store is gone", ok: false });
    expect(confirm).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("refuses an answer that is neither a refusal nor null, and still resolves", async () => {
    // A precondition answers at once: the type refuses a promise. A tool written with no type
    // checker can still hand one back, and a promise returned from the dispatch would be awaited
    // as its answer, a null or a rejection included. Each stand-in below is cast to the member it
    // is assigned to for that reason alone: it is a value the member's type refuses.
    const bus = new ToolBus<TestContext>();
    const confirm = vi.fn(async () => true);
    const handler = vi.fn(() => ({ ok: true as const, summary: "done" }));
    const waiting: unknown = () => Promise.resolve(null);
    const approving: unknown = () => ({ ok: true, summary: "fine" });
    bus.register(
      tool({
        handler,
        precondition: waiting as Tool<TestContext>["precondition"],
        requiresConfirmation: true,
      }),
    );
    bus.register(
      tool({
        handler,
        name: "test.approving",
        precondition: approving as Tool<TestContext>["precondition"],
        requiresConfirmation: true,
      }),
    );

    const asynchronous = await bus.dispatchUnsafe(ctx(["editor"], confirm), "test.act", {
      value: 1,
    });
    const approved = await bus.dispatchUnsafe(ctx(["editor"], confirm), "test.approving", {
      value: 1,
    });

    expect(asynchronous).toEqual({
      code: "internal",
      error: "the precondition of test.act answered neither a refusal nor null",
      ok: false,
    });
    expect(approved).toEqual({
      code: "internal",
      error: "the precondition of test.approving answered neither a refusal nor null",
      ok: false,
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("carries on past a precondition that answers nothing at all", async () => {
    // What a function with no `return` on its passing path answers, from a caller with no type
    // checker: nothing refused, so the verb runs. The cast is the one the case above explains.
    const bus = new ToolBus<TestContext>();
    const silent: unknown = () => undefined;
    bus.register(tool({ precondition: silent as Tool<TestContext>["precondition"] }));

    await expect(bus.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toEqual({
      ok: true,
      summary: "done",
    });
  });

  it("runs no precondition for a call an earlier gate refuses", async () => {
    const bus = new ToolBus<TestContext>();
    const precondition = vi.fn(() => refusal);
    bus.register(tool({ precondition }));
    bus.register(tool({ capability: "authenticated", name: "test.gated", precondition }));

    const invalid = await bus.dispatchUnsafe(ctx(), "test.act", { value: "1" });
    const denied = await bus.dispatchUnsafe(ctx(), "test.gated", { value: 1 });

    expect(invalid).toMatchObject({ code: "invalid-input", ok: false });
    expect(denied).toMatchObject({ code: "capability-denied", ok: false });
    expect(precondition).not.toHaveBeenCalled();
  });

  it("reports the refusal to its observers as the tool's own", async () => {
    const bus = new ToolBus<TestContext>();
    const events: ToolDispatchEvent[] = [];
    bus.observe((event) => events.push(event));
    bus.register(tool({ precondition: () => refusal, requiresConfirmation: true }));

    await bus.dispatchUnsafe(
      ctx(["editor"], async () => true),
      "test.act",
      { value: 1 },
    );

    expect(events).toEqual([
      {
        capability: "editor",
        errorClass: "handler-error",
        errorCode: "conflict",
        errorMessage: "the two cannot be merged",
        latencyMs: expect.any(Number),
        name: "test.act",
        ok: false,
      },
    ]);
  });

  it("is typed by the tool's context and parsed input, and answers at once", () => {
    const schema = z.object({ value: z.number().default(7) });
    type Precondition = NonNullable<Tool<TestContext, typeof schema>["precondition"]>;
    type Asynchronous = (ctx: TestContext, input: { value: number }) => Promise<ToolFailure | null>;

    expect(holds<Parameters<Precondition>[0] extends TestContext ? true : false>(true)).toBe(true);
    expect(holds<{ value: number } extends Parameters<Precondition>[1] ? true : false>(true)).toBe(
      true,
    );
    expect(holds<ReturnType<Precondition> extends ToolFailure | null ? true : false>(true)).toBe(
      true,
    );
    expect(holds<Asynchronous extends Precondition ? true : false>(false)).toBe(false);
    expect(holds<undefined extends Tool<TestContext>["precondition"] ? true : false>(true)).toBe(
      true,
    );
  });
});

describe("taking a tool back off the bus", () => {
  it("stops dispatching the name, and drops it from the manifest", async () => {
    // The whole reason `unregister` exists: a tool that arrived with a plugin has to be able to
    // leave with it. Without this the model keeps offering a verb whose plugin is gone, and the
    // dispatch behind it reaches a handler the host no longer wants running.
    const bus = new ToolBus<TestContext>();
    bus.register(tool());

    await expect(bus.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toMatchObject({
      ok: true,
    });

    expect(bus.unregister("test.act")).toBe(true);

    await expect(bus.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toMatchObject({
      code: "unknown-tool",
      ok: false,
    });
    expect(bus.manifest(new Set<ToolCapability>(["editor"]))).toEqual([]);
  });

  it("reports rather than throws when the name was never there", () => {
    // The opposite case from `register`'s duplicate, and the reason the two answer differently:
    // removing a name nobody holds leaves the bus in exactly the state the caller asked for.
    const bus = new ToolBus<TestContext>();

    expect(bus.unregister("test.never")).toBe(false);
  });

  it("frees the name, so the same plugin can be installed again", async () => {
    // install → uninstall → install is the lifecycle a registry drives. `register` throws on a
    // duplicate, so the second install holds only while the first one's uninstall leaves no name
    // behind.
    const bus = new ToolBus<TestContext>();

    bus.register(tool());
    bus.unregister("test.act");

    expect(() =>
      bus.register(tool({ handler: () => ({ ok: true, summary: "again" }) })),
    ).not.toThrow();
    await expect(bus.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toMatchObject({
      summary: "again",
    });
  });
});

describe("the dispatch surface a context carries", () => {
  it("carries the two dispatch methods and NOTHING else", () => {
    // The reason this exists: `ToolBusContext.bus` is typed `ToolBusDispatch`, and handing over
    // the whole class would make that narrowing a claim the runtime does not keep. Code reached
    // through a context (a chained handler, a plugin's `run`) has no business registering,
    // observing or unregistering, and cannot. `Object.keys` rather than a list of `in` checks,
    // so a member added to the object later fails this without anyone remembering to add a case.
    const bus = new ToolBus<TestContext>();

    expect(Object.keys(bus.dispatcher).sort()).toEqual(["dispatch", "dispatchUnsafe"]);
  });

  it("makes a reach for an owner's verb a TypeError at the call site", () => {
    // The DX half, and the whole point of closing the runtime path rather than only the typed
    // one: a plugin shipped as plain JavaScript that calls `ctx.bus.unregister(…)` and SUCCEEDS
    // stops the studio saving for the rest of the session with nothing anywhere saying why. It
    // throws where the mistake is.
    const bus = new ToolBus<TestContext>();
    const surface: Record<string, unknown> = { ...bus.dispatcher };

    expect(surface.unregister).toBeUndefined();
    expect(surface.register).toBeUndefined();
    expect(surface.observe).toBeUndefined();
    expect(surface.registered).toBeUndefined();
    expect(surface.manifest).toBeUndefined();
  });

  it("dispatches through to the bus it came from", () => {
    const bus = new ToolBus<TestContext>();
    bus.register(tool());

    return expect(
      bus.dispatcher.dispatchUnsafe(ctx(), "test.act", { value: 1 }),
    ).resolves.toMatchObject({ ok: true });
  });

  it("sees a tool registered AFTER it was built", () => {
    // A view of the bus rather than a copy of its registry, which is what lets a host thread it
    // into a context once at construction and register tools afterwards.
    const bus = new ToolBus<TestContext>();
    const surface = bus.dispatcher;
    bus.register(tool());

    return expect(surface.dispatchUnsafe(ctx(), "test.act", { value: 1 })).resolves.toMatchObject({
      ok: true,
    });
  });

  it("is ONE object for the life of the bus", () => {
    // A context holds it, and a fresh object per read would churn every memo keyed on `ctx.bus`.
    const bus = new ToolBus<TestContext>();

    expect(bus.dispatcher).toBe(bus.dispatcher);
  });

  it("reports a dispatch through it to the bus's own observers", () => {
    // The surface is narrower, not separate: telemetry a host registered on the bus still sees
    // every dispatch a handler or a plugin made through the context.
    const seen: string[] = [];
    const bus = new ToolBus<TestContext>();
    bus.register(tool());
    bus.observe((event) => seen.push(event.name));

    return bus.dispatcher.dispatchUnsafe(ctx(), "test.act", { value: 1 }).then(() => {
      expect(seen).toEqual(["test.act"]);
    });
  });
});

describe("the names a bus will not give back", () => {
  /** A bus holding one of the host's own verbs and one a plugin brought. */
  const withReserved = () => {
    const bus = new ToolBus<TestContext>({ reserved: ["studio", "mountaya"] });
    bus.register(tool({ name: "studio.itinerary.save" }));
    bus.register(tool({ name: "acme.strava.send" }));

    return bus;
  };

  it("refuses a name under a reserved vendor segment, and REPORTS rather than throwing", async () => {
    // What this is for is the ordinary mistake, not a hostile plugin: a plugin's cleanup
    // unregistering the wrong name takes the studio's own verb off the bus for the rest of the
    // session, and the studio simply stops saving with nothing anywhere saying why.
    const bus = withReserved();

    expect(bus.unregister("studio.itinerary.save")).toBe(false);

    await expect(
      bus.dispatchUnsafe(ctx(), "studio.itinerary.save", { value: 1 }),
    ).resolves.toMatchObject({ ok: true });
  });

  it("still gives back a name that is not under one", () => {
    // The half that keeps the guard from being a wall: a plugin's own verbs are prefixed with
    // its own id, and a plugin id may not claim a reserved segment, so an uninstall is
    // untouched by construction.
    const bus = withReserved();

    expect(bus.unregister("acme.strava.send")).toBe(true);
    expect(bus.registered().map((entry) => entry.name)).toEqual(["studio.itinerary.save"]);
  });

  it("matches the FIRST segment only", () => {
    // `acme.studio.risk` is a vendor's own business: the collision rules are all about what a
    // name STARTS with, and so is this.
    const bus = new ToolBus<TestContext>({ reserved: ["studio"] });
    bus.register(tool({ name: "acme.studio.risk" }));

    expect(bus.unregister("acme.studio.risk")).toBe(true);
  });

  it("reserves nothing when the host named nothing", () => {
    // The positive control, and the default every other bus in this suite is built with: the
    // rule is DATA the host passes, so a bus with no plugins pays nothing for it.
    const bus = new ToolBus<TestContext>();
    bus.register(tool({ name: "studio.itinerary.save" }));

    expect(bus.unregister("studio.itinerary.save")).toBe(true);
  });

  it("refuses a reserved name that was never registered, rather than reporting it absent", () => {
    // `false` either way, which is the point: the caller cannot tell a refusal from a miss, and
    // has no business acting differently on the two.
    const bus = new ToolBus<TestContext>({ reserved: ["studio"] });

    expect(bus.unregister("studio.never.registered")).toBe(false);
  });
});

describe("the manifest a bus renders with no playbook", () => {
  it("falls back to each tool's inline description", () => {
    const bus = new ToolBus<TestContext>();
    bus.register(tool());

    expect(bus.manifest(new Set<ToolCapability>(["editor"]))[0]).toMatchObject({
      description: "inline description",
      name: "test.act",
    });
  });

  it("treats every tool as mutating, because absent is not read-only", () => {
    // The safe direction, and the one worth pinning: a run that dropped a mutation's record
    // would let a model believe a change it made never happened.
    const bus = new ToolBus<TestContext>();
    bus.register(tool());

    expect(bus.manifest(new Set<ToolCapability>(["editor"]))[0]?.readOnly).toBe(false);
  });

  it("prefers a supplied playbook entry over the inline description", () => {
    const bus = new ToolBus<TestContext>({
      playbook: [{ description: "written for the model", id: "test.act", kind: "read" }],
    });
    bus.register(tool());

    expect(bus.manifest(new Set<ToolCapability>(["editor"]))[0]).toMatchObject({
      description: "written for the model",
      readOnly: true,
    });
  });
});

describe("the input schema a manifest renders", () => {
  it("describes what a caller sends: a member with a default is not required", () => {
    // Rendered on its output side, a default reads as required and a transform as an empty
    // schema, and the model is told to send a member the bus would have filled in.
    const bus = new ToolBus<TestContext>();
    bus.register(
      tool({
        input: z.object({
          isPrivate: z.boolean().default(true),
          name: z.string(),
          note: z.string().optional(),
          width: z.string().transform((value) => value.length),
        }),
      }),
    );

    const [entry] = bus.manifest(new Set<ToolCapability>(["editor"]));

    expect(entry?.inputSchema.required).toEqual(["name", "width"]);
    expect(entry?.inputSchema.properties).toEqual({
      isPrivate: { default: true, type: "boolean" },
      name: { type: "string" },
      note: { type: "string" },
      width: { type: "string" },
    });
  });

  it("still validates the call against the whole schema, defaults applied", async () => {
    const bus = new ToolBus<TestContext>();
    const handler = vi.fn(() => ({ ok: true as const, summary: "done" }));
    bus.register(tool({ handler, input: z.object({ isPrivate: z.boolean().default(true) }) }));

    await bus.dispatchUnsafe(ctx(), "test.act", {});

    expect(handler).toHaveBeenCalledWith(expect.anything(), { isPrivate: true });
  });

  it("drops the keywords a model cannot act on, at every depth", () => {
    const bus = new ToolBus<TestContext>();
    bus.register(
      tool({ input: z.object({ target: z.object({ id: z.string() }).strict() }).strict() }),
    );

    const [entry] = bus.manifest(new Set<ToolCapability>(["editor"]));

    expect(JSON.stringify(entry?.inputSchema)).not.toMatch(/\$schema|additionalProperties/);
  });

  it("tells a model the text a member takes, and never that a Date beside it takes anything", () => {
    // A member that takes a `Date` or its text is what a form and an agent share: the form hands
    // the bus a `Date`, the agent sends JSON. A `Date` has no JSON form, and rendered as the
    // schema that accepts everything it tells a model that any value is a bound.
    const bus = new ToolBus<TestContext>();
    const moment = z
      .union([z.date(), z.iso.datetime().transform((text) => new Date(text))])
      .meta({ description: "an RFC 3339 date and time" });
    bus.register(tool({ input: z.object({ from: moment, until: moment.nullable().optional() }) }));

    const [entry] = bus.manifest(new Set<ToolCapability>(["editor"]));
    const { from, until } = entry?.inputSchema.properties ?? {};

    expect(from).toMatchObject({ description: "an RFC 3339 date and time", type: "string" });
    expect(from).not.toHaveProperty("anyOf");
    expect(until).toMatchObject({
      anyOf: [{ description: "an RFC 3339 date and time", type: "string" }, { type: "null" }],
    });
    expect(JSON.stringify(entry?.inputSchema)).not.toContain("{}");
  });

  it("still takes the Date at dispatch that its manifest leaves out", async () => {
    const bus = new ToolBus<TestContext>();
    const taken: unknown[] = [];
    const moment = z.union([z.date(), z.iso.datetime().transform((text) => new Date(text))]);
    bus.register(
      tool({
        handler: (_context, input) => {
          taken.push(input);

          return { ok: true, summary: "done" };
        },
        input: z.object({ from: moment }),
      }),
    );
    const from = new Date("2026-03-07T08:00:00Z");

    await bus.dispatchUnsafe(ctx(), "test.act", { from });
    await bus.dispatchUnsafe(ctx(), "test.act", { from: "2026-03-07T08:00:00Z" });

    expect(taken).toEqual([{ from }, { from }]);
  });
});

describe("the observation half a host may hand over", () => {
  it("is satisfied by a whole bus, by a bare dispatch slice and by an observe stated as undefined", () => {
    const bus = new ToolBus<TestContext>();

    // The hosts a surface meets: one that built a bus, one that hands a dispatch slice
    // with no observation, and one that forwards an `observe` it does not hold.
    const whole: ToolBusDispatch<TestContext> & ToolBusObserveOverrides = bus;
    const slice: ToolBusDispatch<TestContext> & ToolBusObserveOverrides = bus.dispatcher;
    const forwarded: ToolBusDispatch<TestContext> & ToolBusObserveOverrides = {
      ...bus.dispatcher,
      observe: undefined,
    };

    expect(whole.observe).toBeTypeOf("function");
    expect(slice.observe).toBeUndefined();
    expect(forwarded.observe).toBeUndefined();
    expect(holds<ToolBusObserve extends ToolBusObserveOverrides ? true : false>(true)).toBe(true);
    expect(holds<undefined extends ToolBusObserveOverrides["observe"] ? true : false>(true)).toBe(
      true,
    );
  });

  it("observes through the member a host did hand over", async () => {
    const bus = new ToolBus<TestContext>();
    bus.register(tool());
    const host: ToolBusDispatch<TestContext> & ToolBusObserveOverrides = {
      ...bus.dispatcher,
      observe: (observer) => bus.observe(observer),
    };
    const names: string[] = [];

    const detach = host.observe?.((event) => names.push(event.name));
    await host.dispatchUnsafe(ctx(), "test.act", { value: 1 });
    detach?.();
    await host.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    expect(names).toEqual(["test.act"]);
  });
});

describe("an observer that throws", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Holds every task queued on a microtask, where the runtime would raise it uncaught. */
  const surfacedFaults = (): (() => void)[] => {
    const surfaced: (() => void)[] = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    return surfaced;
  };

  it("changes no dispatch, stops no observer after it, and has its fault surfaced apart", async () => {
    // A telemetry sink that fails is a defect of the program that handed it over. Thrown
    // through the bus it would read as the tool failing, and dropped it would hide the defect:
    // it reaches the program's own uncaught-error handling, on a microtask.
    const surfaced = surfacedFaults();
    const bus = new ToolBus<TestContext>();
    const fault = new Error("the telemetry sink is down");
    const after = vi.fn();
    bus.observe(() => {
      throw fault;
    });
    bus.observe(after);
    bus.register(tool());

    const result = await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    expect(result).toEqual({ ok: true, summary: "done" });
    expect(after).toHaveBeenCalledTimes(1);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  it("surfaces the first fault of a round alone, on a refusal as on a success", async () => {
    const surfaced = surfacedFaults();
    const bus = new ToolBus<TestContext>();
    const first = new Error("the first sink is down");
    bus.observe(() => {
      throw first;
    });
    bus.observe(() => {
      throw new Error("the second sink is down");
    });

    const result = await bus.dispatchUnsafe(ctx(), "test.missing", {});

    expect(result).toMatchObject({ code: "unknown-tool", ok: false });
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(first);
  });

  it("tells the observers held when the round starts, whatever one of them detaches", async () => {
    const bus = new ToolBus<TestContext>();
    const told: string[] = [];
    const detachLast: { run: () => void } = { run: () => undefined };
    bus.observe(() => {
      told.push("first");
      detachLast.run();
    });
    detachLast.run = bus.observe(() => {
      told.push("last");
    });
    bus.register(tool());

    await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });
    await bus.dispatchUnsafe(ctx(), "test.act", { value: 1 });

    // Told in the round it was detached in, and in no round after it.
    expect(told).toEqual(["first", "last", "first"]);
  });
});

describe("the class a dispatch event carries", () => {
  it("is spelled in kebab-case for every refusal the bus emits, as the error codes are", async () => {
    const bus = new ToolBus<TestContext>();
    const events: ToolDispatchEvent[] = [];
    bus.observe((event) => events.push(event));
    bus.register(tool());
    bus.register(tool({ capability: "authenticated", name: "test.gated" }));
    bus.register(tool({ name: "test.confirmed", requiresConfirmation: true }));
    bus.register(tool({ agentHidden: true, name: "test.hidden" }));
    bus.register(tool({ handler: () => ({ error: "refused", ok: false }), name: "test.refuses" }));
    bus.register(
      tool({
        handler: () => {
          throw new Error("upstream exploded");
        },
        name: "test.throws",
      }),
    );

    await bus.dispatchUnsafe(ctx(), "test.missing", { value: 1 });
    await bus.dispatchUnsafe(ctx(), "test.gated", { value: 1 });
    await bus.dispatchUnsafe(ctx(), "test.act", { value: "1" });
    await bus.dispatchUnsafe(ctx(), "test.confirmed", { value: 1 });
    await bus.dispatchFromModel(ctx(), "test.hidden", { value: 1 });
    await bus.dispatchUnsafe(ctx(), "test.refuses", { value: 1 });
    await bus.dispatchUnsafe(ctx(), "test.throws", { value: 1 });

    const classes = events.map((event) => event.errorClass);
    expect(classes).toEqual([
      "unknown-tool",
      "capability-denied",
      "invalid-input",
      "confirmation-denied",
      "agent-hidden",
      "handler-error",
      "handler-error",
    ]);
    for (const errorClass of classes) {
      expect(errorClass).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
    }
  });

  it("declares no class spelled with an underscore", () => {
    type ErrorClass = NonNullable<ToolDispatchEvent["errorClass"]>;

    expect(holds<"agent_hidden" extends ErrorClass ? true : false>(false)).toBe(false);
    expect(holds<"handler_error" extends ErrorClass ? true : false>(false)).toBe(false);
    expect(holds<"agent-hidden" | "handler-error" extends ErrorClass ? true : false>(true)).toBe(
      true,
    );
  });
});

describe("the typed dispatch of a bus left at its default inputs", () => {
  it("takes no name until the inputs are named or the registry is augmented", () => {
    // `ToolDispatchRegistry` is empty until a host augments it, so the default bus has no key
    // for the typed entry point to take. A bus whose inputs are named has its keys.
    type DefaultName = Parameters<ToolBus<TestContext>["dispatch"]>[1];
    type FreeFormName = Parameters<ToolBus<TestContext, Record<string, unknown>>["dispatch"]>[1];
    type FreeFormInput = Parameters<ToolBus<TestContext, Record<string, unknown>>["dispatch"]>[2];
    type NamedName = Parameters<
      ToolBus<TestContext, { "test.act": { value: number } }>["dispatch"]
    >[1];

    expect(holds<[DefaultName] extends [never] ? true : false>(true)).toBe(true);
    expect(holds<string extends FreeFormName ? true : false>(true)).toBe(true);
    expect(holds<unknown extends FreeFormInput ? true : false>(true)).toBe(true);
    expect(holds<"test.act" extends NamedName ? true : false>(true)).toBe(true);
    expect(holds<"test.missing" extends NamedName ? true : false>(false)).toBe(false);
  });

  it("dispatches a free-form name once its inputs are named as a record of unknowns", async () => {
    const bus = new ToolBus<TestContext, Record<string, unknown>>();
    bus.register(tool());

    await expect(bus.dispatch(ctx(), "test.act", { value: 1 })).resolves.toEqual({
      ok: true,
      summary: "done",
    });
  });
});
