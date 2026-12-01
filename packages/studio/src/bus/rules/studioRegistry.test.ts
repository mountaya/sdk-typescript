import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { MountayaElementsError } from "@mountaya/elements/errors";

import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../contracts/shared.js";
import {
  type StudioToolOutputs,
  studioToolContracts,
  type ToolOutputSchemaOf,
  type ToolOutputsOf,
} from "../contracts/studioTools.js";
import { ToolBus } from "./bus.js";
import {
  type ContractToolHandler,
  registerStudioTools,
  type StudioHandlerDefinition,
  type StudioHandlers,
  type StudioToolHandler,
  studioRegistry,
} from "./studioRegistry.js";
import type { Tool, ToolBusContext, ToolCapability, ToolFailure, ToolResult } from "./types.js";

/**
 * The helper exists for one reason: a consumer writes handlers and nothing else.
 *
 * So the assertions are about what a consumer does NOT have to write. Each one below fails if
 * a field starts needing to be supplied at the call site (the name a second time, the schema,
 * the capability), because that is the moment the helper stops earning its place.
 */

interface TestContext extends ToolBusContext {
  readonly renamed: string[];
}

const ctx = (capabilities: readonly ToolCapability[]): TestContext => ({
  capabilities: new Set(capabilities),
  renamed: [],
});

describe("studioRegistry", () => {
  it("fills the name, schema, capability and description from the contract", () => {
    const registry = studioRegistry<TestContext>()({
      "studio.itinerary.segment.rename": () => ({ ok: true, summary: "renamed" }),
    });

    const tool = registry["studio.itinerary.segment.rename"];
    const contract = studioToolContracts["studio.itinerary.segment.rename"];

    // The name is written once, as the key. `defineRegistry` pins key-to-name at the type
    // level; here the runtime value has to carry it too, because the bus registers by it.
    expect(tool.name).toBe("studio.itinerary.segment.rename");
    // IS the contract's schema, not an equal one: a copy would parse the same today and
    // diverge the first time the contract's bound moved.
    expect(tool.input).toBe(contract.input);
    expect(tool.capability).toBe(contract.capability);
    expect(tool.description).toBe(contract.description);
  });

  it("registers on the bus and parses through the contract's own schema", async () => {
    const seen: unknown[] = [];
    const bus = new ToolBus<TestContext>();

    registerStudioTools(bus, {
      "studio.itinerary.segment.rename": (_context, input) => {
        // The parameter is the PARSED input, inferred from the schema beside the key. If
        // this were `unknown` the destructuring below would not compile, which is the
        // ergonomic claim under test.
        seen.push({ name: input.name, segmentId: input.segmentId });

        return { ok: true, summary: `renamed ${input.segmentId}` };
      },
    });

    const result = await bus.dispatchUnsafe(ctx(["editor"]), "studio.itinerary.segment.rename", {
      itineraryId: "it-1",
      name: "  Col du Galibier  ",
      segmentId: "seg-1",
    });

    expect(result).toMatchObject({ ok: true, summary: "renamed seg-1" });
    // The trim is the contract's, and it ran, which is what "the handler never re-parses"
    // means in practice.
    expect(seen).toEqual([{ name: "Col du Galibier", segmentId: "seg-1" }]);
  });

  it("refuses input the contract rejects, before the handler runs", async () => {
    let called = false;
    const bus = new ToolBus<TestContext>();

    registerStudioTools(bus, {
      "studio.itinerary.segment.rename": () => {
        called = true;

        return { ok: true, summary: "renamed" };
      },
    });

    const result = await bus.dispatchUnsafe(ctx(["editor"]), "studio.itinerary.segment.rename", {
      itineraryId: "it-1",
      name: "",
      segmentId: "seg-1",
    });

    expect(result).toMatchObject({ code: "invalid-input", ok: false });
    expect(called, "the handler ran on input the contract rejects").toBe(false);
  });

  it("carries the contract's capability into the gate", async () => {
    const bus = new ToolBus<TestContext>();

    registerStudioTools(bus, {
      "studio.itinerary.segment.rename": () => ({ ok: true, summary: "renamed" }),
    });

    // `editor` is what the contract declares; a context holding only `authenticated` is
    // refused. Asserted because the capability is a field the consumer never writes, so
    // nothing at their call site would say it had gone missing.
    expect(
      await bus.dispatchUnsafe(ctx(["authenticated"]), "studio.itinerary.segment.rename", {
        itineraryId: "it-1",
        name: "Col du Galibier",
        segmentId: "seg-1",
      }),
    ).toMatchObject({ code: "capability-denied", ok: false });
  });

  it("takes a partial map, and leaves the rest to the bus's own refusal", async () => {
    const bus = new ToolBus<TestContext>();

    registerStudioTools(bus, {
      "studio.map.zoomIn": () => ({ ok: true, summary: "zoomed" }),
    });

    // One handler, one tool. A surface that mounts a zoom control and nothing else implements
    // one verb; the rest answer with the bus's `unknown-tool`, which is a truer answer than a
    // stub returning success for something that did not happen.
    //
    // `embedding` rather than `authenticated`, because zooming a map is what an anonymous iframe
    // visitor does and the contract says so. A session is not what gates a camera.
    expect(await bus.dispatchUnsafe(ctx(["embedding"]), "studio.map.zoomIn", {})).toMatchObject({
      ok: true,
    });
    expect(
      await bus.dispatchUnsafe(ctx(["editor"]), "studio.itinerary.segment.rename", {}),
    ).toMatchObject({ code: "unknown-tool", ok: false });
  });

  it("skips a name explicitly set to undefined", () => {
    // The shape a conditional handler map takes: `{ "studio.map.zoomIn": canZoom ? fn :
    // undefined }`. The key IS present, so a loop that only checked `in` would register a
    // tool with no handler and fail at dispatch with a TypeError rather than a refusal.
    const registry = studioRegistry<TestContext>()({
      "studio.map.zoomIn": undefined,
      "studio.map.zoomOut": () => ({ ok: true, summary: "zoomed" }),
    });

    expect(Object.keys(registry)).toEqual(["studio.map.zoomOut"]);
  });

  it("carries a definition's precondition onto the tool, typed by the contract's input", async () => {
    const asked: string[] = [];
    const bus = new ToolBus<TestContext>();

    const registry = registerStudioTools(bus, {
      "studio.itinerary.segment.rename": {
        handler: () => ({ ok: true, summary: "renamed" }),
        // The parameter is the contract's PARSED input, as the handler's is: reading `name` off
        // it compiles with no annotation.
        precondition: (_context, input) =>
          input.name === "Locked"
            ? { code: "conflict", error: `${input.segmentId} keeps its name`, ok: false }
            : null,
        requiresConfirmation: true,
      },
    });
    const context: TestContext = {
      ...ctx(["editor"]),
      confirm: async (request) => {
        asked.push(request.name);

        return true;
      },
    };

    const refused = await bus.dispatchUnsafe(context, "studio.itinerary.segment.rename", {
      itineraryId: "it-1",
      name: "Locked",
      segmentId: "seg-1",
    });
    const renamed = await bus.dispatchUnsafe(context, "studio.itinerary.segment.rename", {
      itineraryId: "it-1",
      name: "Col du Galibier",
      segmentId: "seg-1",
    });

    expect(registry["studio.itinerary.segment.rename"].precondition).toBeTypeOf("function");
    expect(refused).toEqual({ code: "conflict", error: "seg-1 keeps its name", ok: false });
    expect(renamed).toMatchObject({ ok: true });
    // Asked once: the refused call raised no prompt.
    expect(asked).toEqual(["studio.itinerary.segment.rename"]);
  });

  it("types a definition's precondition as a reader that answers at once", () => {
    type Definition = StudioHandlerDefinition<TestContext, "studio.itinerary.segment.rename">;
    type Precondition = NonNullable<Definition["precondition"]>;
    type Input = z.infer<(typeof studioToolContracts)["studio.itinerary.segment.rename"]["input"]>;

    expect(holds<Parameters<Precondition>[0] extends TestContext ? true : false>(true)).toBe(true);
    expect(holds<Input extends Parameters<Precondition>[1] ? true : false>(true)).toBe(true);
    expect(holds<ReturnType<Precondition> extends ToolFailure | null ? true : false>(true)).toBe(
      true,
    );
    expect(
      holds<(() => Promise<ToolFailure | null>) extends Precondition ? true : false>(false),
    ).toBe(false);
    expect(holds<undefined extends Definition["precondition"] ? true : false>(true)).toBe(true);
  });
});

/**
 * A handler written as a named function, the form the documented override takes. It names no
 * parameter, so nothing about its own signature gives a mistyped key away.
 */
const namedHandler = () => ({ ok: true as const, summary: "done" });

/** unchecked hands a map to a builder as a caller with no type checker would: unverified. */
const unchecked = <TMap>(map: Record<string, unknown>): TMap => map as TMap;

describe("a key no studio contract names", () => {
  /**
   * RegisterAccepts is whether a handler map of type `TMap` is one the builders take: the
   * question a call site is checked against, asked of each builder's own parameter.
   */
  type RegisterAccepts<TMap extends StudioHandlers<TestContext>> = TMap extends Parameters<
    typeof registerStudioTools<TestContext, TMap>
  >[1]
    ? true
    : false;

  type RegistryAccepts<TMap extends StudioHandlers<TestContext>> = TMap extends Parameters<
    ReturnType<typeof studioRegistry<TestContext>>
  >[0]
    ? true
    : false;

  interface Valid {
    "studio.itinerary.segment.rename": StudioToolHandler<
      TestContext,
      "studio.itinerary.segment.rename"
    >;
  }

  interface Mistyped extends Valid {
    "studio.itinerary.exprot": typeof namedHandler;
  }

  it("does not compile beside a valid one", () => {
    // Without the key's own type a mistyped name beside a real one compiles: the map's own type
    // satisfies the all-optional constraint, and an inferred type parameter is not checked for
    // excess keys.
    expect(holds<RegisterAccepts<Valid>>(true)).toBe(true);
    expect(holds<RegisterAccepts<Mistyped>>(false)).toBe(false);
    expect(holds<RegistryAccepts<Valid>>(true)).toBe(true);
  });

  it("is refused at registration by name, and nothing is registered", () => {
    const bus = new ToolBus<TestContext>();
    const handlers = unchecked<StudioHandlers<TestContext>>({
      "studio.itinerary.exprot": namedHandler,
      "studio.itinerary.segment.rename": namedHandler,
    });

    const attempt = () => registerStudioTools(bus, handlers);

    // The verb the host meant to replace would keep its default handler, and a tool with no
    // schema, capability or description would sit beside it.
    expect(attempt).toThrow(MountayaElementsError);
    expect(attempt).toThrow(/registerStudioTools: .*"studio\.itinerary\.exprot"/);
    expect(bus.registered()).toEqual([]);
  });

  it("names every unknown key of one map in one refusal", () => {
    const attempt = () =>
      studioRegistry<TestContext>()(
        unchecked<StudioHandlers<TestContext>>({
          "studio.itinerary.exprot": namedHandler,
          "studio.map.zoomIm": namedHandler,
        }),
      );

    expect(attempt).toThrow(MountayaElementsError);
    expect(attempt).toThrow(/studioRegistry: .*"studio\.itinerary\.exprot", "studio\.map\.zoomIm"/);
  });

  it("is not a name every object inherits", () => {
    // `constructor` and `toString` are members of the contracts record's prototype, never tools.
    const attempt = () =>
      studioRegistry<TestContext>()(
        unchecked<StudioHandlers<TestContext>>({ constructor: namedHandler }),
      );

    expect(attempt).toThrow(/"constructor"/);
  });

  it("still skips an unknown key explicitly set to undefined", () => {
    // A conditional map leaves the key present, and a name with no handler registers nothing.
    const registry = studioRegistry<TestContext>()(
      unchecked<StudioHandlers<TestContext>>({ "studio.itinerary.exprot": undefined }),
    );

    expect(Object.keys(registry)).toEqual([]);
  });
});

describe("studioToolContracts", () => {
  it("declares a capability, a description and a schema for every tool", () => {
    // The record is hand-written, so the way it degrades is an entry added with one field
    // missing, which type-checks against nothing, because the record has no annotation (the
    // `as const` that preserves each schema's own type is incompatible with one).
    for (const [name, contract] of Object.entries(studioToolContracts)) {
      expect(contract.capability, name).toMatch(/^\w+$/);
      expect(contract.description.length, name).toBeGreaterThan(20);
      expect(typeof contract.input.parse, name).toBe("function");
    }

    expect(Object.keys(studioToolContracts).length).toBeGreaterThan(30);
  });

  it("hands every tool the output its contract states, and none where it states none", () => {
    // The testing bus checks an answer against the `output` of the TOOL it registered, so a
    // registry that dropped the member on the way from the contract would leave every stated
    // output checked by nothing. Held by identity: an equal schema is one that diverges the
    // first time the contract's moves.
    const contracts: Readonly<
      Record<string, { readonly input: unknown; readonly output?: unknown }>
    > = studioToolContracts;
    const registry: Readonly<Record<string, Tool<TestContext>>> = studioRegistry<TestContext>()(
      unchecked<StudioHandlers<TestContext>>(
        Object.fromEntries(Object.keys(contracts).map((name) => [name, namedHandler])),
      ),
    );

    expect(Object.keys(registry)).toHaveLength(Object.keys(contracts).length);
    for (const [name, contract] of Object.entries(contracts)) {
      expect(registry[name]?.output, name).toBe(contract.output);
    }
  });
});

/**
 * A contract table written for the cases below: a verb that answers an object, one that answers
 * no data and one whose contract states nothing. No studio verb's output is stated or assumed.
 */
const localContracts = {
  "local.close": {
    capability: "editor",
    description: "Closes the thing a test opened.",
    input: z.object({}),
    output: toolNoDataSchema,
  },
  "local.open": {
    capability: "editor",
    description: "Opens the thing a test names.",
    input: z.object({ id: z.string() }),
    output: z.object({ opened: z.boolean() }),
  },
  "local.silent": {
    capability: "editor",
    description: "States nothing about what it answers.",
    input: z.object({ id: z.string() }),
  },
} as const;

type LocalContracts = typeof localContracts;

/** A handler answering `TData`, written the way a host writes one. */
type Answering<TData> = (
  ctx: TestContext,
  input: { id: string },
) => { data: TData; ok: true; summary: string };

/** A handler answering a summary and no data. */
type Summarising = () => { ok: true; summary: string };

describe("a handler's answer, typed by its contract", () => {
  it("reads each verb's data off the output its contract states", () => {
    type LocalOutputs = ToolOutputsOf<LocalContracts>;

    expect(holds<Same<LocalOutputs["local.open"], { opened: boolean }>>(true)).toBe(true);
    expect(holds<Same<LocalOutputs["local.close"], undefined>>(true)).toBe(true);
    // A contract with no `output` has not said, and `unknown` is the type that says so.
    expect(holds<unknown extends LocalOutputs["local.silent"] ? true : false>(true)).toBe(true);
    expect(holds<Same<keyof LocalOutputs, keyof LocalContracts>>(true)).toBe(true);
  });

  it("does not take a handler whose data leaves its contract's output", () => {
    type OpenHandler = ContractToolHandler<TestContext, LocalContracts["local.open"]>;

    expect(holds<Answering<{ opened: boolean }> extends OpenHandler ? true : false>(true)).toBe(
      true,
    );
    expect(
      holds<
        (() => Promise<{
          data: { opened: boolean };
          ok: true;
          summary: string;
        }>) extends OpenHandler
          ? true
          : false
      >(true),
    ).toBe(true);
    // A member of another type, a member under another name, and no data at all.
    expect(holds<Answering<{ opened: string }> extends OpenHandler ? true : false>(false)).toBe(
      false,
    );
    expect(holds<Answering<{ open: boolean }> extends OpenHandler ? true : false>(false)).toBe(
      false,
    );
    expect(holds<Summarising extends OpenHandler ? true : false>(false)).toBe(false);
    // A refusal is an answer of every verb, so a guard's return passes through a handler.
    expect(holds<(() => ToolFailure) extends OpenHandler ? true : false>(true)).toBe(true);
  });

  it("takes a summary alone from a verb that states no data, and no data from it", () => {
    type CloseHandler = ContractToolHandler<TestContext, LocalContracts["local.close"]>;

    expect(holds<Summarising extends CloseHandler ? true : false>(true)).toBe(true);
    expect(holds<Answering<{ opened: boolean }> extends CloseHandler ? true : false>(false)).toBe(
      false,
    );
  });

  it("takes any answer from a verb whose contract states no output", () => {
    // What keeps a handler written for a contract that states no output compiling as it is.
    type SilentHandler = ContractToolHandler<TestContext, LocalContracts["local.silent"]>;

    expect(holds<Summarising extends SilentHandler ? true : false>(true)).toBe(true);
    expect(holds<Answering<{ anything: number }> extends SilentHandler ? true : false>(true)).toBe(
      true,
    );
    expect(holds<Same<Awaited<ReturnType<SilentHandler>>, ToolResult>>(true)).toBe(true);
  });

  it("types the tool a registry builds by the same schema", () => {
    type OpenContract = LocalContracts["local.open"];
    type OpenTool = Tool<
      TestContext,
      OpenContract["input"],
      "local.open",
      OpenContract["capability"],
      ToolOutputSchemaOf<OpenContract>
    >;

    expect(
      holds<Same<OpenTool["handler"], ContractToolHandler<TestContext, OpenContract>>>(true),
    ).toBe(true);
    expect(holds<Same<ToolOutputSchemaOf<OpenContract>, OpenContract["output"]>>(true)).toBe(true);
    // The open schema is what a bare tool carries, so the entry of a contract with no `output`
    // is typed as a tool nobody stated an output for.
    expect(
      holds<z.ZodTypeAny extends ToolOutputSchemaOf<LocalContracts["local.silent"]> ? true : false>(
        true,
      ),
    ).toBe(true);
    // And a tool typed by its output is still a tool the bus registers.
    expect(holds<OpenTool extends Tool<TestContext> ? true : false>(true)).toBe(true);
  });

  it("types every studio handler by the studio's own outputs", () => {
    // The same rule, bound to the published table: a studio handler is its contract's handler,
    // and what it answers is what `StudioToolOutputs` holds under its name.
    type Rename = "studio.itinerary.segment.rename";
    type RenameHandler = StudioToolHandler<TestContext, Rename>;

    expect(
      holds<
        Same<RenameHandler, ContractToolHandler<TestContext, (typeof studioToolContracts)[Rename]>>
      >(true),
    ).toBe(true);
    expect(
      holds<Same<Awaited<ReturnType<RenameHandler>>, ToolResult<StudioToolOutputs[Rename]>>>(true),
    ).toBe(true);
    expect(holds<Same<StudioToolOutputs, ToolOutputsOf<typeof studioToolContracts>>>(true)).toBe(
      true,
    );
  });
});
