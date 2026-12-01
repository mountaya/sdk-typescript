import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { holds, type Same } from "../../../test/typeProbes.js";
import { ToolBus } from "./bus.js";
import type {
  KnownToolOutput,
  StudioToolManifestEntry,
  Tool,
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  ToolFailure,
  ToolResult,
  ToolResultOf,
} from "./types.js";

/**
 * What a dispatch ANSWERS, held at the type level and at the one place it meets a value.
 *
 * Every dispatch answers a `ToolResult`, and the defect this suite stands against is a result
 * whose `data` nobody states: a reader narrows it by hand, the handler changes what it returns,
 * and the reader breaks when the studio runs. So a tool states an `output` schema, the type of
 * its data is inferred from that schema, and a dispatch by name answers it.
 *
 * Most of what follows is a conditional-type probe, because the claims are about what compiles.
 * A probe names the type it asks about, so a rename or a widened parameter fails it, where a
 * suppression comment would go on passing for any error at all on the line beneath it.
 *
 * The tools and outputs maps here are this suite's own. No studio verb's output is stated or
 * assumed: the mechanism is what is under test, and the verbs are held by the suites beside
 * their handlers.
 */

interface TestContext extends ToolBusContext {
  readonly seen: string[];
}

const ctx = (capabilities: readonly ToolCapability[] = ["editor"]): TestContext => ({
  capabilities: new Set(capabilities),
  seen: [],
});

/** What the test tools take: one answers an object, one answers no data, one states nothing. */
interface LocalInputs {
  "local.close": Record<string, never>;
  "local.open": { id: string };
  "local.silent": { id: string };
}

/**
 * What the tools that state an output answer. `local.silent` is left out, as an unstated verb is.
 */
interface LocalOutputs {
  "local.close": undefined;
  "local.open": { opened: boolean; title: string };
}

/**
 * The buses the probes ask about, declared and never built: a probe reads what `dispatch`
 * answers for one name off the bus's own method, by naming the type argument a call would infer.
 */
declare const statedBus: ToolBus<TestContext, LocalInputs, LocalOutputs>;
declare const unstatedBus: ToolBus<TestContext, LocalInputs>;
declare const looseBus: ToolBus<TestContext, Record<string, unknown>, LocalOutputs>;

const openInput = z.object({ id: z.string() });
const openOutput = z.object({ opened: z.boolean(), title: z.string() });

/** OpenTool is a tool typed by the output it states, as a registry builds one from a contract. */
type OpenTool = Tool<TestContext, typeof openInput, "local.open", "editor", typeof openOutput>;

/** The tool a typed bus is loaded with: its `output` types its handler. */
const openTool: OpenTool = {
  capability: "editor",
  description: "Opens the thing a test names.",
  handler: (_context, input) => ({
    data: { opened: true, title: `opened ${input.id}` },
    ok: true,
    summary: "opened",
  }),
  input: openInput,
  name: "local.open",
  output: openOutput,
};

describe("the shape of a result", () => {
  it("keeps `data` optional where the data is unknown or absent, as a bare result has it", () => {
    type Bare = Extract<ToolResult, { ok: true }>;
    type NoData = Extract<ToolResult<undefined>, { ok: true }>;
    type Perhaps = Extract<ToolResult<{ id: string } | undefined>, { ok: true }>;

    expect(holds<Same<Bare, { data?: unknown; ok: true; summary: string }>>(true)).toBe(true);
    expect(holds<Same<NoData, { data?: undefined; ok: true; summary: string }>>(true)).toBe(true);
    expect(
      holds<Same<Perhaps, { data?: { id: string } | undefined; ok: true; summary: string }>>(true),
    ).toBe(true);

    // An answer with no `data` member at all is each of them, which is what every handler that
    // answers a summary and nothing else returns.
    const bare: ToolResult = { ok: true, summary: "done" };
    const noData: ToolResult<undefined> = { ok: true, summary: "done" };

    expect([bare.ok, noData.ok]).toEqual([true, true]);
  });

  it("requires `data` where the data leaves `undefined` out", () => {
    type Opened = Extract<ToolResult<{ opened: boolean }>, { ok: true }>;
    type Nullable = Extract<ToolResult<{ id: string } | null>, { ok: true }>;

    expect(
      holds<Same<Opened, { data: { opened: boolean }; ok: true; summary: string }>>(true),
    ).toBe(true);
    // `null` is data: a verb that answers "nothing found" says so with a member a reader can test.
    expect(
      holds<Same<Nullable, { data: { id: string } | null; ok: true; summary: string }>>(true),
    ).toBe(true);
    // The summary alone is no answer for a verb that states data.
    expect(
      holds<{ ok: true; summary: string } extends ToolResult<{ opened: boolean }> ? true : false>(
        false,
      ),
    ).toBe(false);
  });

  it("tests a union of data as one answer, never as one result per member", () => {
    type Either = Extract<ToolResult<{ kind: "a" } | { kind: "b" }>, { ok: true }>;

    expect(
      holds<Same<Either, { data: { kind: "a" } | { kind: "b" }; ok: true; summary: string }>>(true),
    ).toBe(true);
  });

  it("carries one refusal arm under every data type", () => {
    // A guard that returns a refusal returns it from a handler of any verb.
    expect(holds<ToolFailure extends ToolResult<{ opened: boolean }> ? true : false>(true)).toBe(
      true,
    );
    expect(
      holds<Same<Extract<ToolResult<{ opened: boolean }>, { ok: false }>, ToolFailure>>(true),
    ).toBe(true);
  });

  it("takes a result of stated data wherever a bare result is taken", () => {
    // What `isConfirmationWithheld`, an observer and every `report(result: ToolResult)` rely on.
    expect(holds<ToolResult<{ opened: boolean }> extends ToolResult ? true : false>(true)).toBe(
      true,
    );
    expect(holds<ToolResult<undefined> extends ToolResult ? true : false>(true)).toBe(true);
    // The other way is the narrowing a reader has to earn.
    expect(holds<ToolResult extends ToolResult<{ opened: boolean }> ? true : false>(false)).toBe(
      false,
    );
  });
});

describe("what a typed dispatch answers", () => {
  it("answers the data of a name its outputs map holds", () => {
    type Open = Awaited<ReturnType<typeof statedBus.dispatch<"local.open">>>;
    type Close = Awaited<ReturnType<typeof statedBus.dispatch<"local.close">>>;

    expect(holds<Same<Open, ToolResult<{ opened: boolean; title: string }>>>(true)).toBe(true);
    expect(holds<Same<Close, ToolResult<undefined>>>(true)).toBe(true);
  });

  it("answers `unknown` for a name its outputs map does not hold", () => {
    // `local.silent` is a name the bus takes and its outputs do not state.
    type Silent = Awaited<ReturnType<typeof statedBus.dispatch<"local.silent">>>;

    expect(holds<Same<Silent, ToolResult>>(true)).toBe(true);
    expect(holds<Silent extends ToolResult<{ opened: boolean }> ? true : false>(false)).toBe(false);
  });

  it("answers `unknown` for every name while the outputs are left at their default", () => {
    // `ToolOutputRegistry` is empty until a host augments it, and nothing in this program does.
    type Open = Awaited<ReturnType<typeof unstatedBus.dispatch<"local.open">>>;

    expect(holds<Same<Open, ToolResult>>(true)).toBe(true);
    expect(holds<unknown extends KnownToolOutput<"local.open"> ? true : false>(true)).toBe(true);
    expect(holds<unknown extends KnownToolOutput<string> ? true : false>(true)).toBe(true);
  });

  it("answers `unknown` for a name built at run time, whatever the outputs hold", () => {
    type Literal = Awaited<ReturnType<typeof looseBus.dispatch<"local.open">>>;
    type Elsewhere = Awaited<ReturnType<typeof looseBus.dispatch<"local.elsewhere">>>;
    type Dynamic = Awaited<ReturnType<typeof looseBus.dispatch<string>>>;
    type Unsafe = Awaited<ReturnType<typeof looseBus.dispatchUnsafe>>;

    // A free-form bus still answers a literal name it knows by that verb's data.
    expect(holds<Same<Literal, ToolResult<{ opened: boolean; title: string }>>>(true)).toBe(true);
    expect(holds<Same<Elsewhere, ToolResult>>(true)).toBe(true);
    expect(holds<Same<Dynamic, ToolResult>>(true)).toBe(true);
    expect(holds<Same<Unsafe, ToolResult>>(true)).toBe(true);
    // The whole method, with no name given to it, answers as a dynamic name does.
    expect(holds<Same<Awaited<ReturnType<typeof looseBus.dispatch>>, ToolResult>>(true)).toBe(true);
  });

  it("lets a reader take a member of an object answer after `ok`, with no narrowing of its own", async () => {
    const bus = new ToolBus<TestContext, LocalInputs, LocalOutputs>();
    bus.register(openTool);

    const result = await bus.dispatch(ctx(), "local.open", { id: "it-1" });

    // `result.data.title` compiles only where `data` is a required member typed by the verb. The
    // refusal arm is the one branch a reader writes.
    const title: string = result.ok ? result.data.title : result.error;

    expect(title).toBe("opened it-1");
    expect(result.ok && result.data.opened).toBe(true);
  });

  it("reads the same typed answer through the surface a context carries", async () => {
    const bus = new ToolBus<TestContext, LocalInputs, LocalOutputs>();
    bus.register(openTool);
    const surface: ToolBusDispatch<TestContext, LocalInputs, LocalOutputs> = bus.dispatcher;

    const result = await surface.dispatch(ctx(), "local.open", { id: "it-2" });

    expect(result.ok ? result.data.title : result.error).toBe("opened it-2");
  });
});

describe("the outputs map as a way of reading a bus", () => {
  it("hands a dispatch slice that names no outputs to a slot that names them", () => {
    // A host that builds its bus with its inputs alone hands `bus.dispatcher` to a context whose
    // `bus` states the studio's outputs. The slice is the same object under either map.
    type Unstated = ToolBusDispatch<TestContext, LocalInputs>;
    type Stated = ToolBusDispatch<TestContext, LocalInputs, LocalOutputs>;

    expect(holds<Unstated extends Stated ? true : false>(true)).toBe(true);
    expect(holds<Stated extends Unstated ? true : false>(true)).toBe(true);
  });

  it("holds a hand-written dispatch to the answers a slot states", () => {
    // An object literal is compared member by member, so a double answering a bare result is no
    // dispatch slice of a bus whose verbs state data, and is one of a bus whose verbs state none.
    type BareDispatch = (ctx: TestContext, name: string, input: unknown) => Promise<ToolResult>;
    type StatedSlot = ToolBusDispatch<TestContext, LocalInputs, LocalOutputs>["dispatch"];
    type UnstatedSlot = ToolBusDispatch<TestContext, LocalInputs>["dispatch"];

    expect(holds<BareDispatch extends StatedSlot ? true : false>(false)).toBe(false);
    expect(holds<BareDispatch extends UnstatedSlot ? true : false>(true)).toBe(true);
  });

  it("takes a refusal as the answer of every name, however many data types the map states", () => {
    // A map wide enough that a refusal held inside each entry cannot be related: the compiler
    // intersects every verb's whole result for a name still to be resolved, and gives up with
    // TS2590 at the first such value of a program, naming neither type.
    type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";
    type WideName = `local.wide.${Digit}${Digit}`;
    type WideInputs = { [K in WideName]: { id: string } };
    type WideOutputs = { [K in WideName]: { readonly [P in K]: number } };
    type WideSlot = ToolBusDispatch<TestContext, WideInputs, WideOutputs>["dispatch"];
    type Refusing = (ctx: TestContext, name: string, input: unknown) => Promise<ToolFailure>;
    type PlainOk = (
      ctx: TestContext,
      name: string,
      input: unknown,
    ) => Promise<{ ok: true; summary: string }>;

    // A wrapper generic in the name hands back a refusal of its own, as written.
    const refusal: ToolFailure = { code: "internal", error: "No tool bus.", ok: false };
    const refuse = <TName extends WideName>(_name: TName): ToolResultOf<WideOutputs, TName> =>
      refusal;

    expect(refuse("local.wide.07")).toBe(refusal);
    expect(holds<Refusing extends WideSlot ? true : false>(true)).toBe(true);
    // One `ok` shape under every name is still held to each verb's data.
    expect(holds<PlainOk extends WideSlot ? true : false>(false)).toBe(false);
    // And a resolved name answers what it answered: the verb's own result, refusal included.
    expect(
      holds<
        Same<
          ToolResultOf<WideOutputs, "local.wide.07">,
          ToolResult<{ readonly "local.wide.07": number }>
        >
      >(true),
    ).toBe(true);
  });

  it("leaves the names a bus takes as strict as they are without outputs", () => {
    // The outputs map is read at the call site and compared nowhere, and the inputs map is not:
    // a bus of other names is still no bus of these.
    interface OtherInputs {
      "other.only": { id: string };
    }

    expect(
      holds<
        ToolBusDispatch<TestContext, OtherInputs> extends ToolBusDispatch<TestContext, LocalInputs>
          ? true
          : false
      >(false),
    ).toBe(false);
  });
});

describe("a tool that states an output", () => {
  it("types its handler by that output", () => {
    type OpenHandler = OpenTool["handler"];
    type Answering<TData> = () => { data: TData; ok: true; summary: string };

    expect(
      holds<Answering<{ opened: boolean; title: string }> extends OpenHandler ? true : false>(true),
    ).toBe(true);
    // A member of another type, a member left out, and no data at all each leave the schema.
    expect(
      holds<Answering<{ opened: string; title: string }> extends OpenHandler ? true : false>(false),
    ).toBe(false);
    expect(holds<Answering<{ opened: boolean }> extends OpenHandler ? true : false>(false)).toBe(
      false,
    );
    expect(
      holds<(() => { ok: true; summary: string }) extends OpenHandler ? true : false>(false),
    ).toBe(false);
    // A refusal is an answer of every verb.
    expect(holds<(() => ToolFailure) extends OpenHandler ? true : false>(true)).toBe(true);
  });

  it("is a bare tool to the bus that registers it", () => {
    // `register` takes `Tool<TCtx>`, so a tool typed by its output has to be one. A bare tool
    // answers a plain result, with or without an `output` beside it.
    expect(holds<OpenTool extends Tool<TestContext> ? true : false>(true)).toBe(true);
    expect(holds<Same<Awaited<ReturnType<Tool<TestContext>["handler"]>>, ToolResult>>(true)).toBe(
      true,
    );

    const bare: Tool<TestContext> = {
      capability: "editor",
      description: "A host's own tool, declared with no type arguments.",
      handler: () => ({ ok: true, summary: "done" }),
      input: z.object({}),
      name: "local.bare",
      output: z.object({ opened: z.boolean() }),
    };

    expect(bare.output).toBeDefined();
  });

  it("is answered as the handler returned it: the bus parses no answer", async () => {
    // The data below is outside the schema the tool states. The bus a studio runs hands it over
    // untouched, the same object, because holding an answer to its schema is the testing bus's
    // job and a parse on every dispatch is paid by every click.
    const answer: ToolResult = { data: { opened: "not a boolean" }, ok: true, summary: "opened" };
    const bus = new ToolBus<TestContext, Record<string, unknown>>();
    bus.register({
      capability: "editor",
      description: "Answers data outside its own output schema.",
      handler: () => answer,
      input: z.object({}),
      name: "local.astray",
      output: openOutput,
    });

    await expect(bus.dispatch(ctx(), "local.astray", {})).resolves.toBe(answer);
    await expect(bus.dispatchUnsafe(ctx(), "local.astray", {})).resolves.toBe(answer);
  });

  it("renders the manifest entry it renders without one", () => {
    const withoutOutput: Tool<TestContext> = {
      capability: "editor",
      description: "Opens the thing a test names.",
      handler: () => ({ ok: true, summary: "opened" }),
      input: openInput,
      name: "local.open",
    };
    const stated = new ToolBus<TestContext>();
    const unstated = new ToolBus<TestContext>();
    stated.register({ ...withoutOutput, output: openOutput });
    unstated.register(withoutOutput);

    const capabilities = new Set<ToolCapability>(["editor"]);
    const [entry] = stated.manifest(capabilities);

    expect(stated.manifest(capabilities)).toEqual(unstated.manifest(capabilities));
    // The members an entry has, spelled out: a manifest is what a model is sent on every
    // request, and a tool's output is nothing a model writes.
    expect(Object.keys(entry ?? {}).sort()).toEqual([
      "capability",
      "description",
      "inputSchema",
      "name",
      "readOnly",
      "requiresConfirmation",
    ]);
    expect(JSON.stringify(entry)).not.toContain("title");
    expect(holds<"output" extends keyof StudioToolManifestEntry ? true : false>(false)).toBe(false);
    expect(holds<"outputSchema" extends keyof StudioToolManifestEntry ? true : false>(false)).toBe(
      false,
    );
  });
});
