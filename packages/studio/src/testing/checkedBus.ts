/**
 * The bus every fixture here builds: a {@link ToolBus} that holds each answer to the `output`
 * schema its tool states.
 *
 * The bus a studio runs parses no answer. A handler's return is typed by its contract's `output`
 * at compile time and handed to the caller as it is, because a parse on every dispatch would be
 * paid by every click for a mistake the compiler already refuses. What the compiler cannot see
 * is a handler that reached its return through a cast, a spread of data read off a wire, or a
 * store whose shape moved: the type says one thing and the value is another.
 *
 * A suite is where that is caught, so the check lives on the bus a suite dispatches through and
 * nowhere else. It is a subclass and no option of the shipped bus for that reason: a flag on
 * `ToolBusOptions` would be a parse the production path carries the branch for.
 */

import type { z } from "zod";

import { MountayaElementsError } from "@mountaya/elements/errors";

import { ToolBus, type ToolBusOptions } from "../bus/rules/bus.js";
import { messageOf } from "../bus/rules/errors.js";
import type {
  Tool,
  ToolBusContext,
  ToolDispatchRegistry,
  ToolOutputRegistry,
  ToolResult,
} from "../bus/rules/types.js";

/**
 * pathOf prints an issue's path in dotted form, or `(data)` for the data itself. Each key is
 * printed by `String`, because a symbol key has no implicit string form and joining it throws.
 */
const pathOf = (path: readonly PropertyKey[]): string =>
  path.length > 0 ? path.map((key) => String(key)).join(".") : "(data)";

/**
 * answerFault returns the fault an answer raises against its tool's `output` schema, or null
 * for an answer that raises none.
 *
 * Only an `ok` answer of a tool that states an `output` is held to anything. A refusal carries
 * no data, and a tool with no `output` has not said what its data is.
 *
 * The fault names the tool and every issue the schema raised, each by the path it is at, so the
 * test that fails says which member of which verb left its contract. A schema that throws while
 * parsing, an async refinement met by a synchronous parse among them, is a fault as well: an
 * answer that cannot be checked has not been held to its schema.
 */
export const answerFault = (
  name: string,
  output: z.ZodTypeAny | undefined,
  result: ToolResult,
): MountayaElementsError | null => {
  if (output === undefined || !result.ok) {
    return null;
  }

  let parsed: ReturnType<typeof output.safeParse>;
  try {
    parsed = output.safeParse(result.data);
  } catch (err) {
    return new MountayaElementsError(
      `${name} answered data its output schema could not check: ${messageOf(err)}`,
    );
  }

  if (parsed.success) {
    return null;
  }

  const issues = parsed.error.issues
    .map((issue) => `${pathOf(issue.path)}: ${issue.message}`)
    .join("; ");

  return new MountayaElementsError(`${name} answered data outside its output schema: ${issues}`);
};

/**
 * CheckedToolBus is a {@link ToolBus} whose every dispatch is held to its tool's `output`.
 *
 * `dispatchUnsafe` is the one method overridden for the check, because every other entry point
 * of the bus runs through it: the typed `dispatch`, `dispatchFromModel`, and each member of
 * `dispatcher`, which is the surface a handler chains through as `ctx.bus`.
 */
class CheckedToolBus<
  TCtx extends ToolBusContext,
  TInputs extends object,
  TOutputs extends object,
> extends ToolBus<TCtx, TInputs, TOutputs> {
  /** The `output` schema of each registered tool that states one, by tool name. */
  private readonly outputs = new Map<string, z.ZodTypeAny>();

  /**
   * The faults raised under each dispatch in flight, keyed by the context that dispatch handed
   * its handler. A chained dispatch is handed that context, or one layered over it, so its fault
   * is found by the context's prototype chain and lands in the dispatch it was chained under,
   * never in another dispatch that happens to be out at the same time.
   */
  private readonly scopes = new WeakMap<object, MountayaElementsError[]>();

  /** Every context a dispatch handed its handler, in flight or settled. */
  private readonly scoped = new WeakSet<object>();

  /**
   * The faults of chained dispatches that settled after every dispatch they were chained under
   * had answered, keyed by the context the dispatch at the top was made over.
   */
  private readonly late = new WeakMap<object, MountayaElementsError[]>();

  override register(tool: Tool<TCtx>): void {
    super.register(tool);

    if (tool.output !== undefined) {
      this.outputs.set(tool.name, tool.output);
    }
  }

  override unregister(name: string): boolean {
    const removed = super.unregister(name);
    if (removed) {
      this.outputs.delete(name);
    }

    return removed;
  }

  /**
   * dispatchUnsafe dispatches as the shipped bus does, then rejects where the answer, or the
   * answer of a dispatch chained under this one, is outside its tool's `output` schema.
   *
   * It REJECTS, where every other outcome of a dispatch resolves, and that is the point. A
   * mismatch folded into an `ok: false` answer is one a test has to read to notice, and most
   * tests assert on a store or a spy and never read the result. A rejection fails the test that
   * awaited the dispatch, whatever it went on to assert.
   *
   * A chained dispatch that settles after the dispatches above it have answered, as a verb a
   * handler starts and does not await does, has no dispatch left to reject: its fault is raised
   * by the next dispatch made at the top over the same context, before that one runs.
   *
   * @throws MountayaElementsError naming the tool and the schema's issues.
   */
  override async dispatchUnsafe(ctx: TCtx, name: string, rawInput: unknown): Promise<ToolResult> {
    const held = this.scoped.has(ctx) ? undefined : this.late.get(ctx)?.shift();
    if (held !== undefined) {
      throw held;
    }

    // The handler is handed a context of this dispatch's own, whose prototype is the caller's,
    // so every member (a late-bound getter included) reads as the caller's does. The object
    // `Object.create` answers is typed `any` by the platform, and its prototype is a TCtx.
    const scoped: TCtx = Object.create(ctx);
    const faults: MountayaElementsError[] = [];
    this.scoped.add(scoped);
    this.scopes.set(scoped, faults);

    let result: ToolResult;
    try {
      result = await super.dispatchUnsafe(scoped, name, rawInput);
    } finally {
      this.scopes.delete(scoped);
    }

    // A fault raised under this dispatch belongs to a verb its handler chained into through
    // `ctx.bus`. The chained dispatch rejected, and a handler that awaited it met a throw the bus
    // turned into a refusal, so `result` is an `ok: false` nobody was meant to see. The fault is
    // raised again here, for the test that dispatched this verb, and handed up to the dispatch
    // this one was itself chained under.
    const fault = faults[0] ?? answerFault(name, this.outputs.get(name), result);
    if (fault !== null) {
      this.handUp(ctx, fault);

      throw fault;
    }

    return result;
  }

  /**
   * handUp hands a chained dispatch's fault to the nearest dispatch in flight it was chained
   * under, found along the context's prototypes, or holds it for the next dispatch at the top
   * where every one of them has answered. A dispatch made at the top hands nothing up.
   */
  private handUp(ctx: object, fault: MountayaElementsError): void {
    // The deepest context a dispatch handed its handler is the top dispatch's, and its prototype
    // is the context that dispatch was made over.
    let top: object | null = null;
    for (let at: object | null = ctx; at !== null; at = Object.getPrototypeOf(at)) {
      const scope = this.scopes.get(at);
      if (scope !== undefined) {
        scope.push(fault);

        return;
      }

      if (this.scoped.has(at)) {
        top = Object.getPrototypeOf(at);
      }
    }

    if (top !== null) {
      const held = this.late.get(top);
      if (held === undefined) {
        this.late.set(top, [fault]);
      } else {
        held.push(fault);
      }
    }
  }
}

/**
 * createCheckedToolBus builds a bus that holds every `ok` answer to the `output` schema of the
 * tool that gave it, and is otherwise the bus `new ToolBus` builds from the same options.
 *
 * A dispatch whose answer is outside that schema rejects, naming the tool and the schema's
 * issues, and so does every dispatch it was chained under that is still out. A fault no such
 * dispatch is left to raise is raised by the next dispatch made over the same context. A tool
 * that states no `output` is not checked.
 */
export const createCheckedToolBus = <
  TCtx extends ToolBusContext,
  TInputs extends object = ToolDispatchRegistry,
  TOutputs extends object = ToolOutputRegistry,
>(
  options: ToolBusOptions = {},
): ToolBus<TCtx, TInputs, TOutputs> => new CheckedToolBus<TCtx, TInputs, TOutputs>(options);
