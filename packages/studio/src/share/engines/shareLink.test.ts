import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { holds, type Same } from "../../../test/typeProbes.js";
import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type {
  ConfirmationRequest,
  ToolBusDispatch,
  ToolFailure,
  ToolResult,
} from "../../bus/rules/types.js";
import { fakeStudioToolContext } from "../../testing/plugins.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { ShareLinkTarget } from "../rules/link.js";
import { isRetryableShareLinkFailure } from "../rules/shareLink.js";
import {
  type ShareLinkConfig,
  type ShareLinkDispatch,
  ShareLinkEngine,
  type ShareLinkEngineOptions,
  type ShareLinkRead,
  type ShareLinkReadResult,
  type ShareLinkSnapshot,
} from "./shareLink.js";

/**
 * The machine behind a share link: when the link is read, when one is created, what a refusal is
 * worth, what a reset and a disable leave behind, and what a park, a resume and a dispose do to
 * each. Every read and every tool answer is settled by hand, so a case decides what is in flight
 * when.
 */

const READ = "read";
const MINT = "studio.shareLink.mint";
const ROTATE = "studio.shareLink.rotate";
const DISABLE = "studio.shareLink.disable";

const collection: ShareLinkTarget = { id: "col-1", kind: "collection" };
const itinerary: ShareLinkTarget = { id: "itin-1", kind: "itinerary" };

/** minted is the answer a mint or a reset gives when it issues `token`. */
const minted = (token: string): ToolResult => ({
  data: { shareToken: token },
  ok: true,
  summary: "",
});

/** found is the answer a read gives for a link set with `token`. */
const found = (token: string): ShareLinkReadResult => ({ ok: true, token });

/** none is the answer a read gives for a resource with no link set. */
const none: ShareLinkReadResult = { ok: true, token: null };

/** refusal is a failed answer, classified when a code is given. */
const refusal = (code?: ToolFailure["code"]): ToolFailure => ({
  code,
  error: "refused",
  ok: false,
});

/**
 * tokenless is the `ok` answers of a mint or a reset that hold no token. The typed slot excludes
 * the first two for a host written in TypeScript and nothing excludes the third: a host's own
 * handler is held by its type alone, `""` is a string, and the bus parses no answer.
 */
const tokenless: readonly (readonly [string, ToolResult])[] = [
  ["no data", { ok: true, summary: "" }],
  ["data that names no token", { data: {}, ok: true, summary: "" }],
  ["an empty token", minted("")],
];

/** What a case settles a call with: a read's answer or a tool's. */
type Answer = ShareLinkReadResult | ToolResult;

/** Call is one read or one tool the engine ran, held in flight until a case settles it. */
interface Call {
  readonly context: StudioToolContext;
  readonly input: ShareLinkTarget;
  /** The tool's name, or `read` for a read. */
  readonly name: string;
  /** Makes the read or the dispatch reject, which neither the studio's read nor a bus does. */
  readonly reject: (error: Error) => void;
  /** Answers the read or the tool. */
  readonly settle: (result: Answer) => void;
}

/** A case's engine, the configuration it was built with, and every read and tool it has run. */
interface Rig {
  readonly calls: Call[];
  readonly config: ShareLinkConfig;
  readonly engine: ShareLinkEngine;
  /** The calls of one tool, or of the read, in the order they were made. */
  readonly of: (name: string) => Call[];
}

/** The description a bus hands a confirm gate; the cases read nothing off it. */
const request = (name: string, input: ShareLinkTarget): ConfirmationRequest => ({
  description: name,
  input,
  name,
});

/**
 * rig builds an engine over a read and a dispatch that hold every answer until a case settles
 * it.
 *
 * The dispatch asks the context's confirm gate before a reset or a disable, as a tool bus does
 * for a destructive tool, and answers `confirmation-denied` itself when the gate refuses or the
 * context carries none. So a case approves, refuses or holds a confirmation through the
 * context, the way a host does.
 */
const rig = (options: Partial<ShareLinkEngineOptions> = {}): Rig => {
  const calls: Call[] = [];
  const held = (context: StudioToolContext, name: string, input: ShareLinkTarget) =>
    new Promise<Answer>((settle, reject) => {
      calls.push({ context, input, name, reject, settle });
    });
  const hold = async (
    context: StudioToolContext,
    name: string,
    input: ShareLinkTarget,
  ): Promise<Answer> => {
    if (name !== MINT) {
      const approved = (await context.confirm?.(request(name, input))) ?? false;
      if (!approved) {
        return refusal("confirmation-denied");
      }
    }

    return held(context, name, input);
  };
  // Mocks stand in the typed slots: a case settles each call by hand, with the answer it is
  // about, and a function that answers one shape under every name fits no typed dispatch.
  const dispatch: ShareLinkDispatch = vi.fn().mockImplementation(hold);
  const read: ShareLinkRead = vi
    .fn()
    .mockImplementation((context: StudioToolContext, input: ShareLinkTarget) =>
      held(context, READ, input),
    );
  const { token, ...overrides } = options;
  const config: ShareLinkConfig = {
    canManage: true,
    context: fakeStudioToolContext({ confirm: async () => true }),
    dispatch,
    read,
    scope: "organization",
    target: collection,
    ...overrides,
  };

  return {
    calls,
    config,
    engine: new ShareLinkEngine({ ...config, token }),
    of: (name) => calls.filter((call) => call.name === name),
  };
};

/** live builds a rig and subscribes to it, recording every change it is told of. */
const live = (options: Partial<ShareLinkEngineOptions> = {}) => {
  const built = rig(options);
  const listener = vi.fn();
  const release = built.engine.subscribe(listener);

  return { ...built, listener, release };
};

/** settled lets every promise a case has just resolved run its continuations. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * surfacedFaults holds every task queued on a microtask, where the runtime would raise what a
 * listener threw. A case runs one to read the fault it carries.
 */
const surfacedFaults = (): (() => void)[] => {
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });

  return surfaced;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

/** linked builds a live rig whose first read has found the link `share_1`. */
const linked = async (options: Partial<ShareLinkEngineOptions> = {}) => {
  const built = live(options);
  built.of(READ)[0]?.settle(found("share_1"));
  await settled();
  built.listener.mockClear();

  return built;
};

/** unlinked builds a live rig whose first read has found no link set. */
const unlinked = async (options: Partial<ShareLinkEngineOptions> = {}) => {
  const built = live(options);
  built.of(READ)[0]?.settle(none);
  await settled();
  built.listener.mockClear();

  return built;
};

/** The snapshot of an organization's resource whose link nobody has read. */
const idle: ShareLinkSnapshot = {
  actions: { disable: "waiting", rotate: "waiting" },
  busy: null,
  change: null,
  known: false,
  mintFailure: null,
  minting: false,
  readFailure: null,
  reading: false,
  target: collection,
  token: null,
};

/** The snapshot of an organization's resource whose read found no link. */
const empty: ShareLinkSnapshot = { ...idle, change: "read", known: true };

describe("the read", () => {
  test("constructing one asks for nothing", () => {
    const { calls, engine } = rig();

    expect(calls).toHaveLength(0);
    expect(engine.getSnapshot()).toEqual(idle);
  });

  test("the first subscriber reads, and the link lands in the snapshot", async () => {
    const { calls, config, engine, listener } = live();

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ context: config.context, input: collection, name: READ });
    expect(engine.getSnapshot()).toEqual({ ...idle, reading: true });

    calls[0]?.settle(found("share_1"));
    await settled();

    expect(engine.getSnapshot()).toEqual({
      ...idle,
      actions: { disable: "ready", rotate: "ready" },
      change: "read",
      known: true,
      token: "share_1",
    });
    // One change for the read in flight, one for the link.
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test("opening writes nothing: a read that finds no link leaves it unset, and sends no mint", async () => {
    // The whole point of reading: watching a share surface hands no link out.
    const { calls, config, engine } = live();

    calls[0]?.settle(none);
    await settled();

    expect(engine.getSnapshot()).toEqual(empty);
    expect(calls.map((call) => call.name)).toEqual([READ]);
    expect(config.dispatch).not.toHaveBeenCalled();
  });

  test("a mount, an unmount and a mount in one pass read once", async () => {
    // What React's StrictMode does to every effect: the subscription is set up, torn down and
    // set up again before the first answer can land.
    const { engine, of } = rig();

    engine.subscribe(() => undefined)();
    engine.subscribe(() => undefined);

    expect(of(READ)).toHaveLength(1);

    of(READ)[0]?.settle(found("share_1"));
    await settled();

    expect(engine.getSnapshot().token).toBe("share_1");
    expect(of(READ)).toHaveLength(1);
  });

  test("a second subscriber asks for nothing more", () => {
    const { engine, of } = live();

    engine.subscribe(() => undefined);

    expect(of(READ)).toHaveLength(1);
  });

  test("an answer that lands on a parked engine is dropped, and the next subscriber reads again", async () => {
    const { engine, listener, of, release } = live();
    release();
    listener.mockClear();

    of(READ)[0]?.settle(found("share_1"));
    await settled();

    expect(engine.getSnapshot()).toEqual(idle);
    expect(listener).not.toHaveBeenCalled();

    engine.subscribe(() => undefined);

    expect(of(READ)).toHaveLength(2);
  });

  test.each([
    "capability-denied",
    "forbidden",
    "limit-reached",
    "not-found",
    "upgrade-required",
  ] as const)("a read refused with %s is an answer, kept with no retry", async (code) => {
    const { engine, of } = live();
    const failure = refusal(code);

    of(READ)[0]?.settle(failure);
    await settled();

    expect(engine.getSnapshot()).toEqual({ ...idle, readFailure: { failure, retryable: false } });
  });

  test.each(["timeout", "rate-limited", "internal", "no-api", undefined] as const)(
    "a read interrupted with %s keeps the retry",
    async (code) => {
      const { engine, of } = live();
      const failure = refusal(code);

      of(READ)[0]?.settle(failure);
      await settled();

      expect(engine.getSnapshot()).toEqual({ ...idle, readFailure: { failure, retryable: true } });
    },
  );

  test("read asks again after a failure, and the failure leaves while it does", async () => {
    const { engine, of } = live();
    of(READ)[0]?.settle(refusal("timeout"));
    await settled();

    const retried = engine.read();

    expect(of(READ)).toHaveLength(2);
    expect(engine.getSnapshot()).toEqual({ ...idle, reading: true });

    of(READ)[1]?.settle(found("share_2"));
    await retried;

    expect(engine.getSnapshot()).toMatchObject({ readFailure: null, token: "share_2" });
  });

  test("a failure is not read again by a later subscriber", async () => {
    const { engine, of, release } = live();
    of(READ)[0]?.settle(refusal("forbidden"));
    await settled();

    release();
    engine.subscribe(() => undefined);

    expect(of(READ)).toHaveLength(1);
    expect(engine.getSnapshot().readFailure?.retryable).toBe(false);
  });

  test("a read answered `ok` with an empty token holds no link: a failure nobody can word, with the retry", async () => {
    // A read of the host's own is held by its type alone, and `""` is a string.
    const { engine, of } = live();

    of(READ)[0]?.settle(found(""));
    await settled();

    expect(engine.getSnapshot()).toEqual({
      ...idle,
      readFailure: { failure: null, retryable: true },
    });
  });

  test("a read that rejects is a failure nobody can word, with the retry", async () => {
    const { engine, of } = live();

    of(READ)[0]?.reject(new Error("the read threw"));
    await settled();

    expect(engine.getSnapshot()).toEqual({
      ...idle,
      readFailure: { failure: null, retryable: true },
    });
  });

  test("read asks nothing more while a read is in flight", async () => {
    const { engine, of } = live();

    await engine.read();

    expect(of(READ)).toHaveLength(1);
  });

  test("read runs nothing while nobody is watching", () => {
    const { calls, engine } = rig();

    void engine.read();

    expect(calls).toHaveLength(0);
    expect(engine.getSnapshot()).toEqual(idle);
  });

  test("a pending scope holds the read until the record answers", () => {
    const { config, engine, of } = live({ scope: "pending" });

    expect(of(READ)).toHaveLength(0);
    expect(engine.getSnapshot()).toEqual(idle);

    engine.configure({ ...config, scope: "organization" });

    expect(of(READ)).toHaveLength(1);
  });

  test("a personal resource is never sent a read nor a create", async () => {
    const { calls, engine } = live({ scope: "personal" });

    await engine.read();
    await engine.mint();

    expect(calls).toHaveLength(0);
    expect(engine.getSnapshot()).toEqual({
      ...idle,
      actions: { disable: "ready", rotate: "unavailable" },
    });
  });

  test("a token the host already holds shows at once, and the first read confirms it", async () => {
    const { engine, of } = live({ token: "share_held" });

    expect(engine.getSnapshot()).toMatchObject({
      actions: { disable: "ready", rotate: "ready" },
      known: true,
      reading: true,
      token: "share_held",
    });

    of(READ)[0]?.settle(found("share_current"));
    await settled();

    expect(engine.getSnapshot()).toMatchObject({ change: "read", token: "share_current" });
  });

  test("a token the host already holds leaves once the read finds the link was disabled elsewhere", async () => {
    const { engine, of } = live({ token: "share_held" });

    of(READ)[0]?.settle(none);
    await settled();

    expect(engine.getSnapshot()).toEqual(empty);
  });
});

describe("the create", () => {
  test("mint creates the link once the read found none, and the link lands in the snapshot", async () => {
    const { config, engine, of } = await unlinked();

    const created = engine.mint();

    expect(of(MINT)).toHaveLength(1);
    expect(of(MINT)[0]).toMatchObject({ context: config.context, input: collection });
    expect(engine.getSnapshot()).toEqual({ ...empty, minting: true });

    of(MINT)[0]?.settle(minted("share_new"));
    await created;

    expect(engine.getSnapshot()).toEqual({
      ...empty,
      actions: { disable: "ready", rotate: "ready" },
      change: "minted",
      token: "share_new",
    });
    // The answer is the link: nothing is read again.
    expect(of(READ)).toHaveLength(1);
  });

  test.each([
    "capability-denied",
    "forbidden",
    "limit-reached",
    "not-found",
    "upgrade-required",
  ] as const)("a create refused with %s is an answer, kept with no retry", async (code) => {
    const { engine, of } = await unlinked();
    const failure = refusal(code);

    const created = engine.mint();
    of(MINT)[0]?.settle(failure);
    await created;

    expect(engine.getSnapshot()).toEqual({ ...empty, mintFailure: { failure, retryable: false } });
  });

  test.each(["timeout", "rate-limited", "internal", undefined] as const)(
    "a create interrupted with %s keeps the retry",
    async (code) => {
      const { engine, of } = await unlinked();
      const failure = refusal(code);

      const created = engine.mint();
      of(MINT)[0]?.settle(failure);
      await created;

      expect(engine.getSnapshot()).toEqual({ ...empty, mintFailure: { failure, retryable: true } });
    },
  );

  test("mint asks again after a failure, and the failure leaves while it does", async () => {
    const { engine, of } = await unlinked();
    const first = engine.mint();
    of(MINT)[0]?.settle(refusal("timeout"));
    await first;

    const retried = engine.mint();

    expect(of(MINT)).toHaveLength(2);
    expect(engine.getSnapshot()).toEqual({ ...empty, minting: true });

    of(MINT)[1]?.settle(minted("share_2"));
    await retried;

    expect(engine.getSnapshot()).toMatchObject({ mintFailure: null, token: "share_2" });
  });

  test("a create refused for an answer that holds no token is worded, with the retry", async () => {
    // What `studio.shareLink.mint` answers for a link that holds no token: a refusal, never an
    // `ok` the engine would read a token off.
    const { engine, of } = await unlinked();
    const failure: ToolFailure = {
      code: "internal",
      error: "mint share link: the answer holds no share token",
      ok: false,
    };

    const created = engine.mint();
    of(MINT)[0]?.settle(failure);
    await created;

    expect(engine.getSnapshot()).toEqual({ ...empty, mintFailure: { failure, retryable: true } });
  });

  test.each(tokenless)(
    "a create answered `ok` with %s holds no link: a failure nobody can word, with the retry",
    async (_case, answer) => {
      const { engine, of } = await unlinked();

      const created = engine.mint();
      of(MINT)[0]?.settle(answer);
      await created;

      // Never a token that is no string, nor a link that opens nothing.
      expect(engine.getSnapshot()).toEqual({
        ...empty,
        mintFailure: { failure: null, retryable: true },
      });
    },
  );

  test("a dispatch that rejects is a failure nobody can word, with the retry", async () => {
    const { engine, of } = await unlinked();

    const created = engine.mint();
    of(MINT)[0]?.reject(new Error("the bus threw"));
    await created;

    expect(engine.getSnapshot()).toEqual({
      ...empty,
      mintFailure: { failure: null, retryable: true },
    });
  });

  test("mint asks nothing more while a create is in flight", async () => {
    const { engine, of } = await unlinked();

    void engine.mint();
    await engine.mint();

    expect(of(MINT)).toHaveLength(1);
  });

  test("mint sends nothing while a link is held", async () => {
    const { engine, of } = await linked();

    await engine.mint();

    expect(of(MINT)).toHaveLength(0);
  });

  test("mint runs no tool while nobody is watching", () => {
    const { calls, engine } = rig();

    void engine.mint();

    expect(calls).toHaveLength(0);
    expect(engine.getSnapshot()).toEqual(idle);
  });

  test("a create in flight when the engine parks still lands, as the write it is", async () => {
    const { engine, of, release } = await unlinked();

    const created = engine.mint();
    release();
    of(MINT)[0]?.settle(minted("share_new"));
    await created;

    expect(engine.getSnapshot()).toMatchObject({
      change: "minted",
      minting: false,
      token: "share_new",
    });
  });

  test("a read sent before a create never takes back the link the create made", async () => {
    // A later answer outranks an earlier one: the read set out before the create, so its "none"
    // is the link as it stood before the create ran.
    const { engine, of } = await unlinked();
    const reread = engine.read();
    const created = engine.mint();

    of(MINT)[0]?.settle(minted("share_new"));
    await created;
    of(READ)[1]?.settle(none);
    await reread;

    expect(engine.getSnapshot()).toMatchObject({
      change: "minted",
      reading: false,
      token: "share_new",
    });
  });

  test("a create that answers clears the failure of a read sent before it", async () => {
    const { engine, of } = live();
    of(READ)[0]?.settle(refusal("timeout"));
    await settled();

    const created = engine.mint();
    of(MINT)[0]?.settle(minted("share_new"));
    await created;

    expect(engine.getSnapshot()).toMatchObject({ readFailure: null, token: "share_new" });
  });
});

describe("another target", () => {
  test("the snapshot names the target it answers for, and drops the previous one's link", async () => {
    const { config, engine, of } = await linked();

    engine.configure({ ...config, target: itinerary });

    expect(engine.getSnapshot()).toEqual({ ...idle, reading: true, target: itinerary });
    expect(of(READ)).toHaveLength(2);
    expect(of(READ)[1]?.input).toEqual(itinerary);
  });

  test("an answer for the previous target is ignored", async () => {
    const { config, engine, of } = live();

    engine.configure({ ...config, target: itinerary });
    of(READ)[0]?.settle(found("share_collection"));
    await settled();

    expect(engine.getSnapshot()).toEqual({ ...idle, reading: true, target: itinerary });

    of(READ)[1]?.settle(found("share_itinerary"));
    await settled();

    expect(engine.getSnapshot()).toMatchObject({ target: itinerary, token: "share_itinerary" });
  });

  test("a create answered for the previous target leaves the new one with nothing of it", async () => {
    const { config, engine, of } = await unlinked();
    const created = engine.mint();

    engine.configure({ ...config, target: itinerary });
    of(MINT)[0]?.settle(minted("share_collection"));
    await created;

    expect(engine.getSnapshot()).toEqual({ ...idle, reading: true, target: itinerary });
  });

  test("a parked engine answers for the target configured last, and reads it on resume", async () => {
    const { config, engine, of, release } = await linked();
    release();

    engine.configure({ ...config, target: itinerary });

    expect(engine.getSnapshot()).toEqual({ ...idle, target: itinerary });
    expect(of(READ)).toHaveLength(1);

    engine.subscribe(() => undefined);

    expect(of(READ)[1]?.input).toEqual(itinerary);
  });

  test("a target named on a parked engine carries nothing of the previous one's refusal", async () => {
    const { config, engine, of, release } = live();
    of(READ)[0]?.settle(refusal("forbidden"));
    await settled();
    expect(engine.getSnapshot().readFailure).not.toBeNull();

    release();
    engine.configure({ ...config, target: itinerary });

    expect(engine.getSnapshot()).toEqual({ ...idle, target: itinerary });
  });

  test("a target whose scope is pending reads nothing of the previous one's", () => {
    const { config, engine } = live();
    expect(engine.getSnapshot().reading).toBe(true);

    engine.configure({ ...config, scope: "pending", target: itinerary });

    expect(engine.getSnapshot()).toEqual({ ...idle, target: itinerary });
  });

  test("a reset answered for the previous target leaves the new one's link as it is", async () => {
    const { config, engine, of } = await linked();
    const outcome = engine.rotate();
    await settled();

    engine.configure({ ...config, target: itinerary });
    of(READ)[1]?.settle(found("share_itinerary"));
    await settled();
    const answer = engine.getSnapshot();
    of(ROTATE)[0]?.settle(minted("share_collection_2"));

    // The verb ran, so the caller is told what it came to. The link on screen is another one.
    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toBe(answer);
    expect(answer).toMatchObject({ change: "read", target: itinerary, token: "share_itinerary" });
  });

  test("a disable answered for the previous target revokes nothing of the new one", async () => {
    const { config, engine, of } = await linked();
    const outcome = engine.disable();
    await settled();

    engine.configure({ ...config, target: itinerary });
    of(READ)[1]?.settle(found("share_itinerary"));
    await settled();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });

    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toMatchObject({ change: "read", token: "share_itinerary" });
  });

  test("a reset running when the target changes spins nothing for the new one", async () => {
    const { config, engine, of } = await linked();
    const outcome = engine.rotate();
    await settled();
    expect(engine.getSnapshot().busy).toBe("rotate");

    engine.configure({ ...config, target: itinerary });

    expect(engine.getSnapshot().busy).toBeNull();

    of(ROTATE)[0]?.settle(minted("share_collection_2"));
    await outcome;

    expect(engine.getSnapshot().busy).toBeNull();
  });

  test("a confirmation approved for the previous target spins nothing", async () => {
    let approve: (approved: boolean) => void = () => undefined;
    const context = fakeStudioToolContext({
      confirm: () =>
        new Promise<boolean>((resolve) => {
          approve = resolve;
        }),
    });
    const { config, engine, of } = await linked({ context });
    const outcome = engine.rotate();
    await settled();

    engine.configure({ ...config, target: itinerary });
    approve(true);
    await settled();

    // The reader approved the reset of the resource the confirmation named, so that is the one
    // sent, and the control of the resource on screen stays still.
    expect(of(ROTATE)[0]?.input).toEqual(collection);
    expect(engine.getSnapshot().busy).toBeNull();

    of(ROTATE)[0]?.settle(minted("share_collection_2"));
    await outcome;
  });

  test("the new target's reset runs while the previous one's is still in flight", async () => {
    const { config, engine, of } = await linked();
    const first = engine.rotate();
    await settled();

    engine.configure({ ...config, target: itinerary });
    of(READ)[1]?.settle(found("share_itinerary"));
    await settled();
    expect(engine.getSnapshot().actions.rotate).toBe("ready");

    // What the snapshot offers as "ready" is what the engine runs.
    const second = engine.rotate();
    await settled();
    expect(of(ROTATE).map((call) => call.input)).toEqual([collection, itinerary]);

    // The previous target's answer does not free the new target's action either: it is still
    // running, so a second press of it starts nothing.
    of(ROTATE)[0]?.settle(minted("share_collection_2"));
    await first;
    expect(await engine.rotate()).toEqual({ status: "skipped" });

    of(ROTATE)[1]?.settle(minted("share_itinerary_2"));

    expect(await second).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toMatchObject({ change: "rotated", token: "share_itinerary_2" });
  });
});

describe("a reset", () => {
  test("replaces the token and says so, reading nothing again", async () => {
    const { engine, listener, of } = await linked();

    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle(minted("share_2"));

    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    expect(of(ROTATE)[0]?.input).toEqual(collection);
    expect(engine.getSnapshot()).toEqual({
      ...idle,
      actions: { disable: "ready", rotate: "ready" },
      change: "rotated",
      known: true,
      token: "share_2",
    });
    expect(listener).toHaveBeenCalled();
    expect(of(READ)).toHaveLength(1);
  });

  test("spins once the confirmation is approved, and never while it is asked", async () => {
    let approve: (approved: boolean) => void = () => undefined;
    const context = fakeStudioToolContext({
      confirm: () =>
        new Promise<boolean>((resolve) => {
          approve = resolve;
        }),
    });
    const { engine, of } = await linked({ context });

    const outcome = engine.rotate();
    await settled();

    // The reader is still deciding: nothing runs yet, so nothing spins.
    expect(engine.getSnapshot().busy).toBeNull();
    expect(of(ROTATE)).toHaveLength(0);

    approve(true);
    await settled();

    expect(engine.getSnapshot().busy).toBe("rotate");

    of(ROTATE)[0]?.settle(minted("share_2"));
    await outcome;

    expect(engine.getSnapshot().busy).toBeNull();
  });

  test("a refusal is reported with its failure and changes nothing", async () => {
    const { engine, of } = await linked();
    const failure = refusal("forbidden");

    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle(failure);

    expect(await outcome).toEqual({ failure, status: "refused" });
    expect(engine.getSnapshot()).toMatchObject({ busy: null, change: "read", token: "share_1" });
  });

  test("a reset refused for an answer that holds no token keeps the link and reports no reset", async () => {
    // What `studio.shareLink.rotate` answers for a link that holds no token. The snapshot never
    // reads `rotated` over the token the reset may have retired.
    const { engine, of } = await linked();
    const failure: ToolFailure = {
      code: "internal",
      error: "rotate share link: the answer holds no share token",
      ok: false,
    };

    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle(failure);

    expect(await outcome).toEqual({ failure, status: "refused" });
    expect(engine.getSnapshot()).toMatchObject({ change: "read", token: "share_1" });
  });

  test.each(tokenless)(
    "a reset answered `ok` with %s is refused in the verb's own words, and the next action runs",
    async (_case, answer) => {
      const { engine, of } = await linked();

      const outcome = engine.rotate();
      await settled();
      of(ROTATE)[0]?.settle(answer);

      // It resolves, as every outcome does, with the refusal the verb gives for such a link.
      expect(await outcome).toEqual({
        failure: {
          code: "internal",
          error:
            "rotate share link: the answer holds no share token. The link it retired may no longer open: read it again to see the link that stands.",
          ok: false,
        },
        status: "refused",
      });
      // The link reads as it did, with no reset reported over a token nobody was handed.
      expect(engine.getSnapshot()).toMatchObject({
        actions: { disable: "ready", rotate: "ready" },
        busy: null,
        change: "read",
        token: "share_1",
      });

      // The action in flight has ended, so the next one is run and not skipped.
      const next = engine.disable();
      await settled();
      of(DISABLE)[0]?.settle({ ok: true, summary: "" });
      expect(await next).toEqual({ linkWasActive: true, status: "settled" });
    },
  );

  test("a reset answered `ok` with no token drops the answer of a read sent before it, which may carry the retired token", async () => {
    const { engine, of } = live({ token: "share_held" });
    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle({ ok: true, summary: "" });
    await outcome;

    // The read that left before the reset answers with the link as it stood before it.
    of(READ)[0]?.settle(found("share_retired"));
    await settled();

    expect(engine.getSnapshot().token).not.toBe("share_retired");
  });

  test("a reset answered `ok` with no token reads the link that stands", async () => {
    const { engine, of } = await linked();
    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle({ ok: true, summary: "" });
    expect(await outcome).toMatchObject({ status: "refused" });

    // The server may have retired the link held, so the engine reads which link stands. Until
    // the answer, the link reads as it did, with the read in flight, and nothing is created.
    expect(of(READ)).toHaveLength(2);
    expect(of(MINT)).toHaveLength(0);
    expect(engine.getSnapshot()).toMatchObject({ reading: true, token: "share_1" });

    of(READ)[1]?.settle(found("share_2"));
    await settled();

    expect(engine.getSnapshot()).toMatchObject({
      change: "read",
      readFailure: null,
      reading: false,
      token: "share_2",
    });
  });

  test("the read after such a reset stays in flight when the one it outranked lands", async () => {
    const { engine, of } = live({ token: "share_held" });
    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle({ ok: true, summary: "" });
    await outcome;
    expect(of(READ)).toHaveLength(2);

    of(READ)[0]?.settle(found("share_retired"));
    await settled();

    // The first read's answer is dropped, and the snapshot still waits on the second.
    expect(engine.getSnapshot()).toMatchObject({ reading: true, token: "share_held" });

    of(READ)[1]?.settle(found("share_current"));
    await settled();

    expect(engine.getSnapshot()).toMatchObject({ reading: false, token: "share_current" });
  });

  test("the read such a reset outranked lands after the one that reads the link, and no read is left in flight", async () => {
    const { engine, of } = live({ token: "share_held" });
    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle({ ok: true, summary: "" });
    await outcome;
    expect(of(READ)).toHaveLength(2);

    // The read the engine sent for the standing link answers first.
    of(READ)[1]?.settle(found("share_current"));
    await settled();
    expect(engine.getSnapshot()).toMatchObject({ reading: false, token: "share_current" });

    // The read sent before the reset answers last, with nothing in flight behind it.
    of(READ)[0]?.settle(found("share_retired"));
    await settled();

    expect(engine.getSnapshot()).toMatchObject({ reading: false, token: "share_current" });

    // The retry a surface offers runs: `read()` sends nothing while the snapshot reads `reading`.
    void engine.read();
    expect(of(READ)).toHaveLength(3);
  });

  test("such a reset sends no read under a scope that holds no link, and the scope that turns `organization` asks", async () => {
    const { config, engine, of } = await linked();
    const outcome = engine.rotate();
    await settled();

    // The resource turns personal while the reset is out: the same target under another scope.
    engine.configure({ ...config, scope: "personal" });
    of(ROTATE)[0]?.settle({ ok: true, summary: "" });
    expect(await outcome).toMatchObject({ status: "refused" });

    expect(of(READ)).toHaveLength(1);
    expect(engine.getSnapshot()).toMatchObject({ reading: false, token: "share_1" });

    // The question stays open, so the scope that can hold a link sends it.
    engine.configure(config);

    expect(of(READ)).toHaveLength(2);
  });

  test("the failure of an earlier read leaves the snapshot while the read after such a reset is out", async () => {
    const { engine, of } = live({ token: "share_held" });
    of(READ)[0]?.settle(refusal("internal"));
    await settled();
    expect(engine.getSnapshot()).toMatchObject({
      actions: { rotate: "ready" },
      readFailure: { failure: { code: "internal" }, retryable: true },
    });

    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle({ ok: true, summary: "" });
    await outcome;

    // A read asked again takes the previous failure with it, whoever asked: the link and the
    // latest change read as they did, and the surface shows its pending state.
    expect(engine.getSnapshot()).toMatchObject({
      change: null,
      readFailure: null,
      reading: true,
      token: "share_held",
    });
  });

  test("such a reset that lands on a parked engine sends no read, and the next subscriber asks", async () => {
    const { engine, of, release } = await linked();
    const outcome = engine.rotate();
    await settled();
    release();
    of(ROTATE)[0]?.settle({ ok: true, summary: "" });
    await outcome;

    expect(of(READ)).toHaveLength(1);

    engine.subscribe(vi.fn());

    expect(of(READ)).toHaveLength(2);
  });

  test("a read that fails after such a reset leaves the link held with its failure and the retry", async () => {
    const { engine, of } = await linked();
    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle({ ok: true, summary: "" });
    await outcome;

    of(READ)[1]?.settle(refusal("internal"));
    await settled();

    expect(engine.getSnapshot()).toMatchObject({
      readFailure: { failure: { code: "internal" } },
      reading: false,
      token: "share_1",
    });
  });

  test("a read sent before a reset settled does not bring the retired token back", async () => {
    // The host holds a token already, so Reset is ready while the first read is in flight.
    const { engine, of } = live({ token: "share_1" });
    expect(engine.getSnapshot()).toMatchObject({ actions: { rotate: "ready" }, reading: true });

    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle(minted("share_2"));
    await outcome;

    // The read was sent before the reset, and answers with the token the reset retired.
    of(READ)[0]?.settle(found("share_1"));
    await settled();

    expect(engine.getSnapshot()).toEqual({
      ...idle,
      actions: { disable: "ready", rotate: "ready" },
      change: "rotated",
      known: true,
      token: "share_2",
    });
  });

  test("a read that fails after a reset settled leaves the reset's link with no failure", async () => {
    const { engine, of } = live({ token: "share_1" });
    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle(minted("share_2"));
    await outcome;

    of(READ)[0]?.settle(refusal("timeout"));
    await settled();

    expect(engine.getSnapshot()).toMatchObject({
      readFailure: null,
      reading: false,
      token: "share_2",
    });
  });

  test.each([
    ["the reset's answer lands first", ["reset", "read"]],
    ["the read's answer lands first", ["read", "reset"]],
  ] as const)(
    "a read sent after a reset was sent never replaces the reset's token, when %s",
    async (_case, order) => {
      // The scope is answered while a reset of the token the host held is in flight, so the
      // engine reads the link. A reset's token is the newest whichever of the two the server
      // ran first: a read sets nothing.
      const { config, engine, of } = live({ scope: "pending", token: "share_1" });
      const outcome = engine.rotate();
      await settled();
      engine.configure({ ...config, scope: "organization" });
      expect(of(READ)).toHaveLength(1);

      for (const answer of order) {
        if (answer === "reset") {
          of(ROTATE)[0]?.settle(minted("share_2"));
          await outcome;
        } else {
          of(READ)[0]?.settle(found("share_1"));
          await settled();
        }
      }

      expect(engine.getSnapshot()).toMatchObject({
        busy: null,
        change: "rotated",
        reading: false,
        token: "share_2",
      });
    },
  );

  test("a refused reset leaves the read in flight its answer", async () => {
    const { engine, of } = live({ token: "share_held" });
    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle(refusal("forbidden"));
    await outcome;

    // Nothing was written, so the read still says what the link is.
    of(READ)[0]?.settle(found("share_current"));
    await settled();

    expect(engine.getSnapshot()).toMatchObject({ change: "read", token: "share_current" });
  });

  test.each([
    ["reset", ROTATE, (engine: ShareLinkEngine) => engine.rotate()],
    ["disable", DISABLE, (engine: ShareLinkEngine) => engine.disable()],
  ] as const)(
    "a dispatch that rejects refuses the %s with a failure a retry may clear, and it can be asked again",
    async (_action, tool, act) => {
      const { engine, of } = await linked();
      const failed = act(engine);
      await settled();
      expect(engine.getSnapshot().busy).not.toBeNull();

      of(tool)[0]?.reject(new Error("the bus threw"));

      // The create's answer to the same rejection: a failure, never a rejected promise.
      const outcome = await failed;
      expect(outcome).toEqual({
        failure: { code: "internal", error: "the bus threw", ok: false },
        status: "refused",
      });
      expect(outcome.status === "refused" && isRetryableShareLinkFailure(outcome.failure)).toBe(
        true,
      );
      expect(engine.getSnapshot()).toMatchObject({
        busy: null,
        change: "read",
        token: "share_1",
      });

      const again = act(engine);
      await settled();
      of(tool)[1]?.settle(minted("share_2"));

      expect(await again).toEqual({ linkWasActive: true, status: "settled" });
    },
  );

  test("a dispatch that throws before it answers refuses the reset the same way", async () => {
    const { config, engine } = await linked();
    engine.configure({
      ...config,
      dispatch: () => {
        throw new Error("no bus is attached");
      },
    });

    expect(await engine.rotate()).toEqual({
      failure: { code: "internal", error: "no bus is attached", ok: false },
      status: "refused",
    });
    expect(engine.getSnapshot()).toMatchObject({ busy: null, token: "share_1" });
  });
});

describe("a settled write over a failed read", () => {
  test("a reset that settles leaves no failure of the read that was to confirm the held token", async () => {
    // The host held a token, and the read that confirms it failed. A reset then issues a link.
    const { engine, of } = live({ token: "share_1" });
    of(READ)[0]?.settle(refusal("timeout"));
    await settled();
    expect(engine.getSnapshot()).toMatchObject({
      readFailure: { retryable: true },
      token: "share_1",
    });

    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle(minted("share_2"));
    await outcome;

    // The link is the reset's, so the failure to confirm the one it retired says nothing of it.
    expect(engine.getSnapshot()).toMatchObject({
      change: "rotated",
      readFailure: null,
      token: "share_2",
    });
  });

  test("a disable that settles leaves none either", async () => {
    const { engine, of } = live({ token: "share_1" });
    of(READ)[0]?.settle(refusal("forbidden"));
    await settled();

    const outcome = engine.disable();
    await settled();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;

    // The reader asked for no link and has none: there is no read left to report on.
    expect(engine.getSnapshot()).toMatchObject({
      change: "disabled",
      known: true,
      readFailure: null,
      token: null,
    });
  });

  test("a disable leaves the failure of a read sent after it, which is the later word", async () => {
    // The disable left first. The scope then turned, a read was sent, and it failed.
    const { config, engine, of } = live({ scope: "personal" });
    const outcome = engine.disable();
    await settled();
    engine.configure({ ...config, scope: "organization" });
    const failure = refusal("timeout");
    of(READ)[0]?.settle(failure);
    await settled();

    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;

    expect(engine.getSnapshot()).toMatchObject({
      readFailure: { failure, retryable: true },
      token: null,
    });
  });

  test("a refused reset leaves the read's failure where it was", async () => {
    const { engine, of } = live({ token: "share_1" });
    const failure = refusal("timeout");
    of(READ)[0]?.settle(failure);
    await settled();

    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle(refusal("forbidden"));
    await outcome;

    expect(engine.getSnapshot()).toMatchObject({
      readFailure: { failure, retryable: true },
      token: "share_1",
    });
  });
});

describe("what the snapshot offers while an action is in flight", () => {
  test("neither action is offered while a reset's confirmation is asked, and both come back when it is withheld", async () => {
    let answer: (approved: boolean) => void = () => undefined;
    const context = fakeStudioToolContext({
      confirm: () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    });
    const { engine, of } = await linked({ context });
    expect(engine.getSnapshot().actions).toEqual({ disable: "ready", rotate: "ready" });

    const outcome = engine.rotate();
    await settled();

    // One link runs one action at a time, and the snapshot says so before any outcome does.
    expect(engine.getSnapshot()).toMatchObject({
      actions: { disable: "waiting", rotate: "waiting" },
      busy: null,
    });
    expect(await engine.disable()).toEqual({ status: "skipped" });

    answer(false);
    expect(await outcome).toEqual({ status: "withheld" });
    expect(engine.getSnapshot()).toMatchObject({
      actions: { disable: "ready", rotate: "ready" },
      busy: null,
    });
    expect(of(ROTATE)).toHaveLength(0);
  });

  test("no reset is offered while a disable's request runs, and what it leaves is offered once it settles", async () => {
    const { engine, of } = await linked();

    const outcome = engine.disable();
    await settled();

    expect(engine.getSnapshot()).toMatchObject({
      actions: { disable: "waiting", rotate: "waiting" },
      busy: "disable",
    });

    of(DISABLE)[0]?.settle(refusal("forbidden"));
    await outcome;

    expect(engine.getSnapshot()).toMatchObject({
      actions: { disable: "ready", rotate: "ready" },
      busy: null,
    });
  });

  test("an action ends in the turn its answer lands, so a caller that awaited the same answer finds both offered", async () => {
    const { config, engine, of } = await linked();

    const outcome = engine.rotate();
    await settled();
    // The promise the engine awaits, as a surface that wraps the dispatch holds it.
    const answer = vi.mocked(config.dispatch).mock.results.at(-1)?.value;
    of(ROTATE)[0]?.settle(refusal("forbidden"));
    await answer;

    // The engine awaited the answer first: nothing stands between the answer and the offer.
    expect(engine.getSnapshot().actions).toEqual({ disable: "ready", rotate: "ready" });
    const next = engine.disable();
    await settled();
    expect(of(DISABLE)).toHaveLength(1);

    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    expect(await outcome).toMatchObject({ status: "refused" });
    expect(await next).toMatchObject({ status: "settled" });
  });

  test("a listener that names another target as it is told leaves the action aimed at the first", async () => {
    const { config, engine, of } = await linked();
    let renamed = false;
    engine.subscribe(() => {
      // Told that the actions are held back, the host answers with another resource.
      if (!renamed) {
        renamed = true;
        engine.configure({ ...config, target: itinerary });
      }
    });

    const outcome = engine.disable();
    await settled();

    // The reader asked to disable the collection's link, and that is the link the verb names.
    expect(of(DISABLE)[0]?.input).toEqual(collection);
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    // The answer is the collection's, so it changes nothing of the itinerary the engine now
    // answers for.
    expect(engine.getSnapshot()).toMatchObject({ change: null, target: itinerary });
  });

  test("a create is not sent while a reset or a disable of the link is in flight", async () => {
    // A personal resource's Disable is out when its record names an organization: the read
    // answers no link, and the reader's Create waits for the disable to settle.
    const { config, engine, of } = live({ scope: "personal" });
    const outcome = engine.disable();
    await settled();
    engine.configure({ ...config, scope: "organization" });
    of(READ)[0]?.settle(none);
    await settled();

    await engine.mint();
    expect(of(MINT)).toHaveLength(0);

    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;
    void engine.mint();

    expect(of(MINT)).toHaveLength(1);
  });

  test("an action the viewer may not run, or the resource cannot hold, reads as it did", async () => {
    // A personal resource offers no reset at all, and its disable waits on no link.
    const { engine, of } = live({ scope: "personal" });
    expect(engine.getSnapshot().actions).toEqual({ disable: "ready", rotate: "unavailable" });

    const outcome = engine.disable();
    await settled();

    expect(engine.getSnapshot().actions).toEqual({ disable: "waiting", rotate: "unavailable" });
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;
  });
});

describe("a withheld confirmation", () => {
  test.each([
    ["refused", fakeStudioToolContext({ confirm: async () => false })],
    ["asked of a context with no confirm seam", fakeStudioToolContext()],
  ])("is silence when it is %s", async (_case, context) => {
    const { engine, listener, of } = await linked({ context });
    const before = engine.getSnapshot();
    const spun: ShareLinkSnapshot["busy"][] = [];
    engine.subscribe(() => spun.push(engine.getSnapshot().busy));

    expect(await engine.rotate()).toEqual({ status: "withheld" });
    expect(await engine.disable()).toEqual({ status: "withheld" });

    // No verb ran, so there is no failure to show and nothing spun: the snapshot is as it was.
    expect(of(ROTATE)).toHaveLength(0);
    expect(of(DISABLE)).toHaveLength(0);
    expect(engine.getSnapshot()).toEqual(before);
    // What a listener was told of is the actions held back while each question was asked, and
    // offered again once it was answered. Nothing it was told of spins.
    expect(listener).toHaveBeenCalledTimes(4);
    expect(spun).toEqual([null, null, null, null]);
  });

  test("is silence when it is left to expire", async () => {
    const { config, engine, listener } = await linked();
    const before = engine.getSnapshot();
    engine.configure({
      ...config,
      dispatch: async () => refusal("confirmation-timeout"),
    });

    expect(await engine.disable()).toEqual({ status: "withheld" });
    expect(engine.getSnapshot()).toEqual(before);
    // Told twice: the actions held back while the question stood, and offered again after it.
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test("leaves the action free to be asked again, and it then runs", async () => {
    let approve = false;
    const { engine, of } = await linked({
      context: fakeStudioToolContext({ confirm: async () => approve }),
    });

    expect(await engine.rotate()).toEqual({ status: "withheld" });
    approve = true;
    const outcome = engine.rotate();
    await settled();
    expect(of(ROTATE)).toHaveLength(1);
    of(ROTATE)[0]?.settle(minted("share_2"));

    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot().token).toBe("share_2");
  });
});

describe("a disable", () => {
  test("revokes the link, knows none is set, and no later subscriber reads it again", async () => {
    const { engine, of, release } = await linked();

    const outcome = engine.disable();
    await settled();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });

    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toEqual({ ...empty, change: "disabled" });

    release();
    engine.subscribe(() => undefined);

    // The reader asked for no link, and the engine knows there is none.
    expect(of(READ)).toHaveLength(1);
  });

  test("mint creates a link again after one", async () => {
    const { engine, of } = await linked();
    const outcome = engine.disable();
    await settled();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;

    const again = engine.mint();
    of(MINT)[0]?.settle(minted("share_2"));
    await again;

    expect(engine.getSnapshot()).toMatchObject({ change: "minted", token: "share_2" });
  });

  test("no link found on a personal resource settles as done", async () => {
    // Disable is offered there without reading a link, so `not-found` is the API saying none
    // was active: the state the reader asked for.
    const { engine, of } = live({ scope: "personal" });

    const outcome = engine.disable();
    await settled();
    of(DISABLE)[0]?.settle(refusal("not-found"));

    expect(await outcome).toEqual({ linkWasActive: false, status: "settled" });
    expect(engine.getSnapshot()).toMatchObject({ change: "disabled", token: null });
  });

  test("no link found on an organization's resource is a failure, and the link stays", async () => {
    const { engine, of } = await linked();
    const failure = refusal("not-found");

    const outcome = engine.disable();
    await settled();
    of(DISABLE)[0]?.settle(failure);

    expect(await outcome).toEqual({ failure, status: "refused" });
    expect(engine.getSnapshot()).toMatchObject({ change: "read", token: "share_1" });
  });

  test("a read sent before a disable settled brings no link back", async () => {
    const { engine, of, release } = live({ token: "share_1" });

    const outcome = engine.disable();
    await settled();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;

    of(READ)[0]?.settle(found("share_1"));
    await settled();

    expect(engine.getSnapshot()).toEqual({ ...empty, change: "disabled" });

    release();
    engine.subscribe(() => undefined);

    // The reader asked for no link, so the dropped answer is not read again either.
    expect(of(READ)).toHaveLength(1);
  });

  test("a read dropped behind a disable that landed on a parked engine is not read again", async () => {
    const { engine, of, release } = live({ token: "share_1" });
    const outcome = engine.disable();
    await settled();

    release();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;
    of(READ)[0]?.settle(found("share_1"));
    await settled();
    engine.subscribe(() => undefined);

    expect(engine.getSnapshot()).toEqual({ ...empty, change: "disabled" });
    expect(of(READ)).toHaveLength(1);
  });

  test("a read that lands on a parked engine before the disable settles is not read again", async () => {
    const { engine, of, release } = live({ token: "share_1" });
    const outcome = engine.disable();
    await settled();
    expect(of(DISABLE)).toHaveLength(1);

    // The other order: the read answers nobody first, then the disable settles.
    release();
    of(READ)[0]?.settle(found("share_1"));
    await settled();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });

    engine.subscribe(() => undefined);
    await settled();

    expect(engine.getSnapshot()).toEqual({ ...empty, change: "disabled" });
    expect(of(READ)).toHaveLength(1);
  });

  test("a read sent after a disable was sent keeps its answer when the disable settles first", async () => {
    // A personal resource's Disable is in flight when its record names an organization, so the
    // engine reads the link: the read is the request sent last.
    const { config, engine, of } = live({ scope: "personal" });
    const outcome = engine.disable();
    await settled();
    engine.configure({ ...config, scope: "organization" });
    expect(of(READ)).toHaveLength(1);

    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toMatchObject({ change: "disabled", reading: true, token: null });

    of(READ)[0]?.settle(found("share_new"));
    await settled();

    expect(engine.getSnapshot()).toEqual({
      ...idle,
      actions: { disable: "ready", rotate: "ready" },
      change: "read",
      known: true,
      token: "share_new",
    });
  });

  test("a disable sent before a read leaves that read's answer when its own answer lands last", async () => {
    const { config, engine, of } = live({ scope: "personal" });
    const outcome = engine.disable();
    await settled();
    engine.configure({ ...config, scope: "organization" });

    of(READ)[0]?.settle(found("share_new"));
    await settled();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });

    // The verb ran, and the link the later request found stands.
    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toMatchObject({
      busy: null,
      change: "read",
      reading: false,
      token: "share_new",
    });
  });

  test("a failed read sent after a disable leaves what the disable settled, with its failure", async () => {
    const { config, engine, of } = live({ scope: "personal" });
    const outcome = engine.disable();
    await settled();
    engine.configure({ ...config, scope: "organization" });

    const failure = refusal("timeout");
    of(READ)[0]?.settle(failure);
    await settled();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;

    // A refused read says nothing of the link, so the disable's answer is still the latest word.
    expect(engine.getSnapshot()).toMatchObject({
      change: "disabled",
      readFailure: { failure, retryable: true },
      token: null,
    });
  });

  test("a disable approved after a read was sent outranks it, however long it was asked", async () => {
    let approve: (approved: boolean) => void = () => undefined;
    const context = fakeStudioToolContext({
      confirm: () =>
        new Promise<boolean>((resolve) => {
          approve = resolve;
        }),
    });
    const { config, engine, of } = live({ context, scope: "personal" });

    // The confirmation is asked, the read leaves, and only then does the disable's request.
    const outcome = engine.disable();
    engine.configure({ ...config, scope: "organization" });
    expect(of(READ)).toHaveLength(1);
    approve(true);
    await settled();

    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;
    of(READ)[0]?.settle(found("share_1"));
    await settled();

    expect(engine.getSnapshot()).toEqual({ ...empty, change: "disabled" });
  });

  test("a read sent after a disable and answered to nobody is read again by the next subscriber", async () => {
    const { config, engine, of, release } = live({ scope: "personal" });
    const outcome = engine.disable();
    await settled();
    engine.configure({ ...config, scope: "organization" });

    release();
    of(READ)[0]?.settle(found("share_new"));
    await settled();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;
    expect(engine.getSnapshot()).toEqual({ ...empty, change: "disabled" });

    // The read was the later word and nobody heard it, so its question is still open.
    engine.subscribe(() => undefined);

    expect(of(READ)).toHaveLength(2);
  });

  test("is judged by the scope it was sent under", async () => {
    // The record that made the resource personal is replaced while the disable is in flight.
    // The reader pressed Disable on a personal resource, where no link found is what they asked.
    const { config, engine, of } = live({ scope: "personal" });

    const outcome = engine.disable();
    await settled();
    engine.configure({ ...config, scope: "pending" });
    of(DISABLE)[0]?.settle(refusal("not-found"));

    expect(await outcome).toEqual({ linkWasActive: false, status: "settled" });
    expect(engine.getSnapshot()).toMatchObject({ change: "disabled", token: null });
  });

  test("spins once the confirmation is approved", async () => {
    const { engine, of } = await linked();

    const outcome = engine.disable();
    await settled();

    expect(engine.getSnapshot().busy).toBe("disable");

    of(DISABLE)[0]?.settle({ ok: true, summary: "" });
    await outcome;

    expect(engine.getSnapshot().busy).toBeNull();
  });
});

describe("action gating", () => {
  test("nothing is reset or disabled before there is a link", async () => {
    const { calls, engine } = live();

    expect(engine.getSnapshot().actions).toEqual({ disable: "waiting", rotate: "waiting" });
    expect(await engine.rotate()).toEqual({ status: "skipped" });
    expect(await engine.disable()).toEqual({ status: "skipped" });
    expect(calls.map((call) => call.name)).toEqual([READ]);
  });

  test("nothing is reset or disabled where the read found no link", async () => {
    const { calls, engine } = await unlinked();

    expect(engine.getSnapshot().actions).toEqual({ disable: "waiting", rotate: "waiting" });
    expect(await engine.rotate()).toEqual({ status: "skipped" });
    expect(await engine.disable()).toEqual({ status: "skipped" });
    expect(calls.map((call) => call.name)).toEqual([READ]);
  });

  test("a viewer without the edit grant is sent no read, and is refused every action", async () => {
    // Reading takes the same grant as a create, a reset and a disable: the API answers a viewer
    // whose role reads only 403, so the engine reads no link and offers nothing.
    const { calls, engine } = live({ canManage: false });
    await settled();

    expect(engine.getSnapshot()).toMatchObject({
      actions: { disable: "denied", rotate: "denied" },
      reading: false,
      token: null,
    });
    expect(await engine.read()).toBeUndefined();
    expect(await engine.mint()).toBeUndefined();
    expect(await engine.rotate()).toEqual({ status: "skipped" });
    expect(await engine.disable()).toEqual({ status: "skipped" });
    expect(calls).toEqual([]);
  });

  test("a link handed over to a viewer without the grant is offered nothing", async () => {
    const { calls, engine } = live({ canManage: false, token: "share_held" });
    await settled();

    expect(engine.getSnapshot().actions).toEqual({ disable: "denied", rotate: "denied" });
    expect(calls).toEqual([]);
  });

  test("a personal resource is offered Disable alone", async () => {
    const { engine, of } = live({ scope: "personal" });

    expect(await engine.rotate()).toEqual({ status: "skipped" });
    expect(of(ROTATE)).toHaveLength(0);

    void engine.disable();
    await settled();

    expect(of(DISABLE)).toHaveLength(1);
  });

  test("a grant that arrives sends the read it held, and the link opens the actions", async () => {
    const { calls, config, engine, of } = live({ canManage: false });
    await settled();
    expect(calls).toEqual([]);

    engine.configure({ ...config, canManage: true });
    expect(of(READ)).toHaveLength(1);

    of(READ)[0]?.settle(found("share_1"));
    await settled();

    expect(engine.getSnapshot()).toMatchObject({
      actions: { disable: "ready", rotate: "ready" },
      token: "share_1",
    });
  });

  test("a grant withdrawn from a viewer holding a link refuses both actions", async () => {
    const { config, engine, listener } = await linked();

    engine.configure({ ...config, canManage: false });

    expect(engine.getSnapshot().actions).toEqual({ disable: "denied", rotate: "denied" });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test("an action already running is not started again, its confirmation included", async () => {
    let approve: (approved: boolean) => void = () => undefined;
    const context = fakeStudioToolContext({
      confirm: () =>
        new Promise<boolean>((resolve) => {
          approve = resolve;
        }),
    });
    const { engine, of } = await linked({ context });

    const first = engine.rotate();

    // The confirmation is still being asked, and a second press asks no second one.
    expect(await engine.rotate()).toEqual({ status: "skipped" });

    approve(true);
    await settled();
    expect(await engine.rotate()).toEqual({ status: "skipped" });

    of(ROTATE)[0]?.settle(minted("share_2"));
    await first;

    expect(of(ROTATE)).toHaveLength(1);
  });

  test("a reset and a disable of one link run one after the other", async () => {
    const { engine, of } = await linked();

    const rotated = engine.rotate();

    // One link takes one management action at a time: side by side, the answer that landed last
    // would decide the token, whatever order the two were asked in.
    expect(await engine.disable()).toEqual({ status: "skipped" });
    await settled();

    expect(of(ROTATE)).toHaveLength(1);
    expect(of(DISABLE)).toHaveLength(0);
    expect(engine.getSnapshot().busy).toBe("rotate");

    of(ROTATE)[0]?.settle(minted("share_2"));
    await rotated;
    expect(engine.getSnapshot()).toMatchObject({ busy: null, token: "share_2" });

    const disabled = engine.disable();
    await settled();
    of(DISABLE)[0]?.settle({ ok: true, summary: "" });

    expect(await disabled).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toEqual({ ...empty, change: "disabled" });
  });

  test("a reset asked while a disable is in flight runs nothing", async () => {
    const { engine, of } = await linked();

    const disabled = engine.disable();
    await settled();

    expect(await engine.rotate()).toEqual({ status: "skipped" });
    expect(of(ROTATE)).toHaveLength(0);
    expect(engine.getSnapshot().busy).toBe("disable");

    of(DISABLE)[0]?.settle(refusal("forbidden"));
    await disabled;

    // The refused disable left the link, and the reset is free again.
    const rotated = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle(minted("share_2"));

    expect(await rotated).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toMatchObject({ busy: null, token: "share_2" });
  });

  test("an action asked while another's confirmation is still asked runs nothing", async () => {
    let approve: (approved: boolean) => void = () => undefined;
    const confirm = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          approve = resolve;
        }),
    );
    const { engine, of } = await linked({ context: fakeStudioToolContext({ confirm }) });

    const rotated = engine.rotate();

    expect(await engine.disable()).toEqual({ status: "skipped" });
    expect(confirm).toHaveBeenCalledTimes(1);

    // A withheld confirmation ends the reset, so the disable is asked for by the next call.
    approve(false);
    expect(await rotated).toEqual({ status: "withheld" });

    void engine.disable();
    await settled();

    expect(confirm).toHaveBeenCalledTimes(2);
    expect(of(DISABLE)).toHaveLength(0);
  });

  test("a parked engine runs no action", async () => {
    const { calls, engine, release } = await linked();
    release();

    expect(await engine.rotate()).toEqual({ status: "skipped" });
    expect(await engine.disable()).toEqual({ status: "skipped" });
    expect(calls.map((call) => call.name)).toEqual([READ]);
  });
});

describe("the context", () => {
  test("is layered for the confirmation and never flattened", async () => {
    // A host builds `map` as a getter so every dispatch reads the live client. A spread would
    // read it once, here, and freeze the answer.
    let reads = 0;
    const base = fakeStudioToolContext({ confirm: async () => true });
    const context: StudioToolContext = Object.defineProperty(base, "map", {
      get: () => {
        reads += 1;

        return null;
      },
    });
    const { engine, of } = await linked({ context });

    void engine.rotate();
    await settled();

    // The engine read nothing off the seam, and the tool reads it through the layer when it runs.
    const dispatched = of(ROTATE)[0]?.context;
    expect(reads).toBe(0);
    expect(Object.getPrototypeOf(dispatched)).toBe(context);
    expect(dispatched?.map).toBeNull();
    expect(reads).toBe(1);
  });

  test("the context and the dispatch configured last are the ones a command runs with", async () => {
    const { config, engine } = await linked();
    const context = fakeStudioToolContext({ confirm: async () => true });
    const dispatched = vi.fn().mockResolvedValue(minted("share_2"));
    const dispatch: ShareLinkDispatch = dispatched;

    engine.configure({ ...config, context, dispatch });
    await engine.rotate();

    expect(dispatched).toHaveBeenCalledTimes(1);
    expect(dispatched.mock.calls[0]?.[1]).toBe(ROTATE);
    expect(Object.getPrototypeOf(dispatched.mock.calls[0]?.[0])).toBe(context);
  });

  test("the read configured last is the one the engine reads with", async () => {
    const { config, engine } = live();
    const reader = vi.fn().mockResolvedValue(found("share_2"));
    const read: ShareLinkRead = reader;
    engine.configure({ ...config, read, target: itinerary });
    await settled();

    expect(reader).toHaveBeenCalledWith(config.context, itinerary);
    expect(engine.getSnapshot()).toMatchObject({ target: itinerary, token: "share_2" });
  });

  test("a read and a create run in the configured context itself", async () => {
    const { config, engine, of } = live();

    expect(of(READ)[0]?.context).toBe(config.context);

    of(READ)[0]?.settle(none);
    await settled();
    void engine.mint();

    expect(of(MINT)[0]?.context).toBe(config.context);
  });
});

describe("the lifecycle", () => {
  test("configure tells nobody when nothing it reads changed", async () => {
    const { config, engine, listener, of } = await linked();
    const before = engine.getSnapshot();

    // A fresh literal naming the same resource is the same target.
    engine.configure({ ...config, target: { ...collection } });

    expect(engine.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
    expect(of(READ)).toHaveLength(1);
  });

  test("the snapshot is one object between changes", () => {
    const { engine } = live();

    expect(engine.getSnapshot()).toBe(engine.getSnapshot());
  });

  test("each subscription leaves once, and the last one parks", async () => {
    const { engine, of, release } = live();
    const second = engine.subscribe(() => undefined);

    release();
    release();

    // Still watched by the second subscriber, so the answer is kept.
    of(READ)[0]?.settle(found("share_1"));
    await settled();
    expect(engine.getSnapshot().token).toBe("share_1");

    second();
    expect(await engine.rotate()).toEqual({ status: "skipped" });
  });

  test("a reset in flight when the engine parks still lands", async () => {
    // A reset is a write: the previous token is gone whether or not anyone is watching, so the
    // engine keeps the answer rather than a token that opens nothing.
    const { engine, of, release } = await linked();

    const outcome = engine.rotate();
    await settled();
    release();
    of(ROTATE)[0]?.settle(minted("share_2"));

    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toMatchObject({ busy: null, token: "share_2" });
  });

  test("dispose is a latch: nothing is asked, told or changed after it", async () => {
    const { config, engine, listener, of } = live();

    engine.dispose();
    engine.dispose();
    listener.mockClear();
    const frozen = engine.getSnapshot();

    of(READ)[0]?.settle(found("share_1"));
    await settled();
    engine.configure({ ...config, canManage: false, target: itinerary });
    const release = engine.subscribe(listener);
    await engine.read();
    await engine.mint();

    expect(await engine.rotate()).toEqual({ status: "skipped" });
    expect(await engine.disable()).toEqual({ status: "skipped" });
    expect(engine.getSnapshot()).toBe(frozen);
    expect(listener).not.toHaveBeenCalled();
    expect(of(READ)).toHaveLength(1);
    expect(of(MINT)).toHaveLength(0);
    expect(release).not.toThrow();
  });

  test("a subscriber that arrives after dispose, on an engine nobody watched, asks for nothing", async () => {
    const { calls, engine } = rig();

    engine.dispose();
    const listener = vi.fn();
    const release = engine.subscribe(listener);
    await settled();

    expect(calls).toHaveLength(0);
    expect(engine.getSnapshot().reading).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    expect(release).not.toThrow();
  });

  test("a listener that throws stops neither the read nor the listeners after it", async () => {
    const surfaced = surfacedFaults();
    const fault = new Error("the listener broke");
    const { engine, of } = rig();
    const after = vi.fn();
    engine.subscribe(() => {
      throw fault;
    });
    engine.subscribe(after);

    of(READ)[0]?.settle(found("share_1"));
    await settled();

    expect(after).toHaveBeenCalledTimes(1);
    expect(engine.getSnapshot()).toMatchObject({ change: "read", reading: false });
    expect(engine.getSnapshot().token).toBe("share_1");
    // One fault for each change the listener was told of, each raised apart from the engine.
    expect(surfaced).toHaveLength(2);
    for (const raise of surfaced) {
      expect(raise).toThrow(fault);
    }
  });

  test("a reset under a listener that throws keeps its own outcome", async () => {
    const { engine, of } = await linked();
    const surfaced = surfacedFaults();
    const fault = new Error("the listener broke");
    engine.subscribe(() => {
      throw fault;
    });

    const outcome = engine.rotate();
    await settled();
    of(ROTATE)[0]?.settle(minted("share_2"));

    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toMatchObject({ busy: null, change: "rotated", token: "share_2" });
    // One fault for each change the listener was told of: the actions held back as the reset
    // was called, its request running, and its answer.
    expect(surfaced).toHaveLength(3);
    for (const raise of surfaced) {
      expect(raise).toThrow(fault);
    }
  });

  test("a reset answered after dispose changes nothing", async () => {
    const { engine, of } = await linked();

    const outcome = engine.rotate();
    await settled();
    engine.dispose();
    const frozen = engine.getSnapshot();
    of(ROTATE)[0]?.settle(minted("share_2"));

    expect(await outcome).toEqual({ linkWasActive: true, status: "settled" });
    expect(engine.getSnapshot()).toBe(frozen);
  });
});

/** The dispatch the probes ask about, declared and never built. */
declare const typedDispatch: ShareLinkDispatch;

/** A studio's own dispatch slice, declared and never built. */
declare const studioDispatcher: ToolBusDispatch<
  StudioToolContext,
  StudioToolInputs,
  StudioToolOutputs
>;

describe("what a share link's dispatch answers", () => {
  test("is each verb's own data, so the engine reads the token with no reader of its own", () => {
    type MintAnswer = Awaited<ReturnType<typeof typedDispatch<"studio.shareLink.mint">>>;
    type RotateAnswer = Awaited<ReturnType<typeof typedDispatch<"studio.shareLink.rotate">>>;
    type DisableAnswer = Awaited<ReturnType<typeof typedDispatch<"studio.shareLink.disable">>>;

    expect(holds<Same<MintAnswer, ToolResult<{ shareToken: string }>>>(true)).toBe(true);
    expect(holds<Same<RotateAnswer, ToolResult<{ shareToken: string }>>>(true)).toBe(true);
    expect(holds<Same<DisableAnswer, ToolResult<undefined>>>(true)).toBe(true);
  });

  test("is fitted by a bus that names the studio's outputs, and by no dispatch that answers a bare result", () => {
    // What the docblock tells a host to write. Never called: the assignment is the assertion.
    const fromBus: ShareLinkDispatch = (context, name, input) =>
      studioDispatcher.dispatch(context, name, input);
    type Bare = (
      context: StudioToolContext,
      name: string,
      input: ShareLinkTarget,
    ) => Promise<ToolResult>;

    expect(fromBus).toBeTypeOf("function");
    // A bare result says nothing of a token, so a slot that reads one refuses it.
    expect(holds<Bare extends ShareLinkDispatch ? true : false>(false)).toBe(false);
  });
});
