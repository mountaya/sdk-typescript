import type { z } from "zod";

import { MountayaElementsError } from "@mountaya/elements/errors";

import {
  type StudioToolName,
  studioToolContracts,
  type ToolOutputOf,
  type ToolOutputSchemaOf,
} from "../contracts/studioTools.js";
import type {
  ConfirmationValues,
  Tool,
  ToolBusContext,
  ToolConfirmation,
  ToolFailure,
  ToolResult,
} from "./types.js";

/**
 * Composing a studio, by writing handlers and nothing else.
 *
 * A tool is a contract and a handler. The contract (the name, the input and output schemas, the
 * capability) is the same for everyone who mounts `@mountaya/studio-react`'s surfaces, because
 * the surfaces are what dispatch the name, so a consumer restating it is transcribing a
 * contract, and every transcription is a place to get it wrong.
 *
 * {@link registerStudioTools} supplies the contract from {@link studioToolContracts} and asks
 * for the handler. The tool name is written ONCE, as the key, and the handler's input parameter
 * is inferred from the schema sitting beside it.
 *
 * ```ts
 * const bus = new ToolBus<MyContext>();
 *
 * registerStudioTools(bus, {
 *   "studio.itinerary.segment.rename": (ctx, { itineraryId, name, segmentId }) =>
 *     ctx.rename(itineraryId, segmentId, name),
 *   "studio.itinerary.segment.recolor": (ctx, { color, segmentId }) =>
 *     ctx.recolor(segmentId, color),
 * });
 * ```
 *
 * Without it, each tool takes a spread, a repeated `name` that must match its key, and a schema
 * the consumer first had to find.
 */

/**
 * ContractToolHandler is the handler a contract types: the context and the contract's PARSED
 * input, in, and a result holding the data its `output` infers, out.
 *
 * Generic over the contract, so the rule that types every studio handler is one a suite holds
 * against a contract of its own.
 */
export type ContractToolHandler<TCtx, TContract extends { readonly input: z.ZodTypeAny }> = (
  ctx: TCtx,
  input: z.infer<TContract["input"]>,
) => Promise<ToolResult<ToolOutputOf<TContract>>> | ToolResult<ToolOutputOf<TContract>>;

/**
 * StudioToolHandler is what a consumer writes for one tool: the host's context and the tool's
 * PARSED input, in, and the tool's answer, out.
 *
 * The input type is read off the contract's own schema, so it is the shape after validation
 * rather than the raw payload: a handler never re-parses, and never has to know it did not
 * have to.
 *
 * The answer is read off the contract too: its `data` is what the contract's `output` infers,
 * the type `StudioToolOutputs` holds under the tool's name. A handler whose data leaves that
 * schema, or that leaves out data the schema asks for, does not compile, and that is where the
 * type of an answer is enforced: the bus parses none. A contract with no `output` leaves the
 * data `unknown`.
 */
export type StudioToolHandler<TCtx, TName extends StudioToolName> = ContractToolHandler<
  TCtx,
  (typeof studioToolContracts)[TName]
>;

/**
 * StudioHandlerDefinition is the second thing an entry may be: a handler WITH the per-tool
 * policy the contract deliberately does not carry.
 *
 * Whether deleting a segment asks first, and what a prompt says it is about to delete, is a
 * product decision rather than a property of the verb, so it cannot live in
 * {@link studioToolContracts}, which every consumer shares. It cannot live only at the bus
 * either: the studio's own defaults answer these questions, and a consumer who takes the
 * defaults should get the answers with them.
 *
 * Every member but `handler` is optional, so `{ handler }` is a definition too, and the bare
 * function form below is exactly that entry with the braces removed.
 */
export interface StudioHandlerDefinition<TCtx, TName extends StudioToolName> {
  agentHidden?: boolean | undefined;
  confirmation?: ToolConfirmation | undefined;
  confirmationValues?:
    | ((
        ctx: TCtx,
        input: z.infer<(typeof studioToolContracts)[TName]["input"]>,
      ) => ConfirmationValues)
    | undefined;
  handler: StudioToolHandler<TCtx, TName>;
  /**
   * precondition answers what the verb refuses before it asks: a {@link ToolFailure} for a call
   * the handler can already tell it refuses, or null to carry on. It is the tool's
   * {@link Tool.precondition}, typed by the contract's parsed input.
   *
   * The bus runs it after the input parses and before the confirmation, so a reader is never
   * asked to approve a call the handler then refuses. It reads state and writes nothing, it
   * answers at once, and the handler keeps every refusal stated here.
   *
   * It sits with the handler and not in the contract because it reads the state this handler
   * reads: a host that replaces the handler states its own, or none.
   *
   * @default undefined, and nothing is refused ahead of the confirmation
   */
  precondition?:
    | ((
        ctx: TCtx,
        input: z.infer<(typeof studioToolContracts)[TName]["input"]>,
      ) => ToolFailure | null)
    | undefined;
  requiresConfirmation?: boolean | undefined;
}

/**
 * StudioHandlers is a PARTIAL map from tool name to handler.
 *
 * Partial rather than complete, and that is the point rather than a leniency. A surface that
 * mounts only the elevation profile implements two tools; requiring a stub for every other tool
 * would make the shape of the registry a function of the package rather than of the surface.
 * A name with no handler is simply not registered, and the bus answers it with the
 * `unknown-tool` refusal it already has, which is a better answer than a stub returning
 * success for something that did not happen.
 *
 * An entry is either a bare handler or a {@link StudioHandlerDefinition}. The bare form is what
 * a consumer writes for the overwhelming majority of tools, and asking them to wrap every one
 * in `{ handler: … }` to reach the rare confirmable verb would tax the common case for the
 * exception. {@link build} normalises the two, so nothing downstream sees the difference.
 *
 * An entry stated as `undefined` is no handler either, and its name is not registered. That is
 * how a host whose map is spread over the published defaults takes a verb out of its studio
 * (`{ "studio.collection.manage.open": undefined }`): the verb answers `unknown-tool`, the
 * co-pilot is not offered it, and the studio's menus leave out the item that would dispatch it.
 */
export type StudioHandlers<TCtx> = {
  [K in StudioToolName]?: StudioToolHandler<TCtx, K> | StudioHandlerDefinition<TCtx, K> | undefined;
};

/**
 * UnknownToolsRefused is what a handler map's keys are held to beyond {@link StudioHandlers}:
 * every key no studio contract names is typed `never`, so a handler written under one fails to
 * compile at that key.
 *
 * The constraint alone cannot say it. A handler map is inferred as a type parameter, an
 * inferred type is not checked for excess keys, and every member of {@link StudioHandlers} is
 * optional, so a mistyped name beside a real one satisfies it: the tool the host meant to
 * replace keeps its default handler, with nothing said. Intersected with the map's own type at
 * the parameter, this turns that key into the error.
 */
type UnknownToolsRefused<THandlers> = {
  [K in Exclude<keyof THandlers, StudioToolName>]: never;
};

/**
 * StudioRegistry is what the builders below return: one entry per handler supplied, each a
 * complete {@link Tool} the bus can register.
 *
 * Each entry carries its contract's `output` schema where the contract states one, so the tool
 * a bus registers is the tool the testing bus checks an answer against.
 */
export type StudioRegistry<TCtx, THandlers extends StudioHandlers<TCtx>> = {
  [K in keyof THandlers & StudioToolName]: Tool<
    TCtx,
    (typeof studioToolContracts)[K]["input"],
    K,
    (typeof studioToolContracts)[K]["capability"],
    ToolOutputSchemaOf<(typeof studioToolContracts)[K]>
  >;
};

/**
 * StudioToolSink is the slice of a bus these builders need: somewhere to register, and a
 * context type to infer.
 *
 * Structural rather than the concrete `ToolBus`, so anything that has a `registerAll` (a bus of
 * the host's own, a recording double) takes the studio's tools as the class does. It is also the
 * reason {@link registerStudioTools} can infer `TCtx` at all: the sink carries it, so a consumer
 * names their context once when they build the bus and never again.
 */
export interface StudioToolSink<TCtx extends ToolBusContext> {
  registerAll(registry: Readonly<Record<string, Tool<TCtx>>>): void;
}

/**
 * isStudioToolName reports whether a studio contract exists under `name`. An own key of the
 * contracts record, so a name every object inherits (`constructor`, `toString`) is no tool.
 */
const isStudioToolName = (name: string): name is StudioToolName =>
  Object.hasOwn(studioToolContracts, name);

/**
 * build turns a handler map into a registry. Shared by both entry points below, which differ
 * only in how they come by `TCtx`, and which name themselves as `builder` for the refusal.
 *
 * An entry arrives as a bare handler or as a definition carrying policy beside one, and the
 * normalisation is a `typeof` rather than a `"handler" in entry` because a function is the
 * form to recognise: a definition is any object at all, so testing for the function first
 * leaves nothing to guess about the other branch.
 *
 * @throws MountayaElementsError when a handler is written under a key no studio contract
 * names. Every such key of the map is named, and nothing is built: a tool registered with no
 * schema, capability or description would answer every call with a refusal about a capability
 * it never had, while the tool the key was meant for kept its default handler.
 */
const build = (
  builder: string,
  handlers: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  // `undefined` rather than absent is the shape a conditional map takes
  // (`{ "studio.map.zoomIn": canZoom ? fn : undefined }`), and the key IS present on it, so a
  // loop that only tested membership would register a tool with no handler and fail at
  // dispatch with a TypeError instead of a refusal.
  const entries = Object.entries(handlers).filter(([, entry]) => entry !== undefined);

  const unknown = entries.flatMap(([name]) => (isStudioToolName(name) ? [] : [`"${name}"`]));
  if (unknown.length > 0) {
    throw new MountayaElementsError(
      `${builder}: no studio tool is named ${unknown.join(", ")}. A handler map is keyed by ` +
        "studio tool names: correct the key, or register a tool of your own with bus.register().",
    );
  }

  const registry: Record<string, unknown> = {};

  for (const [name, entry] of entries) {
    if (entry === undefined || !isStudioToolName(name)) {
      continue;
    }

    const definition = typeof entry === "function" ? { handler: entry } : entry;

    // The contract goes FIRST so a definition's policy lands on top of it, and `name` last so
    // neither can displace the key this entry was written under.
    registry[name] = { ...studioToolContracts[name], ...definition, name };
  }

  return registry;
};

/**
 * registerStudioTools registers a handler map on a bus, filling each tool's name, input
 * schema, capability and description from its published contract, with the `output` schema of a
 * contract that states one. It returns the registry it registered, for a caller that wants to
 * inspect what landed.
 *
 * It is the step for a bus a host built itself: `createStudioToolBus` of
 * `@mountaya/studio/handlers` builds the studio's bus and registers a map on it in one call.
 *
 * Each handler's return is typed by its contract's `output`, so a map holding a handler whose
 * data leaves that schema does not compile.
 *
 * The bus comes first because it is what makes the call inferable: `TCtx` is read off the bus
 * rather than spelled again, so a consumer names their context once (at `new ToolBus`) and
 * every handler's first parameter follows from it.
 *
 * A confirmation policy, a `confirmationValues` resolver and `agentHidden` are per-deployment
 * decisions (whether deleting a segment should ask first is a product call, not a property of
 * the verb), so the contract does not carry them and an entry may state them itself:
 *
 * ```ts
 * registerStudioTools(bus, {
 *   "studio.itinerary.segment.remove": { handler, requiresConfirmation: true },
 * });
 * ```
 *
 * The two forms mix freely in one map, which is what lets a consumer take
 * `createStudioHandlers()` and replace one entry without restating the rest.
 *
 * A key no studio contract names does not compile ({@link UnknownToolsRefused}), and a map that
 * reaches here with one anyway, from a caller with no type checker, is refused whole.
 *
 * @throws MountayaElementsError naming every key of `handlers` that is no studio tool's name,
 * before anything is registered.
 */
export const registerStudioTools = <
  TCtx extends ToolBusContext,
  const THandlers extends StudioHandlers<TCtx>,
>(
  bus: StudioToolSink<TCtx>,
  handlers: THandlers & UnknownToolsRefused<THandlers>,
): StudioRegistry<TCtx, THandlers> => {
  // The cast is at this one boundary and no further. `Object.entries` widens the key to
  // `string`, which erases the per-tool correspondence between a contract's schema and its
  // handler's parameter: the correspondence the return type states and the call site is
  // checked against. Re-deriving it inside the loop is not expressible: the relation is over
  // the whole map rather than over one iteration of it.
  const registry = build("registerStudioTools", handlers) as StudioRegistry<TCtx, THandlers>;
  bus.registerAll(registry as Readonly<Record<string, Tool<TCtx>>>);

  return registry;
};

/**
 * studioRegistry builds the same registry without a bus, for a caller that wants the record
 * itself: to merge it with hand-built tools before registering, or to assert over it.
 *
 * Curried, and the extra `()` is the price of naming the context explicitly: TypeScript fills
 * a partially-supplied type-argument list from defaults rather than by inference, so a single
 * `studioRegistry<MyContext>({ … })` would silently widen the handler map to "every tool,
 * all optional" and hand back a registry whose every entry is possibly undefined. Splitting
 * the call lets `TCtx` be stated and `THandlers` be inferred, which is the combination the
 * return type needs.
 *
 * {@link registerStudioTools} is the form to reach for by default; it needs no type arguments
 * at all.
 *
 * @throws MountayaElementsError naming every key of `handlers` that is no studio tool's name.
 */
export const studioRegistry =
  <TCtx>() =>
  <const THandlers extends StudioHandlers<TCtx>>(
    handlers: THandlers & UnknownToolsRefused<THandlers>,
  ): StudioRegistry<TCtx, THandlers> =>
    // The boundary cast `registerStudioTools` makes, for the reason stated there.
    build("studioRegistry", handlers) as StudioRegistry<TCtx, THandlers>;
