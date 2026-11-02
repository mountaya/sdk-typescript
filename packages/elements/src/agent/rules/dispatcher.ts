import type { AgentClientToolManifest } from "@mountaya/client";

/**
 * What the agent loop needs from a tool layer, and nothing more.
 *
 * Typing the loop in `@mountaya/studio`'s own vocabulary (`ToolBus<StudioToolContext>`,
 * `captureStudioState`, `recoveryFor`) would make an AGENT PROTOCOL a function of one product's
 * store. It is not: the run lifecycle, the confirmation gate, the transcript and the wire shapes
 * are the same for a studio, for a host driving their own tools, and for whatever the next
 * surface turns out to be. Only the tools differ.
 *
 * So the loop asks for the two methods it calls and the two questions it asks, structurally.
 * `@mountaya/studio`'s bus satisfies `ToolDispatcher` by having the right shape rather than by
 * importing anything from here, which is what lets the studio depend on the elements and not the
 * other way round. A host wiring their own tools implements these members and gets the same
 * loop.
 */

/**
 * ToolManifestEntry is the model-facing description of one available tool.
 *
 * `inputSchema` is typed as the wire's own `parameters` rather than as a JSON Schema of our
 * making, because that is the only place it goes: `AgentEngine` maps a manifest straight onto
 * the gateway's client-tool list. A stricter type here would be a second opinion about a shape
 * the API already states.
 */
export interface ToolManifestEntry {
  capability: string;
  description: string;
  inputSchema: AgentClientToolManifest["parameters"];
  name: string;
  /**
   * Whether the tool only reads state and changes nothing. Absent means unknown, which every
   * consumer must treat as "may mutate": a run uses it to decide what its transcript may safely
   * drop, and guessing wrong there erases the record of a real change.
   */
  readOnly?: boolean | undefined;
  requiresConfirmation: boolean;
}

/**
 * ToolDispatchResult is the outcome of one dispatched tool call, as the loop reads it.
 *
 * The structural half of `@mountaya/studio`'s `ToolResult`: a success carries the summary the
 * transcript shows, a failure the technical `error` and, when the layer classified it, a stable
 * `code`. The loop branches on `confirmation-denied` and forwards everything else verbatim.
 */
export type ToolDispatchResult =
  | { data?: unknown; ok: true; summary: string }
  | { code?: string | undefined; error: string; ok: false };

/**
 * ToolDispatcher is the tool layer the loop drives: what is on offer, and how to run one.
 *
 * Two members, because two is what the loop calls. `manifest` is asked for the tools a set of
 * capabilities permits, narrowed to a routed surface when the host supplies one;
 * `dispatchFromModel` runs one by name with the model's input and is the SOLE executor: the loop
 * never touches a store, a map or a transport of its own.
 */
export interface ToolDispatcher<TContext> {
  manifest(capabilities: ReadonlySet<string>, surface?: ReadonlySet<string>): ToolManifestEntry[];
  dispatchFromModel(context: TContext, name: string, input: unknown): Promise<ToolDispatchResult>;
}

/**
 * AgentToolContext is the part of a host's execution context the loop itself reads.
 *
 * One field. Everything else a tool needs (a client, a store, a map) the host put in the
 * context and the host's own handlers read back out; the loop carries it from `dispatchFromModel`
 * to the handler without looking inside. `capabilities` is the exception because the loop builds
 * the manifest, and what is on offer is a function of what the reader may do.
 */
export interface AgentToolContext {
  capabilities: ReadonlySet<string>;
}

/**
 * StateDelta is how a host says what its own state did while a tool ran.
 *
 * A seam rather than a call, because "what moved" is a question only the host can answer: a
 * studio compares a fingerprint of its stores, another surface might compare a route or a
 * document revision. The loop captures before, captures after, and forwards whatever `diff`
 * returns to the transcript. It never inspects the value, which is why `TSnapshot` is the
 * host's to choose while the delta is a plain record: the snapshot is private and the delta is
 * uploaded.
 *
 * Absent, a run simply reports no delta, which is the right answer for a host with no state to
 * report rather than an error.
 */
export interface StateDelta<TContext, TSnapshot = unknown> {
  capture(context: TContext): TSnapshot;
  diff(before: TSnapshot, after: TSnapshot): Record<string, unknown> | undefined;
}

/**
 * RecoveryLookup answers "a call to this tool failed with this code: what should the model try
 * instead?".
 *
 * The studio's routing tables implement it; a host without a recovery policy omits it and the
 * failure is reported bare.
 */
export type RecoveryLookup = (tool: string, code?: string) => string | undefined;
