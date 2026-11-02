import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import { isConfirmationWithheld } from "../../bus/rules/confirmation.js";
import { failureFromThrown } from "../../bus/rules/errors.js";
import type { ToolFailure, ToolResultOf } from "../../bus/rules/types.js";
import { mintedShareToken } from "../../data/rules/toolResultData.js";
import { notifyListeners } from "../../rules/listeners.js";
import { layerToolContext, type StudioToolContext } from "../../viewer/rules/context.js";
import { issuedShareTokenSchema } from "../contracts/shareLink.js";
import type { ShareLinkTarget } from "../rules/link.js";
import {
  isRetryableShareLinkFailure,
  isShareLinkDisableSettled,
  type ShareLinkActions,
  type ShareLinkScope,
  shareLinkActions,
  tokenlessAnswerRefusal,
} from "../rules/shareLink.js";

/** The tools a share link runs, by name. */
type ShareLinkTool =
  | "studio.shareLink.disable"
  | "studio.shareLink.mint"
  | "studio.shareLink.rotate";

/** A management action of a share link: the two {@link ShareLinkActions} answers for. */
type ShareLinkAction = keyof ShareLinkActions;

/** What the engine asks for a link with: a read, or a create the reader pressed. */
type ShareLinkAsk = "mint" | "read";

/**
 * ShareLinkDispatch runs one of the tools a share link runs in the given context, and resolves
 * with the tool's result.
 *
 * The result holds that tool's own data, as {@link StudioToolOutputs} states it: an `ok` answer
 * of a mint and of a reset holds the share token, which is never empty. So the dispatch a host
 * hands over is one typed by the studio's outputs: a bus built with `StudioToolInputs` and
 * `StudioToolOutputs`, or a binding's own dispatch that answers each verb's data.
 *
 * The type is all that holds a host's own dispatch to that, and a bus parses no answer. So the
 * engine reads the token through `mintedShareToken`, whose rule for a token is the contract's:
 * an `ok` answer that holds none is no link. A mint answered so is the failure with nothing to
 * word (see {@link ShareLinkFailure}), and a reset answered so resolves `"refused"` (see
 * {@link ShareLinkEngine.rotate}).
 *
 * It takes the context because a reset and a disable run in one the engine layers its own
 * confirm gate over (see {@link ShareLinkEngine.rotate}). A tool bus's dispatch never rejects: a
 * refusal is a result whose `ok` is false. One that throws or rejects all the same is answered
 * as a refusal the engine builds from what was thrown, and never reaches the engine's caller. A
 * host holding a bus writes it as `(context, name, input) => bus.dispatch(context, name, input)`.
 */
export type ShareLinkDispatch = <TName extends ShareLinkTool>(
  context: StudioToolContext,
  name: TName,
  input: StudioToolInputs[TName],
) => Promise<ToolResultOf<StudioToolOutputs, TName>>;

/**
 * ShareLinkReadResult is what a read of a share link answers: the link's token, null where the
 * resource has none set, or the refusal.
 */
export type ShareLinkReadResult =
  | {
      readonly ok: true;
      /** The link's token, or null where no link is set. Never empty. */
      readonly token: string | null;
    }
  | ToolFailure;

/**
 * ShareLinkRead reads a resource's share link without setting one, in the given context, and
 * resolves with what it found.
 *
 * `readShareLink` of `@mountaya/studio/handlers` is the studio's own: it reads an itinerary's link
 * through the context's persistence and a collection's through its client, and answers a
 * refusal rather than throwing. A read of the host's own is held to the same answer by its type
 * alone, so the engine holds an `ok` token to the contract's rule for one (a token that is empty
 * is no link) and answers one that throws or rejects as the refusal it builds from what was
 * thrown.
 *
 * A read and not a dispatch, because opening a share surface changes nothing: no verb runs, no
 * confirmation is asked, and the token it finds enters no transcript.
 */
export type ShareLinkRead = (
  context: StudioToolContext,
  target: ShareLinkTarget,
) => Promise<ShareLinkReadResult>;

/**
 * ShareLinkConfig is what a share link reads from its host, all of it replaceable mid-life
 * through {@link ShareLinkEngine.configure}.
 */
export interface ShareLinkConfig {
  /**
   * Whether the viewer holds the edit grant on the resource, which reading, creating, resetting
   * and disabling its link all need: a write role in the organization that owns it, or, for a
   * personal resource, its authorship. False while the record that answers is loading. No read
   * is sent without it, so a viewer whose role reads only is never handed a link, nor asked to
   * meet the refusal the API would answer.
   */
  readonly canManage: boolean;
  /**
   * The tool context the link's tools and its read run in. Read when one is run, so the one
   * configured last is the one used, and never copied: a reset and a disable run in a layer over
   * it, which keeps its late-bound seams resolving when they are read.
   */
  readonly context: StudioToolContext;
  /** Runs the link's tools. Read when a tool is run, so the one configured last is the one used. */
  readonly dispatch: ShareLinkDispatch;
  /**
   * Reads the link without setting one. Read when the link is asked for, so the one configured
   * last is the one used. `readShareLink` of `@mountaya/studio/handlers` is the studio's own.
   */
  readonly read: ShareLinkRead;
  /**
   * Whether the resource can hold a link at all. Only `"organization"` is ever sent a read or a
   * create, and only for a viewer who holds `canManage`.
   */
  readonly scope: ShareLinkScope;
  /**
   * The resource the link is for. Compared by kind and id: one that differs is another question,
   * so the engine drops what it held and reads again.
   */
  readonly target: ShareLinkTarget;
}

/**
 * ShareLinkEngineOptions is the {@link ShareLinkConfig} an engine starts with, plus the one
 * setting that is fixed for its life.
 */
export interface ShareLinkEngineOptions extends ShareLinkConfig {
  /**
   * The link's token when the host already holds it, so a surface shows the link from its first
   * frame. The first subscriber still reads the link, which confirms the token, replaces one that
   * was reset elsewhere, or drops one that was disabled elsewhere.
   *
   * @default null
   */
  readonly token?: string | null | undefined;
}

/**
 * ShareLinkFailure is a read or a create that gave no answer, as a surface shows it: the refusal
 * to word and whether offering a retry would be honest.
 */
export interface ShareLinkFailure {
  /**
   * The refusal, for a surface to word with its `detail` or with `mapToolError`. Null when the
   * request gave nothing to word: a read or a dispatch that threw or rejected, or an `ok` answer
   * that holds no token. A surface shows its own generic line for that one.
   */
  readonly failure: ToolFailure | null;
  /**
   * Whether asking again could answer, by `isRetryableShareLinkFailure`. Always true for a
   * failure with nothing to word, since a second attempt there is as good as the first.
   */
  readonly retryable: boolean;
}

/**
 * ShareLinkSnapshot is what a {@link ShareLinkEngine} answers: the link, and what the engine has
 * decided about it.
 *
 * It names the target it answers for, so a reader holding one knows which resource the link
 * opens and never takes one resource's link for another's.
 */
export interface ShareLinkSnapshot {
  /**
   * What Reset and Disable are worth offering, by `shareLinkActions` over the configured
   * capability and scope and the token held. {@link ShareLinkEngine.rotate} and
   * {@link ShareLinkEngine.disable} run only what reads `"ready"` here.
   *
   * While either is in flight, from its call to its answer and its confirmation being asked
   * included, neither is offered: what would read `"ready"` reads `"waiting"`, since one link
   * runs one action at a time. A refusal and an absence read as they do.
   */
  readonly actions: ShareLinkActions;
  /**
   * The management action whose request is running, or null. It is set when the confirmation is
   * approved, never while it is asked, so a surface spins a control over the request alone. One
   * link runs one action at a time, so it names the only one in flight.
   */
  readonly busy: keyof ShareLinkActions | null;
  /**
   * What last happened to the link through this engine, or null while nothing has: `"read"` once
   * a read answered, the link or that none is set, `"minted"` once a create answered with a link,
   * `"rotated"` and `"disabled"` once a reset and a disable settled. A surface with a live region
   * announces it: the swap from a placeholder to a link, or from one link to another, is
   * otherwise silent.
   */
  readonly change: "disabled" | "minted" | "read" | "rotated" | null;
  /**
   * Whether the engine knows if a link is set for the target: a read or a create answered, a
   * reset or a disable settled, or the host handed a token over. While it is false a null `token`
   * says nothing. Once it is true a null `token` is a resource with no link, which a surface
   * offers to create through {@link ShareLinkEngine.mint}.
   */
  readonly known: boolean;
  /**
   * Why the latest create gave no link, or null. It leaves when a create is asked again, when a
   * reset settles, when a disable sent after that create settles, and with the target it was
   * about.
   */
  readonly mintFailure: ShareLinkFailure | null;
  /** Whether a create is in flight. */
  readonly minting: boolean;
  /**
   * Why the latest read gave no answer, or null. It leaves when the link is read again, when a
   * create, a reset or a disable sent after that read settles, and with the target it was about.
   *
   * Until one of those it reads beside whatever token is held: a link the host handed over whose
   * confirming read failed is still the link a surface shows, with the failure and its retry.
   */
  readonly readFailure: ShareLinkFailure | null;
  /** Whether a read is in flight. */
  readonly reading: boolean;
  /** The resource the snapshot answers for. One object until the target changes by kind or id. */
  readonly target: ShareLinkTarget;
  /** The link's token, or null while there is no link, or none is known yet (see `known`). */
  readonly token: string | null;
}

/**
 * ShareLinkActionOutcome is what a reset or a disable came to, for the surface that asked:
 *
 * - `"settled"`: the link is as the reader asked. `linkWasActive` is false when a disable found
 *   no link to revoke (see `isShareLinkDisableSettled`), which a surface reports in other words.
 * - `"refused"`: the verb failed. `failure` is the refusal to word. A dispatch that threw or
 *   rejected is one too, classified as the tool bus classifies a handler that throws: `internal`
 *   unless the thrown value carries a status the bus knows. So is a reset answered `ok` with no
 *   token, which is `internal`.
 * - `"withheld"`: the confirmation was refused or left to expire, so no verb ran. There is
 *   nothing to report: the reader got what they chose.
 * - `"skipped"`: the engine ran nothing, because the action was not `"ready"`, an action of
 *   this link was already in flight, or nobody was watching.
 */
export type ShareLinkActionOutcome =
  | { readonly failure: ToolFailure; readonly status: "refused" }
  | { readonly linkWasActive: boolean; readonly status: "settled" }
  | { readonly status: "skipped" }
  | { readonly status: "withheld" };

/** One {@link ShareLinkEngine.subscribe} call, held by identity so each one leaves once. */
interface Subscription {
  readonly listener: () => void;
}

/** skipped is the outcome of an action the engine did not run: one object, for every such call. */
const skipped: ShareLinkActionOutcome = { status: "skipped" };

/** withheld is the outcome of an action whose confirmation was withheld. */
const withheld: ShareLinkActionOutcome = { status: "withheld" };

/** unworded is a read or a create that gave nothing a surface can word, which a retry may clear. */
const unworded: ShareLinkFailure = { failure: null, retryable: true };

/** sameTarget reports whether two targets name one resource. */
const sameTarget = (a: ShareLinkTarget, b: ShareLinkTarget): boolean =>
  a.kind === b.kind && a.id === b.id;

/** sameActions reports whether two answers offer the same actions. */
const sameActions = (a: ShareLinkActions, b: ShareLinkActions): boolean =>
  a.disable === b.disable && a.rotate === b.rotate;

/**
 * heldBack is what a link offers while one of its actions is in flight: an action that would
 * read `"ready"` waits, and one the viewer may not run or the resource cannot hold reads as it
 * did, since the action in flight changes neither answer.
 */
const heldBack = (actions: ShareLinkActions): ShareLinkActions => ({
  disable: actions.disable === "ready" ? "waiting" : actions.disable,
  rotate: actions.rotate === "ready" ? "waiting" : actions.rotate,
});

/**
 * answered runs one dispatch, hands `settle` its answer, and resolves with what `settle` came
 * to. A dispatch that threw or rejected is handed over as the refusal the tool bus builds for a
 * handler that throws.
 *
 * A bus's dispatch never rejects, so that refusal is a host's own dispatch. The caller words a
 * failure either way, and never catches a rejection.
 *
 * `settle` runs in the turn the answer lands, with no turn of this function's between the two:
 * a caller that awaited the same answer after the engine did continues once the engine has
 * settled, and finds the next action offered.
 */
const answered = async <TResult, TOutcome>(
  run: () => Promise<TResult>,
  settle: (result: TResult | ToolFailure) => TOutcome,
): Promise<TOutcome> => {
  let result: TResult | ToolFailure;
  try {
    result = await run();
  } catch (error) {
    result = failureFromThrown(error);
  }

  return settle(result);
};

/**
 * readToken is the token a read found, null for a resource with no link, or the failure a
 * surface shows for a read that answered nothing it can use: an `ok` token that is empty breaks
 * the contract's rule for one, which is no link.
 */
const readToken = (
  result: ShareLinkReadResult,
): { readonly token: string | null } | ShareLinkFailure => {
  if (!result.ok) {
    return { failure: result, retryable: isRetryableShareLinkFailure(result) };
  }

  if (result.token === null) {
    return { token: null };
  }

  const issued = issuedShareTokenSchema.safeParse({ shareToken: result.token });

  return issued.success ? { token: issued.data.shareToken } : unworded;
};

/**
 * ShareLinkEngine is the machine behind a resource's share link: it reads the link once somebody
 * watches, keeps the token, that none is set, or the reason it could not tell, and creates,
 * resets and disables the link through the tool bus when the reader asks.
 *
 * What it does, in the order a surface meets it:
 *
 * - **The read.** The first subscriber reads the link of an `"organization"` resource through
 *   `read`, which sets nothing, so opening a surface hands no link out. A `"pending"` scope holds
 *   the read until the record answers, and a `"personal"` one is never sent it: the API creates
 *   no link for one. Nor is a viewer without the edit grant (`canManage` false): the API answers
 *   their read 403, and the snapshot's `actions` already say they may not act on a link. A grant
 *   that lands later, once the roster that answers it has, sends the read then.
 * - **No link.** A read that finds none leaves the snapshot `known` with no token, and
 *   {@link ShareLinkEngine.mint} creates one through `studio.shareLink.mint` when the reader asks.
 * - **A refusal.** A read or a create that gave no answer is the snapshot's `readFailure` or
 *   `mintFailure`, with whether a retry is worth offering (`isRetryableShareLinkFailure`).
 *   Nothing retries by itself: {@link ShareLinkEngine.read} and {@link ShareLinkEngine.mint} ask
 *   again.
 * - **Reset and Disable.** {@link ShareLinkEngine.rotate} and {@link ShareLinkEngine.disable}
 *   run what the snapshot's `actions` report `"ready"`, one at a time, and resolve with what
 *   each came to. The tool bus asks the confirmation. A withheld one leaves nothing to report:
 *   no verb ran, nothing spun, and the actions that waited while it was asked are offered again.
 *
 * Every write goes through `dispatch`, so a person pressing a control and an agent calling the
 * same tools drive one link. Each write's answer is the link as it now stands, so the engine
 * takes it from there and reads nothing again: a create, a reset and a disable each cost one
 * request.
 *
 * The lifecycle is the listeners. Constructing one runs nothing; the first subscriber reads the
 * link; the last unsubscribe parks. A parked engine runs no command and drops the answer of a
 * read that lands on it, so the next subscriber reads again. React's StrictMode mounts,
 * unmounts and mounts again before any answer can land, which parks and resumes around the one
 * read in flight and reads once. A create, a reset or a disable in flight at a park is a write
 * that happened, so its answer is kept. {@link ShareLinkEngine.dispose} is the latch, for an
 * owner that is not a component.
 *
 * A read or a create and a reset or a disable can be in flight together, and their answers land
 * in any order. Which answer the link stands on is decided by what each request does, and where
 * that leaves a doubt, by the order the requests left in: a read and a create leave when they
 * are sent, a reset or a disable when its confirmation is approved.
 *
 * - **A reset outranks every read and create in flight with it.** Neither issues another link
 *   where one is set, so the token a reset answers with is the newest whichever the server ran
 *   first. The reset's token stands whatever they answered before it, and one still in flight
 *   when the reset settles has its answer dropped: it may carry the token the reset retired. A
 *   reset answered `ok` with no token outranks them as well, since the server may have made it,
 *   and the engine then reads the link that stands.
 * - **A disable outranks the requests sent before it, and yields to one sent after it.** A read
 *   or a create sent first may carry the token the disable revoked, so its answer is dropped. One
 *   sent after the disable left answers the link as it stands once the disable has run, so it is
 *   kept whichever answer lands first, and the disable's own outcome still says what the verb
 *   came to. The order the two left in is the order the engine takes the server to have run them
 *   in, which is the most a client can know of it.
 * - **A later answer outranks an earlier one.** A read or a create whose answer lands after the
 *   answer of one sent later is dropped, so a read that set out before a create never takes back
 *   the link the create made.
 *
 * A request whose answer is dropped stops the snapshot reading `reading` or `minting`, unless one
 * of its kind sent after it is still out, and leaves the token, the `change` and the absence of a
 * failure the write left.
 *
 * A listener is told through `notifyListeners`: one that throws stops neither the engine nor the
 * listeners after it, and its fault reaches the program as an uncaught error on a microtask.
 *
 * It keeps no time: nothing here is debounced, throttled or timed out, so the engine takes no
 * `Clock` and arms no timer.
 *
 * @example
 * ```ts
 * declare const context: StudioToolContext;
 * declare const read: ShareLinkRead;
 * declare function render(snapshot: ShareLinkSnapshot): void;
 * declare function report(failure: ToolFailure): void;
 *
 * const link = new ShareLinkEngine({
 *   canManage: true,
 *   context,
 *   dispatch: (context, name, input) => bus.dispatch(context, name, input),
 *   read,
 *   scope: "organization",
 *   target: { id: "itin-1", kind: "itinerary" },
 * });
 * const release = link.subscribe(() => render(link.getSnapshot()));
 *
 * const outcome = await link.rotate();
 * if (outcome.status === "refused") {
 *   report(outcome.failure);
 * }
 * release();
 * ```
 */
export class ShareLinkEngine {
  private config: ShareLinkConfig;
  /** The target the state below answers for, replaced only by one that differs by kind or id. */
  private target: ShareLinkTarget;

  private token: string | null;
  private known: boolean;
  private readFailure: ShareLinkFailure | null = null;
  private mintFailure: ShareLinkFailure | null = null;
  private change: ShareLinkSnapshot["change"] = null;
  private reading = false;
  private minting = false;

  /**
   * Whether the link has been read under this target, so that no later subscriber reads again:
   * its token, that none is set, its failure or its read in flight is what the engine holds. A
   * settled disable raises it, since its reader asked for no link.
   */
  private asked = false;
  /**
   * The action called under this target and not yet answered, a confirmation being asked
   * included, or null. One slot, because a link takes one management action at a time.
   */
  private acting: ShareLinkAction | null = null;
  /** Whether the confirmation of {@link acting} was approved, so its request is running. */
  private running = false;
  /** Counts the targets answered for: an answer sent under an earlier one is ignored. */
  private epoch = 0;
  /**
   * Counts the requests that left, a read and a create when they are sent and a reset or a
   * disable at its approval, so each one holds its place in the order they were sent.
   */
  private sent = 0;
  /**
   * The highest place a settled write outranks, or zero while none has settled: a read or a
   * create sent at or before it has its answer dropped. A reset outranks every request sent by the
   * time it settles, and a disable the ones sent before it.
   */
  private outranked = 0;
  /**
   * The place of the read or the create whose answer the engine holds, or zero while it holds
   * none of theirs.
   */
  private answeredAt = 0;
  /** The place of the latest read whose answer landed while nobody watched, or zero. */
  private unheard = 0;
  /** The place of the read whose failure the engine holds, or zero while it holds none. */
  private readFailedAt = 0;
  /** The place of the create whose failure the engine holds, or zero while it holds none. */
  private mintFailedAt = 0;
  /** The place of the read sent last, or zero before any, which `reading` follows. */
  private latestRead = 0;
  /** The place of the create sent last, or zero before any, which `minting` follows. */
  private latestMint = 0;

  private snapshot: ShareLinkSnapshot;
  private readonly subscriptions = new Set<Subscription>();
  /** Whether nobody is watching. A parked engine asks for nothing and runs no command. */
  private parked = true;
  private disposed = false;

  /**
   * Constructing one holds the options and does nothing else: nothing is read and no tool is run.
   * A React binding constructs during a render React is free to throw away, and a constructor
   * with a side effect would leave the discarded copy reading.
   */
  constructor(options: ShareLinkEngineOptions) {
    const { token, ...config } = options;
    this.config = config;
    this.target = config.target;
    this.token = token ?? null;
    this.known = this.token !== null;
    this.snapshot = this.compose();
  }

  /** getSnapshot returns the current answer, by reference and stable between changes. */
  getSnapshot(): ShareLinkSnapshot {
    return this.snapshot;
  }

  /**
   * subscribe registers a listener for every change of the snapshot, and returns its own
   * unsubscribe, which is idempotent.
   *
   * The first listener resumes the engine, which reads the link unless it already has, and the
   * last one leaving parks it. That is the whole lifecycle a component can express correctly:
   * React tears an effect down and sets it up again with the same object under StrictMode, so a
   * latch here would leave a live surface bound to a dead engine. Each call is its own
   * subscription, so two owners subscribing one shared function each hold the engine until they
   * release it.
   */
  subscribe(listener: () => void): () => void {
    if (this.disposed) {
      return () => undefined;
    }

    const subscription: Subscription = { listener };
    this.subscriptions.add(subscription);

    if (this.parked) {
      this.parked = false;
      this.ask();
    }

    return () => {
      if (!this.subscriptions.delete(subscription) || this.subscriptions.size > 0) {
        return;
      }

      this.parked = true;
    };
  }

  /**
   * configure replaces the configuration, and tells its listeners only when the answer changed.
   *
   * A binding calls it on every render, so an unchanged configuration costs a comparison. A
   * changed capability or scope moves the snapshot's `actions`, and a scope that turns
   * `"organization"` sends the read a `"pending"` one held. A target that differs by kind or id
   * is another question: the token, what the engine knew, the failures and the latest change are
   * dropped, the answer of anything in flight for the previous target is ignored, an action still
   * running for it holds back none of the new target's, and the link is read again. A parked
   * engine keeps the configuration for its next subscriber.
   */
  configure(config: ShareLinkConfig): void {
    if (this.disposed) {
      return;
    }

    this.config = config;
    if (!sameTarget(this.target, config.target)) {
      this.target = config.target;
      this.epoch += 1;
      this.token = null;
      this.known = false;
      this.readFailure = null;
      this.readFailedAt = 0;
      this.mintFailure = null;
      this.mintFailedAt = 0;
      this.change = null;
      this.acting = null;
      this.running = false;
      this.reading = false;
      this.minting = false;
      this.asked = false;
    }

    this.publish();
    if (!this.parked) {
      this.ask();
    }
  }

  /**
   * dispose parks the engine and drops every listener, for good.
   *
   * Idempotent, and every call after it is a no-op rather than an error: an owner torn down
   * mid-request should not have to guard the calls it already queued. A request in flight still
   * reaches the tool it was sent to; its answer changes nothing here.
   */
  dispose(): void {
    if (this.disposed) {
      return;
    }

    this.disposed = true;
    this.parked = true;
    this.subscriptions.clear();
  }

  /**
   * read reads the link again, and resolves once that read has answered.
   *
   * The first subscriber reads by itself. This is the retry a surface offers under a
   * `readFailure` whose `retryable` is true. The previous failure leaves the snapshot while the
   * read is in flight, so a surface shows its pending state.
   *
   * It does nothing, and resolves at once, while a read is in flight, while the scope is not
   * `"organization"`, while the viewer does not hold `canManage`, while parked, and after
   * {@link ShareLinkEngine.dispose}. It never rejects.
   */
  async read(): Promise<void> {
    if (this.parked || this.disposed || this.reading || !this.mayAsk()) {
      return;
    }

    await this.runAsk("read");
  }

  /**
   * mint creates the link through `studio.shareLink.mint`, and resolves once that create has
   * answered: the reader's Create, which a surface offers once the snapshot is `known` with no
   * token. The verb gets or creates, so a link made elsewhere in the meantime is the one it
   * answers, and no URL already handed out is retired. A refusal is the snapshot's `mintFailure`,
   * and asking again is its retry.
   *
   * It does nothing, and resolves at once, while a create is in flight, while a link is held,
   * while a reset or a disable of this link is in flight, while the scope is not
   * `"organization"`, while the viewer does not hold `canManage`, while parked, and after
   * {@link ShareLinkEngine.dispose}. It never rejects.
   */
  async mint(): Promise<void> {
    if (
      this.parked ||
      this.disposed ||
      this.minting ||
      this.token !== null ||
      this.acting !== null ||
      !this.mayAsk()
    ) {
      return;
    }

    await this.runAsk("mint");
  }

  /**
   * rotate resets the link through `studio.shareLink.rotate`: the token held is retired, every
   * URL carrying it stops working, and the snapshot takes the one issued in its place.
   *
   * The tool bus asks the confirmation inside the dispatch, so the tool runs in a context whose
   * confirm gate the engine layers over the configured one: the snapshot's `busy` turns
   * `"rotate"` when the gate approves, never while it is asked. A context with no confirm gate
   * refuses, as the bus does for one.
   *
   * It runs only while the snapshot's `actions.rotate` is `"ready"`, which it is not while a
   * reset or a disable of this target is in flight (one whose confirmation is still asked
   * included), and while somebody is watching; otherwise it resolves `"skipped"`. One at a time,
   * because two writes side by side would leave the token to whichever answer landed last. A
   * refusal leaves the link, the latest change and a read's or a create's failure as they were.
   * An answer that lands once the engine answers for another target, or after
   * {@link ShareLinkEngine.dispose}, changes nothing either, and the outcome still says what the
   * verb came to.
   *
   * It never rejects. A `dispatch` that throws or rejects resolves `"refused"` with the failure
   * the tool bus builds for a handler that throws, and leaves the reset free to be asked again.
   * So does an `ok` answer that holds no token, with the `internal` refusal the verb gives for a
   * link that holds none: its sentence says the link held may no longer open. The engine then
   * reads the link that stands, and drops the answer of a read or a create sent before the reset,
   * which may carry the link it retired. That read is sent as the first one is, to a watched
   * engine under the `"organization"` scope: a parked engine sends it for its next subscriber,
   * and another scope once it turns `"organization"`.
   */
  rotate(): Promise<ShareLinkActionOutcome> {
    return this.act("rotate");
  }

  /**
   * disable revokes the link through `studio.shareLink.disable`: every URL carrying its token
   * stops working, and the snapshot holds no token and knows that none is set. No later
   * subscriber reads it again; {@link ShareLinkEngine.mint} creates another.
   *
   * On a `"personal"` resource a `not-found` answer settles it too, with `linkWasActive` false:
   * no link was active, which is what the reader asked for (`isShareLinkDisableSettled`).
   *
   * The confirmation, the `busy` flag (`"disable"`) and the conditions it runs under are
   * {@link ShareLinkEngine.rotate}'s, read off `actions.disable`.
   */
  disable(): Promise<ShareLinkActionOutcome> {
    return this.act("disable");
  }

  /** ask sends the first read of a target, once a scope that can hold a link is known. */
  private ask(): void {
    if (this.asked || !this.mayAsk()) {
      return;
    }

    void this.runAsk("read");
  }

  /**
   * mayAsk reports whether the link may be read or created as configured: the resource is an
   * organization's, and the viewer holds the edit grant every request of its link needs.
   */
  private mayAsk(): boolean {
    return this.config.scope === "organization" && this.config.canManage;
  }

  /**
   * runAsk sends one read or one create and keeps its answer, unless the engine has moved on by
   * then or a write sent after it has settled.
   */
  private async runAsk(kind: ShareLinkAsk): Promise<void> {
    const epoch = this.epoch;
    this.sent += 1;
    const place = this.sent;
    if (kind === "read") {
      this.latestRead = place;
      this.asked = true;
      this.reading = true;
      this.readFailure = null;
      this.readFailedAt = 0;
    } else {
      this.latestMint = place;
      this.minting = true;
      this.mintFailure = null;
      this.mintFailedAt = 0;
    }
    this.publish();

    const answer = kind === "read" ? await this.sendRead() : await this.sendMint();

    if (this.disposed || epoch !== this.epoch) {
      return;
    }

    // Each flag follows the request of its kind sent last. An earlier one leaves it as it reads:
    // raised while the later request is out, lowered once that one has answered.
    if (kind === "read" && place === this.latestRead) {
      this.reading = false;
    }
    if (kind === "mint" && place === this.latestMint) {
      this.minting = false;
    }

    if (place <= this.outranked || place < this.answeredAt) {
      // A reset or a disable that outranks this request has settled, or the answer of a request
      // sent after it is in, so this answer may carry a link the later word replaced. What the
      // later word left stands, and it is what a later subscriber finds.
      this.publish();

      return;
    }

    if (kind === "read" && this.parked) {
      // Nobody is watching, so the answer belongs to nobody: the next subscriber reads again.
      this.asked = false;
      this.unheard = place;
      this.publish();

      return;
    }

    if ("failure" in answer) {
      // A request that gave no answer says nothing of the link, so it takes no place in the order
      // of the answers. Its own place says which writes it was sent before.
      if (kind === "read") {
        this.readFailure = answer;
        this.readFailedAt = place;
      } else {
        this.mintFailure = answer;
        this.mintFailedAt = place;
      }
      this.publish();

      return;
    }

    this.token = answer.token;
    this.known = true;
    this.change = kind === "read" ? "read" : "minted";
    this.answeredAt = place;
    // A failure of a request sent before this one is about a link this answer now states.
    if (this.readFailedAt < place) {
      this.readFailure = null;
      this.readFailedAt = 0;
    }
    if (this.mintFailedAt < place) {
      this.mintFailure = null;
      this.mintFailedAt = 0;
    }
    this.publish();
  }

  /** sendRead reads the link through the configured read, a throw answered as a refusal. */
  private async sendRead(): Promise<{ readonly token: string | null } | ShareLinkFailure> {
    try {
      return readToken(await this.config.read(this.config.context, this.target));
    } catch {
      // A read of the host's own that throws: unreachable through `readShareLink`, which answers
      // its refusals. Caught because the alternative is unrecoverable: the snapshot would read
      // `reading` for good, with no retry to offer.
      return unworded;
    }
  }

  /** sendMint creates the link through the bus, a dispatch that throws answered as a refusal. */
  private async sendMint(): Promise<{ readonly token: string } | ShareLinkFailure> {
    try {
      const result = await this.config.dispatch(
        this.config.context,
        "studio.shareLink.mint",
        this.target,
      );
      if (!result.ok) {
        return { failure: result, retryable: isRetryableShareLinkFailure(result) };
      }

      // The verb refuses for a link that holds no token, and a host's own dispatch is held to
      // that by its type alone. An `ok` answer that holds none is no link: it keeps the retry
      // and gives a surface nothing to word.
      const token = mintedShareToken(result);

      return token === null ? unworded : { token };
    } catch {
      // A bus's dispatch never rejects, so this is unreachable through one. It is caught for the
      // reason `sendRead` catches.
      return unworded;
    }
  }

  /** act runs one management action and settles the snapshot with its answer. */
  private act(action: ShareLinkAction): Promise<ShareLinkActionOutcome> {
    if (
      this.parked ||
      this.disposed ||
      this.acting !== null ||
      this.snapshot.actions[action] !== "ready"
    ) {
      return Promise.resolve(skipped);
    }

    const epoch = this.epoch;
    const { context, dispatch, scope } = this.config;
    // The request's place in the order the engine sent them in. A dispatch that asks no
    // confirmation leaves here; one that asks leaves when the gate approves.
    this.sent += 1;
    let place = this.sent;
    // A layer rather than a spread: the base's late-bound seams keep resolving through the
    // prototype chain when a handler reads them.
    const confirming = layerToolContext(context, {
      confirm: async (request) => {
        const approved = (await context.confirm?.(request)) ?? false;
        if (approved && !this.disposed && epoch === this.epoch) {
          this.sent += 1;
          place = this.sent;
          this.running = true;
          this.publish();
        }

        return approved;
      },
    });

    // Read before a listener is told: one that names another target as it is told leaves this
    // action aimed at the resource its reader asked about.
    const target = this.target;
    this.acting = action;
    // Told before the dispatch: from here neither action is offered until this one is answered.
    this.publish();
    if (action === "rotate") {
      return answered(
        () => dispatch(confirming, "studio.shareLink.rotate", target),
        (result) => this.settleRotate(epoch, result),
      );
    }

    return answered(
      () => dispatch(confirming, "studio.shareLink.disable", target),
      // The place is read once the answer is in: the gate moves it when it approves.
      (result) => this.settleDisable(epoch, scope, place, result),
    );
  }

  /**
   * settleRotate ends a reset with its answer. The token it issued is the newest whatever a read
   * or a create answered or will answer, so every request sent by now is outranked.
   *
   * An `ok` answer that holds no token is refused as the verb refuses a link that holds none,
   * and the engine was handed no link to show. The server answered `ok` all the same, so it may
   * have retired the link held: every read and create sent by now is outranked, since its answer
   * may carry that link, and the engine reads which link stands
   * ({@link ShareLinkEngine.readStandingLink}). Until that read answers, the link and the latest
   * change read as they did.
   */
  private settleRotate(
    epoch: number,
    result: ToolResultOf<StudioToolOutputs, "studio.shareLink.rotate">,
  ): ShareLinkActionOutcome {
    if (!result.ok) {
      return this.refuse(epoch, result);
    }

    const shareToken = mintedShareToken(result);
    if (shareToken === null) {
      this.finish(epoch, () => {
        this.outranked = this.sent;
      });
      this.readStandingLink(epoch);

      return { failure: tokenlessAnswerRefusal("rotate"), status: "refused" };
    }

    this.finish(epoch, () => {
      this.outranked = this.sent;
      this.token = shareToken;
      this.known = true;
      this.change = "rotated";
      // The link is the reset's, whatever a read or a create failed to answer.
      this.readFailure = null;
      this.readFailedAt = 0;
      this.mintFailure = null;
      this.mintFailedAt = 0;
    });

    return { linkWasActive: true, status: "settled" };
  }

  /**
   * readStandingLink reads which link stands, once a reset answered `ok` with no token.
   *
   * It is sent while somebody watches a resource whose scope is `"organization"`, the one scope a
   * read is sent under, for a viewer who holds the grant. On a parked engine, and under a scope or
   * a grant that takes no read by now, the question is left open: the next subscriber asks it,
   * or the configuration that takes one does. An engine that was disposed, or that answers for
   * another target by now, asks nothing.
   */
  private readStandingLink(epoch: number): void {
    if (this.disposed || epoch !== this.epoch) {
      return;
    }

    if (this.parked || !this.mayAsk()) {
      this.asked = false;

      return;
    }

    void this.runAsk("read");
  }

  /**
   * settleDisable ends a disable with its answer, judged under the scope it was sent under and
   * at the place it left in.
   */
  private settleDisable(
    epoch: number,
    scope: ShareLinkScope,
    place: number,
    result: ToolResultOf<StudioToolOutputs, "studio.shareLink.disable">,
  ): ShareLinkActionOutcome {
    if (!result.ok && !isShareLinkDisableSettled(result, scope)) {
      return this.refuse(epoch, result);
    }

    this.finish(epoch, () => {
      if (place < this.answeredAt) {
        // A read or a create sent after this disable left has answered, so the link it states
        // stands.
        return;
      }

      this.outranked = place;
      this.token = null;
      this.known = true;
      this.change = "disabled";
      // A request that failed before this disable left asked about a link the reader has since
      // asked to have none of, so its failure goes. One sent after it is the later word.
      if (this.readFailedAt < place) {
        this.readFailure = null;
        this.readFailedAt = 0;
      }
      if (this.mintFailedAt < place) {
        this.mintFailure = null;
        this.mintFailedAt = 0;
      }
      // A settled disable answers the question whatever a read sent before it and dropped on a
      // parked engine did to the latch, so the next subscriber reads nothing. A read sent after
      // it and dropped there is the later word, and its question stays open.
      if (place > this.unheard) {
        this.asked = true;
      }
    });

    return { linkWasActive: result.ok, status: "settled" };
  }

  /**
   * refuse ends an action whose verb did not run or failed, and answers what it came to:
   * `"withheld"` for a confirmation nobody approved, `"refused"` with the failure otherwise.
   * Nothing in the snapshot changes but the action in flight.
   */
  private refuse(epoch: number, failure: ToolFailure): ShareLinkActionOutcome {
    this.finish(epoch);

    return isConfirmationWithheld(failure) ? withheld : { failure, status: "refused" };
  }

  /**
   * finish ends the action in flight: an action may be called again, and the snapshot stops
   * spinning and takes what `apply` writes, in one change. An engine that was disposed, or that
   * answers for another target by now, keeps everything as it is: the action it holds, if any,
   * is the new target's.
   */
  private finish(epoch: number, apply?: () => void): void {
    if (this.disposed || epoch !== this.epoch) {
      return;
    }

    this.acting = null;
    this.running = false;
    apply?.();
    this.publish();
  }

  /** compose assembles the snapshot the engine's state stands for now. */
  private compose(): ShareLinkSnapshot {
    const { canManage, scope } = this.config;
    const offered = shareLinkActions({ canManage, scope, token: this.token });

    return {
      actions: this.acting === null ? offered : heldBack(offered),
      busy: this.running ? this.acting : null,
      change: this.change,
      known: this.known,
      mintFailure: this.mintFailure,
      minting: this.minting,
      readFailure: this.readFailure,
      reading: this.reading,
      target: this.target,
      token: this.token,
    };
  }

  /** publish replaces the snapshot when the state moved it, and tells every listener. */
  private publish(): void {
    const current = this.snapshot;
    const next = this.compose();
    const actions = sameActions(current.actions, next.actions) ? current.actions : next.actions;

    if (
      actions === current.actions &&
      next.busy === current.busy &&
      next.change === current.change &&
      next.known === current.known &&
      next.mintFailure === current.mintFailure &&
      next.minting === current.minting &&
      next.readFailure === current.readFailure &&
      next.reading === current.reading &&
      next.target === current.target &&
      next.token === current.token
    ) {
      return;
    }

    this.snapshot = { ...next, actions };
    notifyListeners([...this.subscriptions].map((subscription) => subscription.listener));
  }
}
