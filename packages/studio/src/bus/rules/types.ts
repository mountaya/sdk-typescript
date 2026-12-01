import * as z from "zod";

import type { AgentToolErrorCode } from "@mountaya/client";

/**
 * The vocabulary a studio mutation surface is spoken in.
 *
 * Everything here is generic over `TCtx`, the execution context a host threads into its
 * handlers. That parameter is the whole reason this module can be published: the context is
 * the one part of a tool bus that is irreducibly the host's (Mountaya's studio threads a map
 * client, a UI store and a query cache through it, an integrator will thread whatever their
 * application holds), while the dispatch machinery, the capability gate, the confirmation
 * protocol and the result shape are the same for everyone.
 *
 * Nothing here imports a renderer or React, and `@mountaya/client` is named for one type, the
 * wire's failure codes, which erases. A tool is a name, a Zod schema and a function;
 * `boundary.test.ts` keeps it that way.
 */

/**
 * toolCapabilitySchema is the capabilities this package can mean on its own behalf.
 *
 * `authenticated` is "there is a session"; `editor` is "this surface may change the resource".
 * They are Zod-first because a host derives them from an auth context and may want to parse
 * what it derived.
 *
 * The set is deliberately small. A vocabulary is only useful where both sides agree on what a
 * word denotes, and these are the only ones a package that knows nothing about a host's
 * authorization model can define. Anything past them, such as a surface class, what an
 * agreement covers or a membership role, belongs to whoever grants it.
 */
export const toolCapabilitySchema = z.enum(["authenticated", "editor"]);

/**
 * ToolCapability gates which tools are available to a surface: the ones above, plus whatever a
 * host's own model adds.
 *
 * The `(string & {})` arm is what makes the union open while keeping the published values in
 * autocomplete: a host declaring `capability: "embedding"` on its own tool is legal, and a host
 * reaching for `"editor"` still gets it offered. The gate itself is a `Set.has` over strings and
 * never narrows, so an unknown capability is refused rather than mistaken for a known one.
 *
 * A host with a closed vocabulary of its own states it in one place: declare a Zod enum over
 * every capability it grants and thread it through its own tool type, which is how a host
 * names the surfaces this package has no business naming.
 */
export type ToolCapability = z.infer<typeof toolCapabilitySchema> | (string & {});

// Named `ToolCapability` rather than `Capability`, and the prefix is load-bearing rather
// than decorative. `@mountaya/client` publishes a `Capability` of its own, drawn from the
// contract, and it means a product an organization HOLDS: `studio-online`, `publishing`, `tiles`,
// `data`, `studio-embedded`, `white-label`. This one means which TOOLS a surface may reach,
// which is a different question with a different answer set, and a consumer installs both
// packages.
// `src/wireVocabulary.test.ts` compiles the two barrels against each other and fails on a
// bare name that means two things.

/**
 * confirmationToneSchema is the closed vocabulary of confirm treatments a tool may
 * ask its prompt to wear. It names the CONSEQUENCE, and the confirm surface owns the
 * paint, so a tool never hard-codes a color:
 *
 * - "destructive": data is removed or a grant is revoked.
 * - "cautionary": nothing is lost, but a live side effect follows that the user
 *   cannot silently walk back (a chain re-shape, a re-route).
 * - "affirmative": a benign confirmation the user is simply being asked to own.
 *
 * Zod-first because it is a value enum shared across the tool definitions, the bus,
 * and the confirm surface. Absent on a policy, the tone is "destructive": the confirm
 * gate exists for consequential verbs, so the loudest treatment is the safe default and
 * a softer one is an explicit opt-in.
 */
export const confirmationToneSchema = z.enum(["affirmative", "cautionary", "destructive"]);

/**
 * ConfirmationTone is the treatment a confirm prompt wears, derived from
 * {@link confirmationToneSchema}. See the schema's JSDoc for each member's meaning.
 */
export type ConfirmationTone = z.infer<typeof confirmationToneSchema>;

/**
 * ConfirmationValues are the interpolation values a confirm prompt's copy keys are
 * resolved with, so a body can name the entities it is about to act on ("Merge
 * {{name}} into {{nextName}}") instead of describing them generically. A value the
 * entry does not reference is ignored, and a placeholder with no value renders as-is
 * rather than throwing.
 */
export type ConfirmationValues = Record<string, string | number>;

/**
 * toolConfirmationSchema is the Zod source of truth for a tool's confirmation
 * policy. Every copy field is a key the confirm surface resolves, never raw copy:
 * this package carries no strings and does not translate.
 *
 * - acknowledgeLabel, when present, demands the user tick an "I understand…"
 *   checkbox before the confirm control enables, reserved for the highest-stakes
 *   tools so a stray click cannot destroy something.
 * - titleLabel / descriptionLabel override the dialog's title and body so each
 *   destructive tool reads with its own resource-specific copy; absent, the surface
 *   falls back to the tool's description and a generic title.
 * - confirmLabel overrides the confirm button's label.
 * - tone selects the prompt's treatment (see {@link confirmationToneSchema}) and
 *   defaults to "destructive" when absent.
 *
 * A tool that supplies an empty object keeps the generic prompt; the empty form is the
 * explicit declaration that the generic prompt is the intended experience. A host may
 * introspect this schema at manifest time, so the contract is machine-readable rather
 * than implicit.
 */
export const toolConfirmationSchema = z.object({
  acknowledgeLabel: z.string().optional(),
  confirmLabel: z.string().optional(),
  descriptionLabel: z.string().optional(),
  titleLabel: z.string().optional(),
  tone: confirmationToneSchema.optional(),
});

/**
 * ToolConfirmation is the confirmation policy a destructive tool attaches to
 * itself, derived from toolConfirmationSchema.
 */
export type ToolConfirmation = z.infer<typeof toolConfirmationSchema>;

/**
 * ConfirmationRequest describes a destructive (requiresConfirmation) tool the
 * bus is about to run. The bus passes it to the context's confirm gate so the
 * application (or an agent host) can prompt for approval before the handler runs.
 *
 * The bus forwards the tool's policy two ways: `acknowledge` carries the whole policy
 * object, and the policy's display keys are also flattened onto the request as
 * `titleLabel` / `descriptionLabel` / `confirmLabel` so a surface resolves the dialog's
 * copy without reaching into the nested policy. `cancelLabel` optionally overrides the
 * cancel copy. All are keys, absent for a tool that keeps the generic prompt; a host
 * that builds a request by hand supplies a pre-resolved `description` and omits them.
 */
export interface ConfirmationRequest {
  acknowledge?: ToolConfirmation | undefined;
  cancelLabel?: string | undefined;
  confirmLabel?: string | undefined;
  description: string;
  descriptionLabel?: string | undefined;
  input: unknown;
  name: string;
  titleLabel?: string | undefined;
  tone?: ConfirmationTone | undefined;
  values?: ConfirmationValues | undefined;
}

/**
 * TabSurface is the narrow window onto a host's tab strip a tool handler needs: reveal
 * the co-pilot panel, switch the active tab, open a new one (returning its id), or close
 * one. A host injects it so the tab tools never reach into a specific store: the bus
 * stays the single mutation surface and the tab state stays a host detail. Optional,
 * since a surface with no tab strip omits it and those tools return a structured failure
 * rather than throwing.
 */
export interface TabSurface {
  addCopilotTab: () => string;
  closeCopilotTab: (tabId: string) => void;
  /** countOpen returns the number of co-pilot tabs currently open. */
  countOpen: () => number;
  /**
   * hasTab reports whether the strip holds a tab under `tabId`: a conversation that is open, or
   * a pseudo-tab the strip shows.
   *
   * It is what lets `studio.tabs.switch` and `studio.tabs.close` answer `not-found` for an id
   * that names no tab, where `setActiveTab` and `closeCopilotTab` report nothing
   * back. A strip that states none is not asked, and the two verbs answer success for an id
   * they could not check. The search pseudo-tab is always there, so `studio.tabs.switch` shows
   * it without asking.
   *
   * @default undefined, and no id is refused as unknown
   */
  hasTab?: ((tabId: string) => boolean) | undefined;
  /**
   * openCopilot reveals the co-pilot and returns the id of the tab it
   * activated. Idempotent focus-or-open: it activates an existing conversation when one
   * is open and opens one when none is, so a repeated request always lands on the panel
   * rather than silently hitting the open-tab cap.
   */
  openCopilot: () => string;
  /**
   * reset clears the co-pilot for a switched-to resource: it closes every thread so the
   * leaving resource's conversation cannot leak into the next one, then lands on the
   * default tab so the panel stays closed until asked again.
   */
  reset: () => void;
  setActiveTab: (tabId: string) => void;
}

/**
 * ViewerPreferences is how the person reading this studio wants measurements and copy
 * rendered. Every field is optional because a host hydrates them from a profile that may
 * carry none of them, and each consumer falls back to its own default rather than to a
 * shared one: an absent `length` is "this viewer has not said", not "metric".
 *
 * `UnitFormatOptions` on `@mountaya/elements` is the resolved form of every field: a formatter
 * needs an answer for each, so `resolveViewerUnits` fills the gaps and the sparse shape never
 * reaches one.
 */
export interface ViewerPreferences {
  /** A BCP 47 tag. Chooses the decimal separator and the localized unit name. */
  language?: string | undefined;
  length?: "metric" | "imperial" | undefined;
  /** The FORM a travel rate is stated in. The system still comes from `length`. */
  pace?: "per-time" | "per-distance" | undefined;
  slope?: "degrees" | "percentage" | undefined;
  temperature?: "celsius" | "fahrenheit" | undefined;
}

/**
 * ViewerSeam is the narrow window onto whoever is reading this studio: who they are, what
 * the host currently extends to them, and how they want measurements rendered.
 *
 * Three questions, one answer a surface can change, and a subscription. `setPreferences` is
 * the one WRITE.
 *
 * The questions: `getUserId` answers "is this mine?" (an edit lock's holder, a collection's
 * author, the creator of a personal resource). `hasEntitlement` answers "does this person's
 * agreement cover this surface?".
 * `getPreferences` lets a confirm prompt state a distance in the units the rest of the editor
 * shows. Nothing else about a session belongs to a tool.
 *
 * The write belongs HERE rather than on a seam of its own, and the reason is `subscribe`. It
 * writes exactly the state the reads read, and that state is the one thing on this interface
 * that changes under a session that stays put, so a second seam would be one object a host
 * wires separately, notifying listeners registered on the first. What would be wrong is a write
 * to something this seam does not also READ; there is none, and a reviewer adding one should
 * treat this paragraph as the argument against it.
 *
 * It is deliberately NOT a store. A host's identity store also carries how the session was
 * established (an email-verification flag, an identity provider's traits and metadata, the
 * setters a bootstrap calls), and none of that is a studio concern. Publishing the store
 * would put one identity provider's session vocabulary in every consumer's types; publishing
 * the three questions instead lets a host answer them from whatever it already has.
 *
 * Every member is a FUNCTION, not a value, and that is the load-bearing part. A host builds
 * its context once and hands the same object to every dispatch, so anything captured by
 * value is captured at mount, and entitlement is precisely what is not settled then, since
 * membership in an organization resolves from a lookup that lands after bootstrap. A
 * handler that read a snapshot would refuse a member the surface already offers.
 */
export interface ViewerSeam<TEntitlement extends string = string> {
  getPreferences: () => ViewerPreferences | null;
  getUserId: () => string | null;
  /**
   * hasEntitlement asks whether the host extends a named entitlement to this viewer right
   * now, such as a product the viewer's agreement covers or a membership.
   *
   * Distinct from `ToolBusContext.capabilities`, and the difference is what each describes.
   * `capabilities` is what the SURFACE is: an embed grants `embedding` for as long as it is an
   * embed, so the bus can settle it once and gate on a `Set`. This is what the PERSON
   * holds, which changes under a session that stays put.
   *
   * The vocabulary belongs to the host, for the same reason `ToolCapability` leaves what an
   * agreement covers to whoever grants it. A host with a closed set of its own states it once
   * as a Zod enum and binds it through `TEntitlement`, so a typo is a type error rather than a
   * silent `false`.
   */
  hasEntitlement: (entitlement: TEntitlement) => boolean;
  /**
   * setPreferences records a viewer's measurement choices, as a PARTIAL: a surface changing
   * the length system says only that, and the host folds it onto whatever it already held.
   *
   * The one member that is not a question, and it is on this interface because it writes the
   * state `getPreferences` reads and `subscribe` reports, as {@link ViewerSeam} argues. Where the
   * host PUTS it is the host's business: a signed-in studio persists it against the account, an
   * embed keeps it for the session, and a viewer built by `createStaticViewer` drops it.
   *
   * Total, like every seam in this family: a host that cannot store a preference does nothing
   * rather than throwing, and "the choice did not stick" is a state the surface already renders
   * by reading the value back.
   */
  setPreferences: (partial: ViewerPreferences) => void;
  /**
   * subscribe registers a listener for any change to the answers above, and returns the
   * unsubscribe.
   *
   * Every other member is a function so it can be READ late: the context is built once per
   * mount and a membership resolves after it. That is exactly right for a handler, which runs on
   * demand and wants the answer as of now. It is not enough for a surface: a component that
   * calls `hasEntitlement` during render is correct once and then stale, and the surfaces that
   * gate on this are the ones a session changes underneath (an invitation accepted in another
   * tab, an agreement that starts covering a product, a membership that resolves a beat after
   * the studio mounts).
   *
   * The signature is `useSyncExternalStore`'s deliberately, so a host holding this in any store
   * passes its own `subscribe` unchanged and a host holding constants passes one that never
   * fires. Required rather than optional: an optional subscription is one a component cannot
   * rely on, so every reader would need a stale path as well as a live one.
   */
  subscribe: (onChange: () => void) => () => void;
}

/**
 * ToolBusContext is the minimum a host's execution context must provide for the bus to do
 * its job, and the only part of that context this package is entitled to know about.
 *
 * Its members are what the bus itself reads of a context before a handler runs: `capabilities`,
 * to refuse a tool the caller was never granted, and `confirm`, called before a destructive one.
 * A tool's `precondition` and everything a handler touches (a map, a store, a cache) read the
 * host's own context, and none of it appears here.
 *
 * `confirm` is optional, and its absence is a REFUSAL rather than a bypass: a bus with no
 * confirm gate declines every tool that requires confirmation. That is what lets a read-only
 * surface omit the gate entirely and still be safe by construction, instead of relying on
 * nobody having registered a destructive tool.
 */
export interface ToolBusContext {
  capabilities: ReadonlySet<ToolCapability>;
  confirm?: ((request: ConfirmationRequest) => Promise<boolean>) | undefined;
}

/**
 * ToolDispatchRegistry maps every registered tool name to its raw (pre-parse) input
 * type. It is declared empty here and populated by a host via interface augmentation
 * (`declare module "@mountaya/studio"`), so this module stays a leaf (it never
 * imports the registry that knows the tools) while a handler chaining through the
 * context's bus still sees the full name union and each tool's input shape. Without an
 * augmentation present it is empty: {@link KnownToolInput} answers `unknown` for every name,
 * and the typed `dispatch` of a {@link ToolBusDispatch} left at this default takes no name, so
 * `dispatchUnsafe` is the entry point until the registry is augmented or the inputs are named.
 */
// oxlint-disable-next-line typescript/no-empty-interface -- the empty body is the augmentation seam: a host fills it via declaration merging, and an interface (not a type alias) is what `declare module` can merge into.
export interface ToolDispatchRegistry {}

/**
 * KnownToolInput resolves a tool name to its raw (pre-parse) input type from the
 * augmented registry, or `unknown` for a name the registry does not carry (the
 * loose-seam fallback, and the type a dynamically-built name resolves to).
 */
export type KnownToolInput<TName> = TName extends keyof ToolDispatchRegistry
  ? ToolDispatchRegistry[TName]
  : unknown;

/**
 * ToolOutputRegistry maps every registered tool name to the `data` its answer holds. It is the
 * second augmentation seam, beside {@link ToolDispatchRegistry} and declared empty for the same
 * reason: a host fills it by interface augmentation (`declare module "@mountaya/studio"`), so
 * this module names no tool and a dispatch through the context's bus still answers each verb's
 * own data.
 *
 * A registry of its own, because what a tool takes and what it answers are separate questions. A
 * host that augments the inputs alone has its names and payloads checked and reads every
 * answer's `data` as `unknown`, which is what a dispatch answers wherever this map does not hold
 * the name.
 */
// oxlint-disable-next-line typescript/no-empty-interface -- the empty body is the augmentation seam. A host fills it by declaration merging, and an interface (not a type alias) is what `declare module` can merge into.
export interface ToolOutputRegistry {}

/**
 * KnownToolOutput resolves a tool name to the `data` its answer holds, read from the augmented
 * {@link ToolOutputRegistry}, or `unknown` for a name the registry does not carry: a tool whose
 * contract states no output, and every name while the registry is not augmented.
 */
export type KnownToolOutput<TName> = TName extends keyof ToolOutputRegistry
  ? ToolOutputRegistry[TName]
  : unknown;

/**
 * unstated keys the answer of a name an outputs map does not hold. A symbol, so no tool name can
 * spell it, and declared only: it names a type and no value exists behind it.
 */
declare const unstated: unique symbol;

/**
 * ToolSuccess is the `ok` arm of {@link ToolResult}: a summary, and the data of type `TData`.
 */
type ToolSuccess<TData = unknown> = Extract<ToolResult<TData>, { ok: true }>;

/**
 * ToolSuccessByName is an outputs map read as `ok` answers: each name to the {@link ToolSuccess}
 * holding its data, and {@link unstated} to the `ok` answer of every other name.
 *
 * A mapped type rather than `ToolResult<TOutputs[TName]>` written at the dispatch itself, because
 * each entry here is resolved once per name. A result parameterised by a name still to be
 * inferred stays unresolved, and nothing but the bus's own answer is assignable to it.
 */
type ToolSuccessByName<TOutputs> = { [K in keyof TOutputs]: ToolSuccess<TOutputs[K]> } & {
  [unstated]: ToolSuccess;
};

/**
 * ToolResultOf is what a dispatch of `TName` answers on a bus whose outputs are `TOutputs`: the
 * {@link ToolResult} of that verb's data, and a plain {@link ToolResult} for a name the map does
 * not hold.
 *
 * The arms ahead of the lookup are the names the compiler cannot match. No name at all is the
 * typed dispatch of a bus whose registry is not augmented, and the whole of `string` is a name
 * built at run time. Each answers `data` as `unknown`, whatever the map holds.
 *
 * The refusal is an arm of its own beside the lookup, and the lookup holds the `ok` arms alone.
 * A {@link ToolFailure} is therefore the answer of every verb while the name is still to be
 * resolved: a wrapper generic in the name returns a refusal of its own as written, and so does a
 * hand-written dispatch that refuses everything. A value that answers one `ok` shape under every
 * name is held to the lookup, and is refused with the two types named where a verb states data
 * it does not carry. A refusal held inside each entry would cost both: to relate such a value the
 * compiler intersects every verb's whole result, and over a map of many data types it gives up
 * with TS2590, which names neither type and is reported for the first such value of a program
 * alone.
 *
 * The `string` arm is also what makes `TOutputs` a way of READING a bus and no part of its
 * identity. TypeScript compares two instantiations of one generic interface with the method's
 * own type parameter erased, where every dispatch answers the plain result, so a dispatch slice
 * typed with one outputs map is assignable to a slot typed with another. A host that names no
 * outputs hands its `bus.dispatcher` to a studio context as it stands. A value of another type,
 * a bus instance or an object literal among them, is compared member by member, and there the
 * answers have to agree.
 *
 * Published for a wrapper that forwards a name it has not resolved. A function generic in the
 * name returns this type to hand its caller what the bus answered: a `ToolResult` written over
 * `TOutputs[TName]` is another unresolved type, and the bus's answer is not assignable to it.
 *
 * @example
 * ```ts
 * interface Inputs {
 *   "acme.route.measure": { routeId: string };
 * }
 * interface Outputs {
 *   "acme.route.measure": { meters: number };
 * }
 * declare const dispatcher: ToolBusDispatch<ToolBusContext, Inputs, Outputs>;
 * declare const context: ToolBusContext;
 *
 * const dispatch = <TName extends keyof Inputs & string>(
 *   name: TName,
 *   input: Inputs[TName],
 * ): Promise<ToolResultOf<Outputs, TName>> => dispatcher.dispatch(context, name, input);
 *
 * const measured = await dispatch("acme.route.measure", { routeId: "r-1" });
 * console.log(measured.ok ? measured.data.meters : measured.error);
 * ```
 */
export type ToolResultOf<TOutputs, TName> = [TName] extends [never]
  ? ToolResult
  : string extends TName
    ? ToolResult
    : | ToolFailure
      | ToolSuccessByName<TOutputs>[[TName] extends [keyof TOutputs]
          ? TName & keyof TOutputs
          : typeof unstated];

/**
 * ToolBusDispatch is the structural slice of the bus a chained handler reaches for: the
 * dispatch surface alone. Declared here rather than imported from the bus so this
 * module stays a leaf: a context shapes how the bus looks to a handler without inverting
 * the dependency edge that would make the two a circular pair.
 *
 * `TInputs` maps each tool name to its raw input, defaulting to
 * {@link ToolDispatchRegistry} (the map a host augments), so a handler reaching the
 * context's bus sees the full name union and each tool's input on `dispatch`. Until a host
 * augments it that map is empty, and `dispatch` takes no name.
 *
 * `TOutputs` maps each tool name to the `data` its answer holds, defaulting to
 * {@link ToolOutputRegistry}, the second map a host augments. `dispatch` answers the
 * {@link ToolResult} of the named verb's data, so a reader takes a member of it after `ok` with
 * no narrowing of its own, and a name the map does not hold answers `data` as `unknown`. The
 * bus parses no answer: the type is held by each handler being typed by its contract's `output`,
 * and by the testing bus, which checks every answer against that schema.
 *
 * `dispatch` is the typed entry point: a known literal name and its matching raw input,
 * with a stray field or wrong name a compile error at the call site. `dispatchUnsafe` is
 * the escape hatch for a dynamically-built name (an agent routing a model's
 * tool-call, a bridge mapping a postMessage type) where the name is a runtime `string`
 * the compiler cannot match against the union, and its answer is a plain {@link ToolResult}.
 * A concrete bus always provides both, so the member is required, not optional.
 */
export interface ToolBusDispatch<
  TCtx,
  TInputs extends object = ToolDispatchRegistry,
  TOutputs extends object = ToolOutputRegistry,
> {
  // The constraint is `object`, not `Record<string, unknown>`, and that is load-bearing
  // rather than loose. `ToolDispatchRegistry` is an empty INTERFACE (the shape `declare
  // module` can merge into), and an empty interface has no index signature, so it fails a
  // `Record<string, unknown>` constraint in any program that has not augmented it. A host
  // whose augmentation is always in the same program would never see it; a consumer who takes
  // the default without registering tools would meet it at once.
  dispatch<TName extends keyof TInputs & string>(
    ctx: TCtx,
    name: TName,
    rawInput: TInputs[TName],
  ): Promise<ToolResultOf<TOutputs, TName>>;
  dispatchUnsafe(ctx: TCtx, name: string, rawInput: unknown): Promise<ToolResult>;
}

/**
 * BusOnlyToolErrorCode is a failure code the bus raises and the wire never carries: one that
 * describes the studio or a missed pointer gesture rather than the request. `toWireErrorCode`
 * reports each as `internal`.
 */
type BusOnlyToolErrorCode = "no-api" | "no-map" | "no-session" | "split-on-end" | "split-too-far";

/**
 * busOnlyToolErrorCodes is every {@link BusOnlyToolErrorCode}, each keyed by itself: the set as a
 * value, for the suite that holds the bus's codes against the wire's.
 *
 * The `satisfies` clause fails `tsc` in both directions, so the union and this literal are one
 * list: a member the union gains leaves a missing key, and a key the union does not declare is
 * an excess property.
 */
export const busOnlyToolErrorCodes = {
  "no-api": "no-api",
  "no-map": "no-map",
  "no-session": "no-session",
  "split-on-end": "split-on-end",
  "split-too-far": "split-too-far",
} as const satisfies { [K in BusOnlyToolErrorCode]: K };

/**
 * toolErrorCodes is every code {@link toolErrorCodeSchema} accepts, each keyed by itself: the
 * contract's `AgentToolErrorCode` and the bus's own {@link BusOnlyToolErrorCode}.
 *
 * The `satisfies` clause fails `tsc` in both directions: a code the contract adds leaves a
 * missing key, and a code neither side declares is an excess property of the literal. Listed in
 * the order the schema's `options` report them.
 */
const toolErrorCodes = {
  canceled: "canceled",
  "capability-denied": "capability-denied",
  "collab-locked": "collab-locked",
  "confirmation-denied": "confirmation-denied",
  "confirmation-timeout": "confirmation-timeout",
  conflict: "conflict",
  "draft-open": "draft-open",
  "edit-in-progress": "edit-in-progress",
  forbidden: "forbidden",
  internal: "internal",
  "invalid-input": "invalid-input",
  "limit-reached": "limit-reached",
  "no-api": "no-api",
  "no-map": "no-map",
  "no-session": "no-session",
  "not-found": "not-found",
  "rate-limited": "rate-limited",
  "split-on-end": "split-on-end",
  "split-too-far": "split-too-far",
  timeout: "timeout",
  unavailable: "unavailable",
  "unknown-tool": "unknown-tool",
  "upgrade-required": "upgrade-required",
} as const satisfies { [K in AgentToolErrorCode | BusOnlyToolErrorCode]: K };

/**
 * toolErrorCodeSchema is the closed vocabulary of machine-readable failure codes a
 * ToolResult may carry, the Zod source of truth so a consumer branches on a stable code
 * rather than substring-matching the human-readable message. Its members are
 * {@link toolErrorCodes}, and every one has a real producer:
 *
 * - "canceled": the run was ended by its caller before it produced its answer, such as a
 *   recording a cancel, a close or a newer recording stopped. Its own code rather than
 *   "internal" because nothing went wrong, and apart from "confirmation-denied", which is a
 *   prompt declined before anything ran.
 * - "capability-denied": the context lacks the tool's capability gate.
 * - "collab-locked": a collaborator holds the entity's soft-lock (a REMOTE peer),
 *   distinct from "edit-in-progress", which is the LOCAL one-edit-at-a-time gate.
 * - "confirmation-denied": the confirm gate rejected, or was absent for a destructive tool.
 * - "confirmation-timeout": a destructive server-side confirmation window elapsed with no
 *   answer. Separate from "confirmation-denied" because nobody refused: re-asking is
 *   reasonable here and rude after a refusal.
 * - "conflict": a write lost a revision race (a 409), or a segment's or a waypoint's commit
 *   was asked with another draft while the create of that entity is still out, in which case
 *   no request is made.
 * - "draft-open": a persisted-only verb was asked for while a draft owns the editor.
 * - "edit-in-progress": another authoring engine is already armed, or a split pick is.
 * - "forbidden": the caller is not allowed to perform the action (a 403).
 * - "internal": an unclassified handler throw or failure (the catch-all).
 * - "invalid-input": the schema rejected the raw input, or a server validation did (a 400).
 * - "limit-reached": a ceiling was reached: one the agreement sets (its seats, its published
 *   itineraries, its monthly allowance), the itineraries a personal space keeps, or the co-pilot
 *   tabs the studio keeps open. An API refusal is one when an entry carries `LIMIT_REACHED` (a
 *   429 naming no wait) or when a 429 names a wait longer than a minute, and a retry soon does
 *   not lift it.
 * - "no-api": the handler needs a data seam the host did not supply. It, "no-map" and
 *   "no-session" are the only refusals that describe the STUDIO rather than the request, and
 *   they are codes for the same reason every other member is: a surface that can name the
 *   category can say something useful ("the studio isn't connected"), where a handler's own
 *   `error` string is written for a log and an agent, and a surface rendering it would be
 *   showing a reader a sentence nobody translated.
 * - "no-map": the action drives the map and no map is mounted. Transient by nature: the
 *   canvas is still loading, so the surface answers "try again in a moment" rather than
 *   reporting a fault.
 * - "no-session": the session, draft, wizard or pick the action acts on is not open. The
 *   editor is one-at-a-time in several places, and a verb aimed at a closed one is an
 *   ordering mistake rather than a failure of the thing it names.
 * - "not-found": the targeted resource does not exist (a 404).
 * - "rate-limited": the caller exceeded a per-minute rate limit (a 429 not coded `LIMIT_REACHED`
 *   naming no wait, or a wait of a minute or less), which a moment's wait clears.
 * - "split-on-end": a split point resolved to the very start or end of a segment, where
 *   cutting would produce an empty half. Its own code because the surface answers it with
 *   "aim further along the line", which a category alone cannot say.
 * - "split-too-far": a split point landed further from the line than the pointing
 *   tolerance allows. The fix is "click nearer the itinerary", not "aim elsewhere along it".
 * - "timeout": the request outlived its budget (a 504). Its own code rather than
 *   "internal" because nothing is broken: the work was too large, so the surface answers
 *   with what would make it smaller.
 * - "unavailable": the device or the page does not give what the action needs, such as a
 *   position the device cannot determine or a page with no geolocation. Its own code rather
 *   than "internal" because the studio is whole, and apart from "forbidden", which is a
 *   permission the reader or the device refused.
 * - "unknown-tool": the dispatched name is not registered.
 * - "upgrade-required": the action needs a product the caller's agreement does not include.
 *
 * The gate codes reuse the spellings the bus's own dispatch event carries, so telemetry
 * and the structured result speak one vocabulary.
 *
 * One spelling, the contract's: every code is kebab-case. A code the contract's
 * `AgentToolErrorCode` also declares is spelled exactly as it is there, because an agent run
 * copies it onto the model's tool result verbatim. The ones {@link busOnlyToolErrorCodes} holds
 * (`no-api`, `no-map`, `no-session`, `split-on-end`, `split-too-far`) never reach the wire at
 * all: `toWireErrorCode` reports each as `internal`, the contract's code for a failure with no
 * more specific one.
 */
export const toolErrorCodeSchema = z.enum(toolErrorCodes);

/**
 * ToolErrorCode is the machine-readable failure code a ToolResult may carry, derived
 * from {@link toolErrorCodeSchema}.
 */
export type ToolErrorCode = z.infer<typeof toolErrorCodeSchema>;

/**
 * ToolResult is the structured outcome every handler returns: success carries a
 * human/model-readable summary (and optional data); failure carries an error string and,
 * when classified, a machine-readable {@link ToolErrorCode}. `code` is optional and
 * additive: an unclassified failure omits it, while a classified one carries it so a
 * consumer branches on the code rather than substring-matching the message. The bus
 * boundary stamps the gate codes; a handler stamps the codes it knows.
 *
 * **`summary` and `error` are MACHINE NARRATION and must never be rendered to a user.** They
 * are written for three readers and a person is none of them: a model deciding what to do next,
 * an event log, and whoever is reading that log. They are in English because this package has no
 * language (it ships no strings and takes no locale), so a surface that put one on screen would
 * be showing a French reader an English sentence nobody translated, in a voice written for a
 * model. What a surface renders instead is `detail` when the server supplied one, and otherwise
 * its own copy for the `code`. `studio-react`'s boundary test refuses a render of either field.
 *
 * `detail` is the server's own already-localized sentence for the failure, lifted off the
 * error envelope. It is deliberately separate from `error`, which stays the technical
 * string analytics and an agent read. A code alone can only say a category
 * (`invalid-input`), while `detail` says which input and why, so a surface prefers it when
 * present and falls back to its own per-code copy when it is not. This package carries NO
 * strings: it forwards the server's verbatim and never translates.
 *
 * `data` is a required member where `TData` leaves `undefined` out, and an optional one
 * otherwise. So a reader of a verb whose data is an object takes a member of it after `ok` with
 * no narrowing of its own, and a handler that leaves the data out does not compile. A bare
 * `ToolResult`, whose data is `unknown`, and a `ToolResult<undefined>`, the answer of a verb with
 * no data, both hold it as optional: neither says there is anything to read.
 *
 * The condition tests the whole of `TData` at once, so a union is one answer and never one
 * result per member. It is written with `TData` on the checked side, against every value but
 * `undefined`, which is what lets TypeScript relate the results of two unresolved data types by
 * relating the data: a {@link Tool} stating an `output` is assignable to a bare one on that
 * account. The same test written as `undefined extends TData` puts the type on the far side,
 * where two unresolved types have to be identical.
 */
export type ToolResult<TData = unknown> =
  | ([TData] extends [NonNullable<unknown> | null]
      ? { data: TData; ok: true; summary: string }
      : { data?: TData | undefined; ok: true; summary: string })
  | { code?: ToolErrorCode | undefined; detail?: string | undefined; error: string; ok: false };

/**
 * ToolFailure is the refusal arm of {@link ToolResult}: an `error`, with a {@link ToolErrorCode}
 * when the failure is classified and the server's `detail` when it sent one.
 *
 * Named so a signature that can only fail says so: `isConfirmationWithheld` narrows to it, and a
 * handler's guard returns the failure, or null to carry on. An inline
 * `{ error: string; ok: false }` is the same shape only until the arm grows a member: a copy
 * without `code` fails to compile at the guard that sets one, which is the good case, and drops
 * the code from a refusal that passes through it, which is the silent one.
 */
export type ToolFailure = Extract<ToolResult, { ok: false }>;

/**
 * Tool is the unit of the bus: a stable namespaced name, a model-facing description, a
 * Zod input schema (→ runtime validation + types + JSON Schema), a capability gate, an
 * optional destructive-confirmation flag, an optional confirmation policy, and a handler
 * taking (ctx, input). `confirmation` is honored only when `requiresConfirmation` is set.
 *
 * `TCtx` is the execution context the host threads through: the one part of a tool that
 * cannot be published, and therefore the parameter that lets the rest of it be.
 *
 * The optional `TName` parameter pins `name` to a string literal. A bare `Tool<Ctx>`
 * leaves it the open `string`, while a definition supplying its own name lets a registry
 * require, at compile time, that each entry's key equals the tool's own name, so a typo
 * in either is a type error rather than a runtime drift a test has to catch.
 *
 * `agentHidden` opts a tool out of the model-facing manifest: a hidden tool stays fully
 * registered and dispatchable (a human click or an internal chain runs it as it runs
 * any other) and is refused only at the model entry point. It marks the tools a system
 * prompt categorically forbids, so the model is never even offered them rather than the
 * prompt alone holding the line.
 *
 * `TCapability` is how a host closes {@link ToolCapability} again on its own side. The published
 * union is open, because the words this package can define are not an authorization model;
 * a host that has one binds its own enum here once (`Tool<Ctx, TSchema, TName, MyCapability>`),
 * and a mistyped capability is then a compile error at the definition rather than a refusal at
 * runtime. It has to be a parameter rather than something a host narrows by intersecting: an
 * intersection stops being the same generic interface, and the comparison falls off the variance
 * path onto a structural one that `confirmationValues` cannot satisfy.
 *
 * `TOutput` is the Zod schema of the `data` the tool answers, and it types the handler: one that
 * returns other data, or none where the schema asks for some, does not compile. Left at its
 * default the data is `unknown` and the handler answers a plain {@link ToolResult}, so a tool
 * declared as a bare `Tool<Ctx>` compiles with or without an `output`.
 */
export interface Tool<
  TCtx,
  TSchema extends z.ZodTypeAny = z.ZodTypeAny,
  TName extends string = string,
  TCapability extends ToolCapability = ToolCapability,
  TOutput extends z.ZodTypeAny = z.ZodTypeAny,
> {
  agentHidden?: boolean | undefined;
  capability: TCapability;
  confirmation?: ToolConfirmation | undefined;
  /**
   * confirmationValues resolves the interpolation values the confirm surface fills this
   * tool's policy keys with, so a prompt can name the entities it is about to act on. It
   * runs AFTER the input parses and BEFORE the handler, with the same context the handler
   * will get, so it may read state to turn ids into names.
   *
   * It must produce a plain record and nothing else: no writes, no dispatch. A resolver
   * that throws costs only the interpolation: the prompt still opens, rendering its
   * placeholders verbatim, so a bad resolver can never turn a confirmable action into a
   * rejected dispatch.
   *
   * @default undefined, and the prompt renders its placeholders verbatim
   */
  confirmationValues?: ((ctx: TCtx, input: z.infer<TSchema>) => ConfirmationValues) | undefined;
  description: string;
  handler: (
    ctx: TCtx,
    input: z.infer<TSchema>,
  ) => ToolResult<z.infer<TOutput>> | Promise<ToolResult<z.infer<TOutput>>>;
  input: TSchema;
  name: TName;
  /**
   * output is the Zod schema of the `data` an `ok` answer holds, stated beside `input`.
   *
   * It is what the handler is typed by, and the bus that ships never parses with it: what a
   * handler returns is what a reader reads. The testing bus is where it runs, against every
   * answer of the tool. A verb that answers no data states `toolNoDataSchema`.
   *
   * It is transform-free for that reason. A schema that changes what it parses describes a value
   * no reader receives.
   *
   * @default undefined, and the data is `unknown`
   */
  output?: TOutput | undefined;
  /**
   * precondition answers what the tool refuses before it asks: a {@link ToolFailure} for a call
   * the tool can already tell it refuses, or null to carry on.
   *
   * The bus runs it after the input parses and before the confirmation, with the context the
   * handler gets, and runs it for a tool that asks nothing as well. A failure it answers is the
   * dispatch's answer: no prompt is raised and the handler never runs, so a reader is never asked
   * to approve what the tool then refuses. One that throws is answered as a handler that throws
   * is.
   *
   * It reads state and writes nothing, as `confirmationValues` does, and it answers at once: a
   * check that waits on a request is the handler's. The handler keeps every refusal it states
   * here, because what a precondition read can change while the reader is asked.
   *
   * @default undefined, and nothing is refused ahead of the confirmation
   */
  precondition?: ((ctx: TCtx, input: z.infer<TSchema>) => ToolFailure | null) | undefined;
  requiresConfirmation?: boolean | undefined;
}

/**
 * JsonSchema is a JSON Schema object as produced by `z.toJSONSchema`: the shape a
 * manifest renders a tool's input into for a model or a documentation page. Reusing Zod's
 * own type keeps a manifest entry assignable to a gateway's `parameters` object with no
 * cast.
 */
export type JsonSchema = z.core.JSONSchema.BaseSchema;

/**
 * StudioToolManifestEntry is the model/UI-facing description of one of the STUDIO's tools, with
 * the input schema rendered as JSON Schema.
 *
 * `Studio` in the name because `@mountaya/elements/agent` publishes a `ToolManifestEntry` of its
 * own, and the two are not the same shape: that one is what the agent SESSION consumes, typed
 * against the agent service's `parameters`, where this is what a studio PRODUCES, typed against
 * the studio's capability vocabulary and Zod's JSON Schema. One name for both would hand a
 * consumer importing the obvious one a type error several frames from the import.
 */
export interface StudioToolManifestEntry {
  capability: ToolCapability;
  description: string;
  inputSchema: JsonSchema;
  name: string;
  /**
   * Whether the tool only reads state and changes nothing. Absent means unknown, which
   * every consumer must treat as "may mutate": a run uses it to decide what its
   * transcript may safely drop, and guessing wrong there erases the record of a real
   * change.
   */
  readOnly?: boolean | undefined;
  requiresConfirmation: boolean;
}
