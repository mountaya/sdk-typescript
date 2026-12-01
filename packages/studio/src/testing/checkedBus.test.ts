import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { MountayaElementsError } from "@mountaya/elements/errors";

import { toolNoDataSchema } from "../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../bus/contracts/studioTools.js";
import { ToolBus } from "../bus/rules/bus.js";
import type { ToolResult } from "../bus/rules/types.js";
import type { StudioTool, StudioToolContext } from "../viewer/rules/context.js";
import { answerFault } from "./checkedBus.js";
import { fakeStudioToolContext } from "./plugins.js";
import { emptyStudioToolBus, type FakeStudioBus, studioToolBus } from "./studio.js";

/**
 * The check the fixtures' bus runs, and the reason it is a rejection.
 *
 * A handler's return is typed by its contract's `output`, and the bus a studio runs hands it to
 * the caller unparsed. That leaves one way for an answer to leave its contract: a value whose
 * type lies, through a cast, a spread of something read off a wire, or a store that moved. No
 * compiler sees it, and a reader meets it when the studio runs.
 *
 * `studioToolBus()` and `emptyStudioToolBus()` are published for a suite to dispatch through, so
 * they are where it is caught: each `ok` answer of a tool that states an `output` is parsed with
 * that schema, and a mismatch REJECTS the dispatch. Most suites assert on a store or a spy and
 * never read the result, so an `ok: false` here would be a failure nothing fails on.
 *
 * Every tool below is this suite's own. No studio verb's output is stated or assumed.
 */

const openOutput = z.object({ opened: z.boolean(), title: z.string() });

/** The data a tool held to {@link openOutput} may answer, and one member short of it. */
const inside = { opened: true, title: "Col du Galibier" };
const outside = { opened: "yes" };

/** tool builds a studio tool answering `result`, stating `output` where one is given. */
const tool = (
  name: string,
  result: ToolResult,
  output?: z.ZodTypeAny,
  handler: StudioTool["handler"] = () => result,
): StudioTool => ({
  capability: "editor",
  description: "A test's own verb, answering what the case gives it.",
  handler,
  input: z.object({}),
  name,
  ...(output === undefined ? {} : { output }),
});

/** A context whose `bus` is the bus under test, as a studio threads it back to its handlers. */
const contextOn = (bus: FakeStudioBus): StudioToolContext => fakeStudioToolContext({ bus });

describe("answerFault", () => {
  it("raises nothing for an answer inside its schema", () => {
    expect(
      answerFault("local.open", openOutput, { data: inside, ok: true, summary: "" }),
    ).toBeNull();
  });

  it("raises nothing for a tool that states no output", () => {
    // A tool with no `output` has not said what its data is, so there is nothing to hold it to.
    expect(
      answerFault("local.open", undefined, { data: outside, ok: true, summary: "" }),
    ).toBeNull();
  });

  it("raises nothing for a refusal, which carries no data", () => {
    expect(answerFault("local.open", openOutput, { error: "refused", ok: false })).toBeNull();
  });

  it("names the tool and every issue, each by its path", () => {
    const fault = answerFault("local.open", openOutput, { data: outside, ok: true, summary: "" });

    expect(fault).toBeInstanceOf(MountayaElementsError);
    expect(fault?.message).toMatch(/^local\.open answered data outside its output schema: /);
    expect(fault?.message).toContain("opened: ");
    expect(fault?.message).toContain("title: ");
  });

  it("names the data itself where the answer left it out", () => {
    const fault = answerFault("local.open", openOutput, { ok: true, summary: "" });

    expect(fault?.message).toMatch(
      /^local\.open answered data outside its output schema: \(data\): /,
    );
  });

  it("holds a verb that states no data to answering none", () => {
    expect(
      answerFault("local.close", toolNoDataSchema, { ok: true, summary: "closed" }),
    ).toBeNull();
    expect(
      answerFault("local.close", toolNoDataSchema, { data: inside, ok: true, summary: "closed" })
        ?.message,
    ).toMatch(/^local\.close answered data outside its output schema: /);
  });

  it("raises a fault for a schema that cannot check the answer", () => {
    // An async refinement throws out of a synchronous parse. An answer that could not be checked
    // has not been held to its schema, so it does not pass.
    const unparsable = z.object({ opened: z.boolean() }).refine(async () => true);
    const fault = answerFault("local.open", unparsable, {
      data: { opened: true },
      ok: true,
      summary: "",
    });

    expect(fault?.message).toMatch(
      /^local\.open answered data its output schema could not check: /,
    );
  });
});

describe("the bus a fixture builds", () => {
  it("rejects a dispatch whose answer is outside its tool's output schema, naming the tool", async () => {
    const bus = emptyStudioToolBus();
    bus.register(tool("local.astray", { data: outside, ok: true, summary: "opened" }, openOutput));
    const ctx = contextOn(bus);

    const attempt = bus.dispatchUnsafe(ctx, "local.astray", {});

    await expect(attempt).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(attempt).rejects.toThrow(
      /^local\.astray answered data outside its output schema: .*opened: /,
    );
  });

  it("rejects through every entry point a dispatch has", async () => {
    // One override carries the check, and this is what says each way in runs through it: the
    // typed dispatch, the model's entry point, and each member of the surface a context carries.
    const bus = emptyStudioToolBus();
    bus.register(tool("local.astray", { data: outside, ok: true, summary: "opened" }, openOutput));
    const ctx = contextOn(bus);
    const fault = /^local\.astray answered data outside its output schema/;

    await expect(bus.dispatch(ctx, "local.astray", {})).rejects.toThrow(fault);
    await expect(bus.dispatchFromModel(ctx, "local.astray", {})).rejects.toThrow(fault);
    await expect(bus.dispatcher.dispatch(ctx, "local.astray", {})).rejects.toThrow(fault);
    await expect(bus.dispatcher.dispatchUnsafe(ctx, "local.astray", {})).rejects.toThrow(fault);
  });

  it("answers a dispatch whose data is inside its tool's output schema, untouched", async () => {
    const answer: ToolResult = { data: inside, ok: true, summary: "opened" };
    const bus = emptyStudioToolBus();
    bus.register(tool("local.open", answer, openOutput));

    // The same object the handler returned: the check reads the answer and replaces nothing, so
    // a suite sees what a studio's caller sees.
    await expect(bus.dispatchUnsafe(contextOn(bus), "local.open", {})).resolves.toBe(answer);
  });

  it("does not check a tool that states no output", async () => {
    const answer: ToolResult = { data: outside, ok: true, summary: "opened" };
    const bus = emptyStudioToolBus();
    bus.register(tool("local.unstated", answer));

    await expect(bus.dispatchUnsafe(contextOn(bus), "local.unstated", {})).resolves.toBe(answer);
  });

  it("does not check a refusal, whatever its tool states", async () => {
    const refusal: ToolResult = { code: "not-found", error: "no such thing", ok: false };
    const bus = emptyStudioToolBus();
    bus.register(tool("local.refuses", refusal, openOutput));

    await expect(bus.dispatchUnsafe(contextOn(bus), "local.refuses", {})).resolves.toBe(refusal);
  });

  it("still resolves every refusal the bus itself raises", async () => {
    // The check adds one way to reject and takes none of the bus's own answers away.
    const bus = emptyStudioToolBus();
    bus.register(tool("local.open", { data: inside, ok: true, summary: "opened" }, openOutput));
    const ctx = contextOn(bus);

    await expect(bus.dispatchUnsafe(ctx, "local.missing", {})).resolves.toMatchObject({
      code: "unknown-tool",
      ok: false,
    });
    await expect(bus.dispatchUnsafe(ctx, "local.open", "not an object")).resolves.toMatchObject({
      code: "invalid-input",
      ok: false,
    });
  });

  it("rejects the dispatch a faulted one was chained under, when the handler awaited it", async () => {
    // The chained dispatch rejects inside the outer handler, and the bus turns a handler's throw
    // into an `ok: false`. Left there, the mismatch would be a refusal of the OUTER verb that a
    // test asserting on a store never reads.
    const bus = emptyStudioToolBus();
    bus.register(tool("local.inner", { data: outside, ok: true, summary: "opened" }, openOutput));
    bus.register(
      tool("local.outer", { ok: true, summary: "chained" }, undefined, async (ctx) => {
        await ctx.bus?.dispatchUnsafe(ctx, "local.inner", {});

        return { ok: true, summary: "chained" };
      }),
    );

    await expect(bus.dispatchUnsafe(contextOn(bus), "local.outer", {})).rejects.toThrow(
      /^local\.inner answered data outside its output schema/,
    );
  });

  it("rejects the outer dispatch when its handler caught the chained fault and answered `ok`", async () => {
    // A handler that discards a chained result, or catches around it, would otherwise answer a
    // success over a verb that left its contract.
    const bus = emptyStudioToolBus();
    bus.register(tool("local.inner", { data: outside, ok: true, summary: "opened" }, openOutput));
    bus.register(
      tool("local.outer", { ok: true, summary: "chained" }, undefined, async (ctx) => {
        try {
          await ctx.bus?.dispatchUnsafe(ctx, "local.inner", {});
        } catch {
          // The orchestrator carries on, as one that ignores its chained result does.
        }

        return { ok: true, summary: "chained" };
      }),
    );

    await expect(bus.dispatchUnsafe(contextOn(bus), "local.outer", {})).rejects.toThrow(
      /^local\.inner answered data outside its output schema/,
    );
  });

  it("answers a chain whose every answer is inside its schema", async () => {
    const bus = emptyStudioToolBus();
    bus.register(tool("local.inner", { data: inside, ok: true, summary: "opened" }, openOutput));
    bus.register(
      tool("local.outer", { ok: true, summary: "chained" }, toolNoDataSchema, async (ctx) => {
        const inner = await ctx.bus?.dispatchUnsafe(ctx, "local.inner", {});

        return { ok: true, summary: inner?.ok ? "chained" : "refused" };
      }),
    );

    await expect(bus.dispatchUnsafe(contextOn(bus), "local.outer", {})).resolves.toEqual({
      ok: true,
      summary: "chained",
    });
  });

  it("answers the next dispatch after a fault, which belongs to the one that raised it", async () => {
    const bus = emptyStudioToolBus();
    bus.register(tool("local.astray", { data: outside, ok: true, summary: "opened" }, openOutput));
    bus.register(tool("local.open", { data: inside, ok: true, summary: "opened" }, openOutput));
    const ctx = contextOn(bus);

    await expect(bus.dispatchUnsafe(ctx, "local.astray", {})).rejects.toThrow(/local\.astray/);
    await expect(bus.dispatchUnsafe(ctx, "local.open", {})).resolves.toMatchObject({ ok: true });
  });

  it("never raises one dispatch's fault from another dispatch in flight", async () => {
    // Two dispatches over one context, as `Promise.all` in a suite runs them: the one whose
    // answer left its schema rejects, and the one still out answers as its own tool did.
    const bus = emptyStudioToolBus();
    let release: () => void = () => undefined;
    const parked = new Promise<void>((resolve) => {
      release = resolve;
    });
    bus.register(
      tool("local.slow", { data: inside, ok: true, summary: "opened" }, openOutput, async () => {
        await parked;

        return { data: inside, ok: true, summary: "opened" };
      }),
    );
    bus.register(tool("local.astray", { data: outside, ok: true, summary: "opened" }, openOutput));
    const ctx = contextOn(bus);

    const slow = bus.dispatchUnsafe(ctx, "local.slow", {});
    await expect(bus.dispatchUnsafe(ctx, "local.astray", {})).rejects.toThrow(/local\.astray/);
    release();

    await expect(slow).resolves.toMatchObject({ ok: true });
  });

  it("raises a fault chained two dispatches deep from the dispatch at the top", async () => {
    const bus = emptyStudioToolBus();
    bus.register(tool("local.inner", { data: outside, ok: true, summary: "opened" }, openOutput));
    const chain = (name: string, next: string): StudioTool =>
      tool(name, { ok: true, summary: "chained" }, undefined, async (ctx) => {
        try {
          await ctx.bus?.dispatchUnsafe(ctx, next, {});
        } catch {
          // Each level carries on, as an orchestrator that ignores its chained result does.
        }

        return { ok: true, summary: "chained" };
      });
    bus.register(chain("local.middle", "local.inner"));
    bus.register(chain("local.outer", "local.middle"));

    await expect(bus.dispatchUnsafe(contextOn(bus), "local.outer", {})).rejects.toThrow(
      /^local\.inner answered data outside its output schema/,
    );
  });

  it("raises a chained fault that settles after its parent from the next dispatch at the top", async () => {
    // A verb a handler starts and does not await, holding its rejection as the studio's
    // fire-and-forget dispatches do: its fault lands once the parent has answered.
    const bus = emptyStudioToolBus();
    let release: () => void = () => undefined;
    const parked = new Promise<void>((resolve) => {
      release = resolve;
    });
    let chained: Promise<unknown> = Promise.resolve();
    bus.register(
      tool("local.late", { data: outside, ok: true, summary: "opened" }, openOutput, async () => {
        await parked;

        return { data: outside, ok: true, summary: "opened" };
      }),
    );
    bus.register(
      tool("local.outer", { ok: true, summary: "started" }, undefined, (ctx) => {
        chained = Promise.resolve(ctx.bus?.dispatchUnsafe(ctx, "local.late", {})).catch(
          () => undefined,
        );

        return { ok: true, summary: "started" };
      }),
    );
    bus.register(tool("local.open", { data: inside, ok: true, summary: "opened" }, openOutput));
    const ctx = contextOn(bus);

    await expect(bus.dispatchUnsafe(ctx, "local.outer", {})).resolves.toMatchObject({ ok: true });
    release();
    await chained;

    await expect(bus.dispatchUnsafe(ctx, "local.open", {})).rejects.toThrow(
      /^local\.late answered data outside its output schema/,
    );
    await expect(bus.dispatchUnsafe(ctx, "local.open", {})).resolves.toMatchObject({ ok: true });
  });

  it("holds a name to the tool registered under it now", async () => {
    // A plugin's verb leaves with its plugin, and the name may come back stating something else.
    const answer: ToolResult = { data: outside, ok: true, summary: "opened" };
    const bus = emptyStudioToolBus();
    bus.register(tool("local.astray", answer, openOutput));
    bus.unregister("local.astray");
    bus.register(tool("local.astray", answer));

    await expect(bus.dispatchUnsafe(contextOn(bus), "local.astray", {})).resolves.toBe(answer);
  });

  it("is the bus the loaded fixture builds too", async () => {
    const bus = studioToolBus();
    bus.register(tool("local.astray", { data: outside, ok: true, summary: "opened" }, openOutput));

    await expect(bus.dispatchUnsafe(contextOn(bus), "local.astray", {})).rejects.toThrow(
      /^local\.astray answered data outside its output schema/,
    );
  });

  it("is not the bus a studio runs, which parses no answer", async () => {
    // The control. The same tool on the shipped bus resolves with what its handler returned.
    const answer: ToolResult = { data: outside, ok: true, summary: "opened" };
    const bus = new ToolBus<StudioToolContext, Record<string, unknown>, StudioToolOutputs>();
    bus.register(tool("local.astray", answer, openOutput));

    await expect(
      bus.dispatchUnsafe(fakeStudioToolContext({ bus }), "local.astray", {}),
    ).resolves.toBe(answer);
  });
});
