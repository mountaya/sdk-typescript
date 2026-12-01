import { MountayaElementsError } from "@mountaya/elements/errors";

import { notifyListeners } from "../../rules/listeners.js";
import { failureFromThrown, messageOf, type ThrownRecognizer } from "./errors.js";
import { renderInputSchema } from "./inputSchema.js";
import { describeInvalidInput } from "./invalidInput.js";
import type {
  ConfirmationValues,
  StudioToolManifestEntry,
  Tool,
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  ToolDispatchRegistry,
  ToolErrorCode,
  ToolFailure,
  ToolOutputRegistry,
  ToolResult,
  ToolResultOf,
} from "./types.js";
import { toolConfirmationSchema } from "./types.js";

/**
 * ToolBusOptions carry what a host knows and this package cannot.
 *
 * `playbook` is the model-facing catalogue: a description written for whoever is CHOOSING a
 * tool rather than for whoever registered it, plus whether the tool only reads. A host may
 * have none, in which case every tool keeps its inline description and is treated as
 * mutating: the only safe default, since dropping a mutation's record would let a model
 * believe a change it made never happened.
 *
 * `recognizers` classify the host's own domain throws before the generic status table sees
 * them. See {@link ThrownRecognizer}.
 *
 * `reserved` names the vendor segments whose tools {@link ToolBus.unregister} will not take
 * back. See there for what it is and is not for.
 */
export interface ToolBusOptions {
  readonly playbook?:
    | readonly {
        readonly description: string;
        readonly id: string;
        readonly kind?: string | undefined;
      }[]
    | undefined;
  readonly recognizers?: readonly ThrownRecognizer[] | undefined;
  /**
   * The FIRST dot-separated segments a name must not have, to be unregistered.
   *
   * Data rather than a rule this file knows, which is what keeps the bus ignorant of the
   * plugin vocabulary that gives it meaning: `createStudioToolBus` passes
   * `RESERVED_PLUGIN_NAMESPACES`, a host with their own namespace passes theirs, and a bus with
   * no plugins passes nothing.
   *
   * @default undefined, and {@link ToolBus.unregister} takes back any name
   */
  readonly reserved?: readonly string[] | undefined;
}

/**
 * resolveConfirmationValues runs a tool's confirmationValues resolver so the confirm
 * surface can interpolate the policy's i18n keys with the entities the tool is about
 * to act on. Returns undefined when the tool declares no resolver, and ALSO when the
 * resolver throws: the interpolation is presentation, so a failed lookup costs the
 * prompt its placeholders and nothing more. Swallowing here is what keeps the bus's
 * "always resolves, never rejects" contract true, since the confirmation gate runs outside
 * the try that wraps the handler.
 */
const resolveConfirmationValues = <TCtx>(
  tool: Tool<TCtx>,
  ctx: TCtx,
  input: unknown,
): ConfirmationValues | undefined => {
  if (!tool.confirmationValues) {
    return undefined;
  }

  try {
    return tool.confirmationValues(ctx, input);
  } catch {
    return undefined;
  }
};

/**
 * askConfirmation raises a destructive tool's prompt on the context's confirm gate and reports
 * whether the gate agreed. A context with no gate, a gate that declines and a gate that throws
 * all answer false.
 */
const askConfirmation = async <TCtx extends ToolBusContext>(
  tool: Tool<TCtx>,
  ctx: TCtx,
  input: unknown,
): Promise<boolean> => {
  if (!ctx.confirm) {
    return false;
  }

  // Forward the confirmation policy two ways: the whole object as `acknowledge`
  // (the confirm surface reads acknowledgeLabel from it) and its display keys
  // flattened onto the request, so the surface resolves the title/body/confirm
  // copy without unpacking the nested policy. `tone` rides along so the surface
  // paints the treatment the tool declared, and `values` carry the interpolation
  // the policy's keys are filled with.
  try {
    return await ctx.confirm({
      acknowledge: tool.confirmation,
      confirmLabel: tool.confirmation?.confirmLabel,
      description: tool.description,
      descriptionLabel: tool.confirmation?.descriptionLabel,
      input,
      name: tool.name,
      titleLabel: tool.confirmation?.titleLabel,
      tone: tool.confirmation?.tone,
      values: resolveConfirmationValues(tool, ctx, input),
    });
  } catch {
    // A gate that throws answered nothing, and nothing is not consent: the verb does not
    // run, and the dispatch still resolves.
    return false;
  }
};

/**
 * isToolFailure reports whether a value is the refusal arm of a result: an object whose `ok` is
 * false and whose `error` is a string.
 */
const isToolFailure = (value: unknown): value is ToolFailure =>
  typeof value === "object" &&
  value !== null &&
  "ok" in value &&
  value.ok === false &&
  "error" in value &&
  typeof value.error === "string";

/**
 * refusalBeforeAsking runs a tool's `precondition` and returns the refusal the dispatch answers
 * with, or null where the tool states no precondition or it refuses nothing.
 *
 * Total, since it runs outside the try that wraps the handler. A precondition that throws is
 * classified as a handler that throws is, through {@link failureFromThrown}. An answer that is
 * neither a refusal nor nothing is refused as `internal`: the member's type allows none, and a
 * tool written with no type checker can still hand back a promise, which a dispatch that
 * returned it would await as its own answer.
 */
const refusalBeforeAsking = <TCtx>(
  tool: Tool<TCtx>,
  ctx: TCtx,
  input: unknown,
  recognizers: readonly ThrownRecognizer[],
): ToolFailure | null => {
  if (!tool.precondition) {
    return null;
  }

  try {
    // Read as `unknown` and narrowed at once: the member's type is what a checked tool answers,
    // and this is where a tool written without a checker is held to it.
    const answered: unknown = tool.precondition(ctx, input);
    if (answered === null || answered === undefined) {
      return null;
    }

    if (isToolFailure(answered)) {
      return answered;
    }
  } catch (err) {
    return failureFromThrown(err, recognizers);
  }

  return {
    code: "internal",
    error: `the precondition of ${tool.name} answered neither a refusal nor null`,
    ok: false,
  };
};

/**
 * ToolDispatchEvent is the structured readout the bus emits after every dispatch: the tool's
 * name and capability, the wall-clock latency, and the outcome (success or a coarse-grained
 * errorClass keyed off the bus's own failure branches). Observers turn this into per-tool
 * latency and error metrics with no instrumentation inside the handlers themselves.
 *
 * errorClass is the coarse bucket the bus's own branches produce; errorCode is
 * the FINE, machine-readable {@link ToolErrorCode} the failing result carried
 * (or the gate's own code), so an observer can distinguish, say, a lost-revision
 * `conflict` from any other `handler-error`. It is undefined on a success and on
 * an unclassified failure that omitted a code.
 *
 * errorMessage is the failing result's human-readable error string (or the
 * gate's own message), carried alongside errorCode so an observer can read the
 * detail a code alone cannot express: the collab-lock refusal encodes the peer
 * holder id in it, which the conflict/lock observer resolves to a name. It is
 * undefined on a success, mirroring errorCode.
 *
 * errorClass, every member in kebab-case, the spelling the error codes take:
 * - "unknown-tool": the dispatched name is not registered.
 * - "capability-denied": the context lacks the tool's capability gate.
 * - "agent-hidden": the MODEL named a tool withheld from its manifest. Its own
 *   bucket rather than a capability failure, because the context does hold the
 *   capability: this is a model reaching for a verb it was never offered, which is
 *   a distinct signal worth seeing on its own.
 * - "invalid-input": Zod rejected the raw input at the boundary.
 * - "confirmation-denied": ctx.confirm rejected or was absent for a destructive tool.
 * - "handler-error": the tool's precondition or its handler returned { ok: false, error }, or
 *   threw.
 */
export interface ToolDispatchEvent {
  capability?: ToolCapability | undefined;
  errorClass?:
    | "unknown-tool"
    | "capability-denied"
    | "agent-hidden"
    | "invalid-input"
    | "confirmation-denied"
    | "handler-error"
    | undefined;
  errorCode?: ToolErrorCode | undefined;
  errorMessage?: string | undefined;
  latencyMs: number;
  name: string;
  ok: boolean;
}

/**
 * playbookDescriptions indexes a supplied playbook by tool name.
 *
 * A tool's inline `description` is written for whoever registers it. A playbook entry is
 * written for the model, and it leads with the reason NOT to reach for the tool, because a
 * tool list fails at the near-neighbour boundary far more often than it fails at "what does
 * this do". Where an entry exists it wins; a tool without one keeps its inline string, so a
 * playbook can grow one tool at a time rather than needing to cover the registry before it
 * helps at all, and a host with no playbook at all loses nothing else.
 */
const playbookDescriptions = (playbook: ToolBusOptions["playbook"]): ReadonlyMap<string, string> =>
  new Map((playbook ?? []).map((entry) => [entry.id, entry.description]));

/**
 * playbookReadOnly names the tools a playbook classifies as reads.
 *
 * A run uses it to decide what its transcript may drop when it compacts: a superseded read is
 * stale by construction, while anything that may have changed the world has to be kept. A tool
 * with no entry is absent here and is treated as mutating, which is the only safe direction:
 * dropping a mutation's record would let the model believe a change it made never happened.
 */
const playbookReadOnly = (playbook: ToolBusOptions["playbook"]): ReadonlySet<string> =>
  new Set((playbook ?? []).filter((entry) => entry.kind === "read").map((entry) => entry.id));

/**
 * ToolDispatchObserver receives one ToolDispatchEvent per completed dispatch.
 * Observers run synchronously after the result is built, in registration order.
 *
 * One that throws changes no dispatch and stops no observer after it, so a telemetry
 * sink never breaks a tool. Its fault is not dropped either: the first of a round
 * reaches the program as an uncaught error on a microtask, by the rule
 * `rules/listeners.ts` states for every fan-out of this package.
 */
export type ToolDispatchObserver = (event: ToolDispatchEvent) => void;

/**
 * ToolBusObserve is the OBSERVATION half of a bus, declared apart from {@link ToolBusDispatch}
 * for the same reason that one is declared apart from the bus itself: a host may implement one
 * and not the other.
 *
 * A bus this package builds carries both. A host that hands a surface a hand-written dispatch
 * slice (a bridge, a scripted double, a print view) carries only the first, which is why
 * every consumer of this one treats it as optional and answers "nothing observed" rather than
 * throwing. That is a real answer: an observer reports on dispatches, so having none loses a
 * report and never loses an action.
 *
 * `observe` returns its own detach function, so a caller's cleanup is the return value rather
 * than a second call it has to spell.
 */
export interface ToolBusObserve {
  observe(observer: ToolDispatchObserver): () => void;
}

/**
 * ToolBusObserveOverrides is the observation half of a bus as a host may hand it: present, left
 * out, or written as `undefined`.
 *
 * It is what a surface takes beside {@link ToolBusDispatch} when the host's bus may be a
 * hand-written dispatch slice (a bridge, a scripted double, a print view), which carries no
 * `observe`. A bus this package builds satisfies it, and so does the bare slice. A surface that
 * reads it answers "nothing observed" where the member is absent, for the reason
 * {@link ToolBusObserve} gives.
 *
 * The member states `undefined`, so a host forwarding an `observe` it may not hold
 * (`{ ...slice, observe: telemetry?.observe }`) compiles under `exactOptionalPropertyTypes`,
 * which `Partial<ToolBusObserve>` refuses.
 */
export interface ToolBusObserveOverrides {
  /**
   * Registers a per-dispatch observer and returns its detach function, as
   * {@link ToolBusObserve.observe} does.
   *
   * @default undefined, and nothing is observed
   */
  readonly observe?: ((observer: ToolDispatchObserver) => () => void) | undefined;
}

/**
 * ToolBus is the single mutation surface for both humans (via component event
 * handlers) and the agent. It registers tools, exposes a capability-filtered
 * manifest, validates input with Zod, and dispatches to the handler, returning
 * a structured result. Store layout is an implementation detail behind it.
 *
 * The `TInputs` parameter maps each tool name to its pre-parse input shape, so a
 * caller that knows the bus's full tool set gets a name-checked, input-checked
 * `dispatch`. Its default is {@link ToolDispatchRegistry}, which is empty until a
 * host augments it, so the typed `dispatch` of a bus that is neither specialized
 * nor augmented takes no name at all: such a bus dispatches through
 * {@link ToolBus.dispatchUnsafe}, which takes any name and validates as fully.
 * Specialize it through the constructor's type arguments (`StudioToolInputs` for the studio's
 * own verbs) when the tool set is known at the call boundary, and with
 * `Record<string, unknown>` for a `dispatch` that takes a free-form name and an
 * unknown input.
 *
 * It implements {@link ToolBusDispatch} for its own `TInputs`, so the structural
 * dispatch seam a handler reaches through ctx.bus is satisfied by the same typed
 * `dispatch` the class exposes: a {@link ToolBus}<StudioToolInputs> is assignable
 * to the default ctx.bus because both key the raw input off the same `TInputs`
 * indexed access.
 *
 * The `TOutputs` parameter maps each tool name to the `data` its answer holds, and
 * the typed `dispatch` answers the {@link ToolResult} of the named verb's data. Its
 * default is {@link ToolOutputRegistry}, empty until a host augments it, where every
 * answer's data is `unknown`. Name it beside `TInputs` for a bus whose instance is
 * handed to a slot that states its outputs, a studio context's `bus` among them.
 *
 * observe() registers a per-dispatch telemetry observer (latency, outcome and coarse error
 * class). Every dispatch builds its event, and each observer held is told of it.
 *
 * The options carry what this package cannot know: the model-facing playbook, the host's own
 * throw recognizers and the reserved vendor segments. All are optional: a bus built with none
 * still validates, gates, confirms and dispatches, it simply describes tools with their inline
 * strings and classifies only what the API envelope can tell it. A host driving the studio's own
 * verbs builds its bus with `createStudioToolBus` of `@mountaya/studio/handlers`, which states
 * the studio's recognizers and reserved namespaces for it and takes the playbook as an option.
 *
 * @example
 * ```ts
 * interface RouteToolContext extends ToolBusContext {
 *   readonly routeId: string;
 * }
 *
 * const bus = new ToolBus<RouteToolContext>({ reserved: ["acme"] });
 * ```
 */
export class ToolBus<
  TCtx extends ToolBusContext,
  TInputs extends object = ToolDispatchRegistry,
  TOutputs extends object = ToolOutputRegistry,
> implements ToolBusDispatch<TCtx, TInputs, TOutputs> {
  private readonly observers = new Set<ToolDispatchObserver>();
  private readonly tools = new Map<string, Tool<TCtx>>();

  /** The model-facing description per tool name, empty when the host supplied no playbook. */
  private readonly descriptions: ReadonlyMap<string, string>;

  /** The tools a playbook classifies as reads. Absent means "may mutate", the safe default. */
  private readonly readOnly: ReadonlySet<string>;

  /** The host's own throw classifiers, asked before the generic status table. */
  private readonly recognizers: readonly ThrownRecognizer[];

  /** The vendor segments whose names {@link unregister} refuses to take back. */
  private readonly reserved: ReadonlySet<string>;

  /**
   * dispatcher is this bus AS the dispatch surface: two methods, and nothing else on the object.
   *
   * A context's `bus` is typed {@link ToolBusDispatch}, and handing it the whole class would
   * make that narrowing a claim the runtime does not keep. The gap is only visible to code that
   * does not go through the types (a tool written in plain JavaScript, a handler that cast), and
   * those are exactly the callers a narrowed type protects the bus from. Registering,
   * unregistering and observing are the OWNER's verbs; a handler chaining into another verb
   * needs `dispatch` and nothing more, so it is given nothing more.
   *
   * Reaching for one of the others through here is a `TypeError` at the call site rather than a
   * silent success, which is the difference that matters: a plugin that took a tool off the bus
   * would break the studio for the rest of the session with nothing anywhere saying why.
   *
   * One object per bus, built at construction, so the identity a context carries is stable for
   * the bus's life and a memo keyed on `ctx.bus` never churns.
   */
  readonly dispatcher: ToolBusDispatch<TCtx, TInputs, TOutputs>;

  constructor(options: ToolBusOptions = {}) {
    this.descriptions = playbookDescriptions(options.playbook);
    this.readOnly = playbookReadOnly(options.playbook);
    this.recognizers = options.recognizers ?? [];
    this.reserved = new Set(options.reserved ?? []);

    // Arrows closing over `this` rather than `bind`, so each keeps its own generic signature:
    // `dispatch`'s `TName` is what makes a wrong input a compile error at the call site, and a
    // bound method's is harder to read for the same result.
    this.dispatcher = {
      dispatch: <TName extends keyof TInputs & string>(
        ctx: TCtx,
        name: TName,
        rawInput: TInputs[TName],
      ) => this.dispatch(ctx, name, rawInput),
      dispatchUnsafe: (ctx: TCtx, name: string, rawInput: unknown) =>
        this.dispatchUnsafe(ctx, name, rawInput),
    };
  }

  /**
   * register adds a tool to the bus. A destructive tool's confirmation policy is parsed against
   * toolConfirmationSchema at registration time, so an invalid policy (a typo, a structural
   * drift) fails at app startup, not at the first dispatch.
   *
   * @throws MountayaElementsError when the bus holds a tool under the name already: a name is
   *   the stable public API, so a replacement is never silent. The message says how to replace
   *   it: through {@link ToolBus.unregister} first, or, under a `reserved` segment that
   *   unregister keeps, through the handlers the bus is built with.
   * @throws MountayaElementsError when a destructive tool's confirmation policy fails
   *   toolConfirmationSchema, with the schema's own message.
   */
  register(tool: Tool<TCtx>): void {
    if (this.tools.has(tool.name)) {
      const segment = tool.name.split(".")[0] ?? "";
      throw new MountayaElementsError(
        this.reserved.has(segment)
          ? `tool already registered: ${tool.name}. Its "${segment}" segment is reserved on this bus, so unregister keeps it: hand the replacement to the handlers the bus is built with (overrideStudioHandler replaces one studio verb).`
          : `tool already registered: ${tool.name}. Take it off with unregister("${tool.name}"), then register the replacement.`,
      );
    }

    if (tool.requiresConfirmation && tool.confirmation !== undefined) {
      const parsed = toolConfirmationSchema.safeParse(tool.confirmation);
      if (!parsed.success) {
        throw new MountayaElementsError(
          `tool ${tool.name} carries an invalid confirmation policy: ${parsed.error.message}`,
        );
      }
    }

    this.tools.set(tool.name, tool);
  }

  /**
   * registerAll adds every tool in a registry, in the registry's own key order.
   *
   * A registry (from `defineRegistry`, from `studioRegistry`, or hand-written) is the unit
   * tools arrive in, so registering one is one call rather than a loop every consumer writes
   * identically. The values are what is registered; the keys are pinned to each tool's `name`
   * at the type level by whichever builder produced the record, and are not re-read here.
   *
   * Not atomic, deliberately. `register` throws on a duplicate name, and a partial registry on
   * a thrown bus is the correct outcome: registration happens once at startup, the throw is
   * fatal there, and unwinding would only hide which tool collided behind a bus that looks
   * empty.
   *
   * @throws MountayaElementsError when a tool's name is held already, as {@link register} states.
   */
  registerAll(registry: Readonly<Record<string, Tool<TCtx>>>): void {
    for (const tool of Object.values(registry)) {
      this.register(tool);
    }
  }

  /**
   * registered returns every tool currently in the bus, in registration order.
   * Read-only access so a suite can assert structural properties (Zod schema present,
   * capability canonical, no name collision, confirmation policy on destructive tools)
   * without reaching into the private registry. The returned array is a fresh copy;
   * mutating it does not affect the bus.
   */
  registered(): readonly Tool<TCtx>[] {
    return [...this.tools.values()];
  }

  /**
   * unregister removes a tool by name, reporting whether one was there.
   *
   * It REPORTS rather than throws, which is the opposite of {@link register} and is the
   * opposite case: removing a name nobody holds leaves the bus in exactly the state the caller
   * asked for, while registering a name somebody already holds cannot leave it in the state
   * BOTH callers asked for. A boolean is what a caller doing bookkeeping wants and what a
   * caller cleaning up can ignore.
   *
   * It exists for the tools a PLUGIN declares, which arrive and leave with the plugin:
   * `@mountaya/studio/plugins` registers them on install and takes them back on uninstall.
   * Without it an uninstalled plugin's verbs would stay in the model's manifest for the rest of
   * the session, and re-installing the same plugin would throw on its own names.
   *
   * There is nothing to invalidate: `manifest()` is rebuilt per call from this map, so the
   * next one already omits the name. A dispatch to it answers `unknown-tool`, which is what a
   * name that was never registered answers.
   *
   * **It refuses a name under a RESERVED vendor segment**, which the host names at construction:
   * the studio passes the segments `plugins/contracts/ids` refuses a plugin id for.
   *
   * It is the SECOND of two answers, and the smaller one. The first is {@link dispatcher}: a
   * context's `bus` carries the dispatch surface alone, so code reached through one (a plugin's
   * `run`, a chained handler) cannot name this method at all, in TypeScript or out of it. What
   * is left holding a concrete bus is its owner: the host that built it, and anything they hand
   * it to. This is for THEM, and it is the ordinary mistake it catches (a cleanup unregistering
   * the wrong name, a line copy-pasted out of a teardown) which would otherwise leave the studio
   * silently unable to save for the rest of the session.
   *
   * Neither is a sandbox, and neither is trying to be. A plugin runs in the host's own realm: it
   * can write the store and dispatch every verb whatever these two do. The boundary that matters
   * is still the host's decision to install it; what these buy is that an ACCIDENT fails loudly
   * and at the call site instead of quietly and hours later.
   *
   * A vendor RULE rather than a list of protected names, for the reason `ids.ts` is one: a list
   * is right the day it is written and wrong the day the next tool ships. It is also why the
   * guard is total where a playbook-derived one would not be: a playbook describes the tools a
   * model chooses between, which is a subset of the tools a studio registers.
   *
   * It costs a HOST nothing: it exists for a plugin's uninstall, and a host disabling one of the
   * studio's own features does it through `capabilities` or the studio's config rather than by
   * editing the bus.
   *
   * @returns true when a tool was registered under `name` and is removed; false when none was,
   *   or when `name` sits under a reserved segment and is kept.
   */
  unregister(name: string): boolean {
    if (this.reserved.has(name.split(".")[0] ?? "")) {
      return false;
    }

    return this.tools.delete(name);
  }

  /**
   * observe registers a telemetry observer that receives one event per
   * dispatch (start to result). Returns an unobserve fn that detaches it.
   *
   * An observer that throws is answered as {@link ToolDispatchObserver} states. The
   * observers held when a dispatch reports are the ones told: one that joins or
   * detaches while being told changes that round for nobody. One that mutates the
   * bus from inside the callback is on its own.
   */
  observe(observer: ToolDispatchObserver): () => void {
    this.observers.add(observer);

    return () => {
      this.observers.delete(observer);
    };
  }

  private emit(event: ToolDispatchEvent): void {
    notifyListeners(this.observers, event);
  }

  /**
   * refuseInput answers an `invalid-input` refusal with `error` as its narration, and reports
   * it to the observers first. One path for a schema that failed the input and one that threw
   * while reading it, so both read the same to a caller and to telemetry.
   */
  private refuseInput(
    capability: ToolCapability,
    name: string,
    start: number,
    error: string,
  ): ToolResult {
    this.emit({
      capability,
      errorClass: "invalid-input",
      errorCode: "invalid-input",
      errorMessage: error,
      latencyMs: performance.now() - start,
      name,
      ok: false,
    });

    return { code: "invalid-input", error, ok: false };
  }

  /**
   * manifest returns the tools available for the given capability set, with
   * each input schema rendered as JSON Schema for the LLM. A tool marked
   * {@link Tool.agentHidden} is withheld here even when its capability is
   * granted: the model never sees a verb the system prompt forbids it to call
   * (an edit-session lifecycle verb, a step of a UI chain), while the
   * same tool stays fully dispatchable for a human click or an internal tool
   * chain. Withholding it here is paired with {@link ToolBus.dispatchFromModel},
   * which refuses the same set, so a name the model invents is not merely
   * unlisted, it does not run. Each schema is rendered through
   * {@link renderInputSchema}, which also drops the keywords the model cannot act
   * on.
   *
   * `surface` narrows the result to a routed subset of tool names. It is
   * advisory over what the model can SEE and is never a gate: a tool left out of
   * the surface stays fully dispatchable by a human click and by an internal
   * tool chain, exactly as `agentHidden` behaves. Omitting it yields every
   * permitted tool, which is what a caller with no router does.
   */
  manifest(
    capabilities: ReadonlySet<ToolCapability>,
    surface?: ReadonlySet<string>,
  ): StudioToolManifestEntry[] {
    const entries: StudioToolManifestEntry[] = [];
    for (const tool of this.tools.values()) {
      if (!capabilities.has(tool.capability) || tool.agentHidden) {
        continue;
      }

      if (surface !== undefined && !surface.has(tool.name)) {
        continue;
      }

      entries.push({
        capability: tool.capability,
        description: this.descriptions.get(tool.name) ?? tool.description,
        inputSchema: renderInputSchema(tool.input),
        name: tool.name,
        readOnly: this.readOnly.has(tool.name),
        requiresConfirmation: tool.requiresConfirmation ?? false,
      });
    }

    return entries;
  }

  /**
   * dispatchUnsafe answers the first refusal in a fixed order and runs the
   * handler only past all of them: a name no tool is registered under, a
   * capability the context lacks, a raw input (e.g. LLM tool-call args) the
   * tool's Zod schema rejects, a refusal the tool's own {@link Tool.precondition}
   * gives, and, when the tool is marked
   * requiresConfirmation, a ctx.confirm that is declined, absent or failed.
   * The bus owns this gate for both human clicks and agent-issued tools; if a
   * destructive tool reaches dispatch with no confirm callback in context, it
   * is denied (fail-safe). Never trusts unvalidated input.
   *
   * It always resolves to a structured ToolResult and never rejects: each gate
   * returns a failure carrying its machine-readable code (unknown-tool,
   * capability-denied, invalid-input, confirmation-denied), and a handler that
   * throws is converted to a structured failure (its classified code, or
   * "internal") rather than re-thrown. A schema that throws while parsing answers
   * invalid-input, since the tool refused the input it was given, and a confirm
   * gate that throws answers confirmation-denied, since a question left unanswered
   * is not consent. Describing a failure never rejects either:
   * {@link failureFromThrown} and {@link describeInvalidInput} are total, so a
   * message that cannot be read or printed gives way to a plainer sentence and a
   * symbol in an issue path is printed. This is what makes the documented
   * "handlers never throw" contract true at the boundary: a caller awaiting a
   * dispatch branches on `ok` instead of wrapping the call in try/catch.
   *
   * "Unsafe" is a TYPE qualifier only: full runtime validation still applies (an
   * unregistered name and a schema-rejected input both fail here, structured).
   * It is the path for a dynamically-named dispatch (an agent routing an LLM
   * tool-call name, the embed bridge mapping a postMessage type, an
   * editing keyboard building a tool name from a family prefix) where the name
   * (and its input) is a runtime `string`/`unknown` rather than a literal the
   * compiler can match against `TInputs`. The typed {@link dispatch} wraps this
   * for the common case where the name is a known literal.
   */
  async dispatchUnsafe(ctx: TCtx, name: string, rawInput: unknown): Promise<ToolResult> {
    const start = performance.now();
    const tool = this.tools.get(name);
    if (!tool) {
      this.emit({
        errorClass: "unknown-tool",
        errorCode: "unknown-tool",
        errorMessage: `unknown tool: ${name}`,
        latencyMs: performance.now() - start,
        name,
        ok: false,
      });

      return { code: "unknown-tool", error: `unknown tool: ${name}`, ok: false };
    }

    if (!ctx.capabilities.has(tool.capability)) {
      this.emit({
        capability: tool.capability,
        errorClass: "capability-denied",
        errorCode: "capability-denied",
        errorMessage: `capability not granted: ${tool.capability}`,
        latencyMs: performance.now() - start,
        name,
        ok: false,
      });

      return {
        code: "capability-denied",
        error: `capability not granted: ${tool.capability}`,
        ok: false,
      };
    }

    let parsed: ReturnType<typeof tool.input.safeParse>;
    try {
      parsed = tool.input.safeParse(rawInput);
    } catch (err) {
      // A schema can throw out of `safeParse` rather than fail it: a transform that throws, or
      // an async refinement met by a synchronous parse. Either is the tool refusing the input
      // it was given, so it answers the refusal a caller already branches on.
      return this.refuseInput(
        tool.capability,
        name,
        start,
        `invalid input for ${name}: ${messageOf(err)}`,
      );
    }

    if (!parsed.success) {
      // The message re-states the accepted shape, not just what failed: the
      // caller that gets here most often is a model that guessed a parameter
      // name, and an error naming only the field it omitted leaves it to guess
      // again. See describeInvalidInput.
      return this.refuseInput(
        tool.capability,
        name,
        start,
        describeInvalidInput(name, tool.input, parsed.error, rawInput),
      );
    }

    // The tool's own refusal comes ahead of the question, so a reader is never asked to approve
    // a call the tool can already tell it refuses.
    const refused = refusalBeforeAsking(tool, ctx, parsed.data, this.recognizers);
    if (refused !== null) {
      this.emit({
        capability: tool.capability,
        errorClass: "handler-error",
        errorCode: refused.code,
        errorMessage: refused.error,
        latencyMs: performance.now() - start,
        name,
        ok: false,
      });

      return refused;
    }

    if (tool.requiresConfirmation && !(await askConfirmation(tool, ctx, parsed.data))) {
      this.emit({
        capability: tool.capability,
        errorClass: "confirmation-denied",
        errorCode: "confirmation-denied",
        errorMessage: `confirmation required, not granted: ${tool.name}`,
        latencyMs: performance.now() - start,
        name,
        ok: false,
      });

      return {
        code: "confirmation-denied",
        error: `confirmation required, not granted: ${tool.name}`,
        ok: false,
      };
    }

    try {
      const result = await tool.handler(ctx, parsed.data);
      this.emit({
        capability: tool.capability,
        errorClass: result.ok ? undefined : "handler-error",
        errorCode: result.ok ? undefined : result.code,
        errorMessage: result.ok ? undefined : result.error,
        latencyMs: performance.now() - start,
        name,
        ok: result.ok,
      });

      return result;
    } catch (err) {
      // Classify the throw BEFORE emitting so telemetry carries the fine code (a
      // 409 → "conflict") alongside the coarse class, then return the same result.
      const failure = failureFromThrown(err, this.recognizers);
      this.emit({
        capability: tool.capability,
        errorClass: "handler-error",
        errorCode: failure.code,
        errorMessage: failure.error,
        latencyMs: performance.now() - start,
        name,
        ok: false,
      });

      // A handler throw is converted to a structured failure here rather than
      // re-thrown, so the dispatch boundary makes the "handlers never throw"
      // contract true for every caller: a component awaiting a dispatch reads
      // { ok: false } instead of facing an unhandled rejection, and a thrown
      // API error (a 409, a stale revision) arrives as its classified code.
      return failure;
    }
  }

  /**
   * dispatchFromModel is the entry point for a tool call the MODEL emitted. It is
   * the only dispatch that treats {@link Tool.agentHidden} as a gate rather than a
   * manifest filter: a name the model was never shown but produced anyway is
   * refused here, so the hidden set stops resting on the model not guessing it.
   *
   * It is a separate entry point rather than a branch inside dispatchUnsafe on
   * `ctx.origin`, because the trust boundary is the MODEL, not the origin tag. A
   * hidden tool used as an INTERNAL step (`studio.search.selectResult` lighting
   * its pick through `studio.search.highlight` and clearing the last one through
   * `studio.search.clearHighlight`) chains through ctx.bus with its caller's own
   * context and must keep working. Gating on origin would break exactly those
   * chains, and silently where a chain discards the chained result: the outer
   * tool would report success for a step that never ran. Keeping the gate on this seam makes that
   * failure mode unreachable instead of something each new handler must remember.
   *
   * The refusal is `forbidden`, not `capability-denied`: the context genuinely
   * holds the capability, and mis-stating that would mislead both the model's
   * recovery branch and the observer that reads the code.
   */
  async dispatchFromModel(ctx: TCtx, name: string, rawInput: unknown): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (tool?.agentHidden) {
      const error = `tool not available to the agent: ${name}`;
      this.emit({
        capability: tool.capability,
        errorClass: "agent-hidden",
        errorCode: "forbidden",
        errorMessage: error,
        latencyMs: 0,
        name,
        ok: false,
      });

      return { code: "forbidden", error, ok: false };
    }

    return this.dispatchUnsafe(ctx, name, rawInput);
  }

  /**
   * dispatch is the name-checked, input-checked entry point: the name must be a
   * key of this bus's `TInputs`, and the raw input must match that tool's
   * pre-parse shape, so a stray field or a wrong tool name is a compile error at
   * the call site rather than a silently-stripped field at runtime. It delegates
   * straight to {@link dispatchUnsafe}, which still runs the full Zod validation
   * the dispatch contract guarantees: the typing is a build-time guard layered
   * over the same runtime path, never a replacement for it. On a bus left at the
   * default `TInputs`, with {@link ToolDispatchRegistry} not augmented, there is no
   * key and this method takes no name: {@link dispatchUnsafe} is the entry point
   * there.
   *
   * It answers the {@link ToolResult} of the named verb's data, read from this bus's
   * `TOutputs`, and `data` as `unknown` for a name that map does not hold. Nothing
   * is parsed on the way out: what the handler returned is what the caller reads.
   */
  dispatch<K extends keyof TInputs & string>(
    ctx: TCtx,
    name: K,
    rawInput: TInputs[K],
  ): Promise<ToolResultOf<TOutputs, K>> {
    // The one hand-off from an erased tool to a typed answer. The registry holds every tool as
    // a bare `Tool<TCtx>`, whose handler answers `data` as `unknown`, so the verb's own data
    // type is restated here and nowhere else. It is sound where the tool registered under `name`
    // was typed by the contract `TOutputs` is read from: `studioRegistry` and
    // `registerStudioTools` hold each handler's return to its contract's `output` at compile
    // time, and the testing bus holds every answer to that schema when a suite runs. A refusal
    // carries no data and is the same value under every `TOutputs`.
    return this.dispatchUnsafe(ctx, name, rawInput) as Promise<ToolResultOf<TOutputs, K>>;
  }
}
