import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from "vite-plus/test";

import {
  MountayaAuthenticationError,
  MountayaBillingError,
  MountayaConflictError,
  MountayaForbiddenError,
  MountayaNotFoundError,
  MountayaPayloadTooLargeError,
  MountayaRateLimitError,
  MountayaServerError,
} from "@mountaya/client";

import {
  type ConversationFaults,
  type ConversationFaultsConfig,
  type ConversationWriter,
  createConversationFaults,
} from "./conversationFaults.js";

const copy = {
  generic: "GENERIC",
  missingOrganization: "MISSING_ORGANIZATION",
  noAccess: "NO_ACCESS",
  notConfigured: "NOT_CONFIGURED",
  notEntitled: "NOT_ENTITLED",
  rateLimited: "RATE_LIMITED",
  tooLarge: "TOO_LARGE",
};

const ORGANIZATION_ID = "0193b0ca-6f52-7c1e-9a44-0d2f8e5c1b3a";

/**
 * writerSpy is the narrow store surface the faults write through, as spies: the
 * whole point of the writer seam is that this module never touches a store, so a
 * fault's entire observable effect is these three calls in this order.
 */
const writerSpy = () => ({
  appendError: vi.fn<ConversationWriter["appendError"]>(),
  setRunId: vi.fn<ConversationWriter["setRunId"]>(),
  setSessionState: vi.fn<ConversationWriter["setSessionState"]>(),
});

let writer: ReturnType<typeof writerSpy>;
let invalidateAiConfig: Mock<NonNullable<ConversationFaultsConfig["invalidateAiConfig"]>>;
let onSettled: Mock<NonNullable<ConversationFaultsConfig["onSettled"]>>;
let faults: ConversationFaults;

beforeEach(() => {
  writer = writerSpy();
  invalidateAiConfig = vi.fn<NonNullable<ConversationFaultsConfig["invalidateAiConfig"]>>();
  onSettled = vi.fn<NonNullable<ConversationFaultsConfig["onSettled"]>>();
  faults = createConversationFaults({
    copy: copy,
    invalidateAiConfig,
    onSettled,
    writer,
  });
});

describe("handleStartError", () => {
  test("surfaces the no-access copy and clears the run on a 403", () => {
    faults.handleStartError(ORGANIZATION_ID, new MountayaForbiddenError("forbidden", 403, []));

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("NO_ACCESS");
    expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
    // A viewer's own role is what failed, not the organization's credential, so
    // refetching the AI config would be a request that can only confirm what is
    // already cached.
    expect(invalidateAiConfig).not.toHaveBeenCalled();
  });

  test("surfaces the no-access copy, not the generic one, on the 404 a non-member's start answers", () => {
    // A start for an organization the signed-in reader does not belong to is answered 404, so
    // no reader learns which organizations exist. It is the same fact as a viewer's 403 for this
    // reader: they may not run the co-pilot there, and starting again meets the same answer. Read
    // as an unknown failure, it would tell them to try again.
    const invalidateMemberships = vi.fn();
    const outsider = createConversationFaults({ copy, invalidateMemberships, writer });

    outsider.handleStartError(ORGANIZATION_ID, new MountayaNotFoundError("not found", 404, []));

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("NO_ACCESS");
    expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
    expect(invalidateMemberships).toHaveBeenCalledOnce();
  });

  test("surfaces the generic copy on the 404 refusing the stream of a run the start opened", () => {
    // The start was answered and its run opened, then the gateway answered the run's stream 404:
    // the run is one it no longer holds, expired or closed. Read as a refused start, it would
    // tell an editor to ask for a role they hold. The memberships are read again all the same,
    // since a run closed for a member who lost the write role answers the same 404.
    const invalidateMemberships = vi.fn();
    const reader = createConversationFaults({ copy, invalidateMemberships, writer });

    reader.handleStartError(
      ORGANIZATION_ID,
      new MountayaNotFoundError("not found", 404, []),
      "run-1",
    );

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("GENERIC");
    expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
    expect(invalidateMemberships).toHaveBeenCalledOnce();
  });

  test.each([
    ["a 403", new MountayaForbiddenError("forbidden", 403, []), "NO_ACCESS"],
    ["a 402", new MountayaBillingError("not entitled", 402, []), "NOT_ENTITLED"],
  ])(
    "reads %s refusing the stream of a run the start opened as it reads it on the start",
    (_status, error, expected) => {
      // Only the 404 means something else once a run opened: a role or an agreement refused is the
      // same fact on the stream as on the start.
      faults.handleStartError(ORGANIZATION_ID, error, "run-1");

      expect(writer.appendError).toHaveBeenCalledExactlyOnceWith(expected);
    },
  );

  test.each([
    [
      "PAYMENT_REQUIRED",
      new MountayaBillingError("no product", 402, [
        { extensions: { code: "PAYMENT_REQUIRED" }, message: "no product" },
      ]),
    ],
    ["any other 402", new MountayaBillingError("billing", 402, [])],
  ])("surfaces the not-entitled copy on a 402 refusal of the start (%s)", (_name, error) => {
    faults.handleStartError(ORGANIZATION_ID, error);

    // The organization does not hold the product, which a retry never changes, so the reader is
    // told the fact rather than asked to try again.
    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("NOT_ENTITLED");
    expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
    expect(invalidateAiConfig).not.toHaveBeenCalled();
  });

  test("refreshes the organization's AI config exactly once on a 409 AI_PROVIDER_NOT_CONFIGURED", () => {
    faults.handleStartError(
      ORGANIZATION_ID,
      new MountayaConflictError("no provider", 409, [
        { extensions: { code: "AI_PROVIDER_NOT_CONFIGURED" }, message: "no provider" },
      ]),
    );

    // The credential vanished between opening the surface and starting the run,
    // so the cached read is stale by exactly the fact that produced this failure:
    // refetching it flips the surface to its setup card.
    expect(invalidateAiConfig).toHaveBeenCalledExactlyOnceWith(ORGANIZATION_ID);
    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("NOT_CONFIGURED");
    expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
  });

  test("falls back to the generic recovery for a 409 carrying a different code", () => {
    faults.handleStartError(
      ORGANIZATION_ID,
      new MountayaConflictError("conflict", 409, [
        { extensions: { code: "RUN_ALREADY_OPEN" }, message: "conflict" },
      ]),
    );

    // Only the credential code earns the refetch: a 409 the host does not
    // recognize must not spend a request guessing.
    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("GENERIC");
    expect(invalidateAiConfig).not.toHaveBeenCalled();
  });

  test("falls back to the generic recovery for a status the host does not gate on", () => {
    faults.handleStartError(ORGANIZATION_ID, new MountayaServerError("boom", 500, []));

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("GENERIC");
    expect(invalidateAiConfig).not.toHaveBeenCalled();
  });

  test("surfaces the too-large copy, never the generic one, on a start refused 413", () => {
    // A start whose manifest grows past the payload bound once encoded is refused under its key,
    // and every start draws a key of its own: telling the viewer to try again sends them into
    // the same refusal each time.
    faults.handleStartError(
      ORGANIZATION_ID,
      new MountayaPayloadTooLargeError("too large", 413, [{ message: "Too large." }]),
    );

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("TOO_LARGE");
    expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
    expect(invalidateAiConfig).not.toHaveBeenCalled();
  });

  test("surfaces the rate-limited copy, never the generic one, on a start refused 429", () => {
    const invalidateMemberships = vi.fn();
    const limited = createConversationFaults({ copy, invalidateMemberships, writer });

    limited.handleStartError(ORGANIZATION_ID, new MountayaRateLimitError("limited", 429, []));

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("RATE_LIMITED");
    // A rate says nothing of the viewer's standing in the organization.
    expect(invalidateMemberships).not.toHaveBeenCalled();
  });

  test("reads a 413 and a 429 structurally, as a duplicate client raises them", () => {
    faults.handleStartError(ORGANIZATION_ID, { message: "too large", status: 413 });
    faults.handleStartError(ORGANIZATION_ID, { message: "limited", status: 429 });

    expect(writer.appendError.mock.calls).toEqual([["TOO_LARGE"], ["RATE_LIMITED"]]);
  });

  test("falls back to the generic recovery for a throw that is not a run-start error", () => {
    // The start path can reject with anything the fetch layer raises (a network
    // TypeError, an abort), and none of it carries a status to branch on.
    faults.handleStartError(ORGANIZATION_ID, new TypeError("network down"));

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("GENERIC");
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
    expect(invalidateAiConfig).not.toHaveBeenCalled();
  });

  test("classifies a refusal that fails instanceof, because a duplicate client resolves twice", () => {
    // The case this holds: the failure arrives from `@mountaya/client`, a PEER, and a tree
    // that resolves two copies of it hands back an error whose class object is not the one
    // this checkout imported. `instanceof` answers false there and every branch above
    // silently takes the generic arm, so a viewer is told "something went wrong" instead of
    // "you do not have access". The read is structural for exactly that reason, and this is a
    // shape no class can satisfy.
    faults.handleStartError(ORGANIZATION_ID, {
      code: "AI_PROVIDER_NOT_CONFIGURED",
      message: "no provider",
      status: 409,
    });

    expect(invalidateAiConfig).toHaveBeenCalledExactlyOnceWith(ORGANIZATION_ID);
    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("NOT_CONFIGURED");
  });

  test("drops the run id before writing the fault", () => {
    const order: string[] = [];
    const ordered = createConversationFaults({
      copy: copy,
      invalidateAiConfig,
      writer: {
        appendError: () => order.push("appendError"),
        setRunId: () => order.push("setRunId"),
        setSessionState: () => order.push("setSessionState"),
      },
    });

    ordered.handleStartError(ORGANIZATION_ID, new MountayaForbiddenError("forbidden", 403, []));

    // The started guard is already dropped by the time this runs, so clearing
    // the run id FIRST is what makes the next submit open a fresh run rather
    // than post a follow-up into a consumer whose loop already exited.
    expect(order).toEqual(["setRunId", "setSessionState", "appendError"]);
  });
});

describe("recover", () => {
  test("for a run that is gone, clears the run, surfaces the generic copy, and re-enables input", () => {
    faults.recover(true);

    expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("GENERIC");
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
  });

  test("for a run that is kept, keeps its id so a reload resumes it", () => {
    faults.recover(false);

    expect(writer.setRunId).not.toHaveBeenCalled();
    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("GENERIC");
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
  });

  test("surfaces the too-large copy for a follow-up refused 413, and keeps the run", () => {
    // The input refused for its size: the run is still there, and a shorter message reaches it.
    faults.recover(false, new MountayaPayloadTooLargeError("too large", 413, []));

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("TOO_LARGE");
    expect(writer.setRunId).not.toHaveBeenCalled();
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
  });

  test("surfaces the rate-limited copy for a follow-up refused 429", () => {
    faults.recover(false, new MountayaRateLimitError("limited", 429, []));

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("RATE_LIMITED");
  });

  test("surfaces the generic copy for a follow-up that failed with any other status", () => {
    faults.recover(false, new MountayaServerError("boom", 500, []));

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("GENERIC");
  });
});

describe("missingOrganization", () => {
  test("surfaces the surface-specific hint and leaves the run id alone", () => {
    faults.missingOrganization();

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("MISSING_ORGANIZATION");
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
    // No run opened, so there is no run id to clear.
    expect(writer.setRunId).not.toHaveBeenCalled();
  });
});

describe("resumeFailed", () => {
  test("drops the run id, re-enables input and settles, in that order, writing no line", () => {
    const order: string[] = [];
    const ordered = createConversationFaults({
      copy: copy,
      onSettled: () => order.push("onSettled"),
      writer: {
        appendError: () => order.push("appendError"),
        setRunId: (runId) => order.push(`setRunId:${String(runId)}`),
        setSessionState: (state) => order.push(`setSessionState:${state}`),
      },
    });

    ordered.resumeFailed(new MountayaServerError("boom", 500, []));

    // The transcript the reconnect would have continued stands as it was, and a reload resumes
    // no run that is gone: the URL mirror the settle feeds reads the dropped id.
    expect(order).toEqual(["setRunId:null", "setSessionState:awaiting_input", "onSettled"]);
  });

  test("settles a reconnect that failed with no answer, and asks the host for nothing", () => {
    const invalidateMemberships = vi.fn();
    const onSignInRefused = vi.fn();
    const quiet = createConversationFaults({
      copy,
      invalidateAiConfig,
      invalidateMemberships,
      onSignInRefused,
      writer,
    });

    quiet.resumeFailed(new TypeError("network down"));

    expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
    expect(writer.appendError).not.toHaveBeenCalled();
    expect(invalidateAiConfig).not.toHaveBeenCalled();
    expect(invalidateMemberships).not.toHaveBeenCalled();
    expect(onSignInRefused).not.toHaveBeenCalled();
  });
});

describe("onSettled", () => {
  test("runs after a start failure and after a recovery, but not for a missing organization", () => {
    faults.handleStartError(ORGANIZATION_ID, new MountayaForbiddenError("forbidden", 403, []));
    expect(onSettled).toHaveBeenCalledTimes(1);

    faults.recover(true);
    expect(onSettled).toHaveBeenCalledTimes(2);

    // A missing organization opened no run, so a surface that mirrors run ids
    // into the URL has nothing new to write.
    faults.missingOrganization();
    expect(onSettled).toHaveBeenCalledTimes(2);
  });

  test("fires once per start failure whichever branch resolved it", () => {
    faults.handleStartError(
      ORGANIZATION_ID,
      new MountayaConflictError("no provider", 409, [
        { extensions: { code: "AI_PROVIDER_NOT_CONFIGURED" }, message: "no provider" },
      ]),
    );

    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  test("is optional: a surface that mirrors nothing omits it", () => {
    const silent = createConversationFaults({ copy: copy, invalidateAiConfig, writer });

    expect(() => {
      silent.recover(true);
      silent.handleStartError(ORGANIZATION_ID, new MountayaForbiddenError("forbidden", 403, []));
      silent.missingOrganization();
    }).not.toThrow();
  });
});

test("a host with no cache still gets the fault, without the invalidation", () => {
  // The seam's defined absence, and the reason it is optional at all. A host holding no
  // cache of its own has nothing to mark stale (the AI configuration is not in the public
  // contract), and the message telling the viewer their credential is gone must not depend
  // on the refresh that follows it. So the fault is written either way and only the "notice
  // sooner" half is skipped.
  const bare = createConversationFaults({ copy: copy, writer });

  bare.handleStartError(
    ORGANIZATION_ID,
    new MountayaConflictError("no provider", 409, [
      { extensions: { code: "AI_PROVIDER_NOT_CONFIGURED" }, message: "no provider" },
    ]),
  );

  expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("NOT_CONFIGURED");
  expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
});

describe("invalidateMemberships", () => {
  let invalidateMemberships: Mock<NonNullable<ConversationFaultsConfig["invalidateMemberships"]>>;
  let watched: ConversationFaults;

  beforeEach(() => {
    invalidateMemberships = vi.fn<NonNullable<ConversationFaultsConfig["invalidateMemberships"]>>();
    watched = createConversationFaults({ copy: copy, invalidateMemberships, writer });
  });

  test.each([
    ["a 402", new MountayaBillingError("not entitled", 402, [])],
    ["a 403", new MountayaForbiddenError("forbidden", 403, [])],
    ["a 404", new MountayaNotFoundError("not found", 404, [])],
  ])("reads the memberships again after %s on a run's start or its stream", (_status, error) => {
    // The role or the agreement the surface gated the conversation on moved under it, so the
    // notice the surface shows next follows what the viewer holds now.
    watched.handleStartError(ORGANIZATION_ID, error);

    expect(invalidateMemberships).toHaveBeenCalledOnce();
  });

  test("reads the memberships again for a follow-up the gateway answered 404, and only then", () => {
    // A run closed because its member lost access to its organization answers the follow-up
    // 404. The engine's own refusal of a run it already let go, and a dropped connection, say
    // nothing of access.
    watched.recover(false, new TypeError("network down"));
    watched.recover(true, new Error("the run has ended"));
    watched.recover(true);
    expect(invalidateMemberships).not.toHaveBeenCalled();

    watched.recover(true, new MountayaNotFoundError("not found", 404, []));
    expect(invalidateMemberships).toHaveBeenCalledOnce();
  });

  test("leaves the memberships alone for a refusal that says nothing about access", () => {
    watched.handleStartError(
      ORGANIZATION_ID,
      new MountayaConflictError("no provider", 409, [
        { extensions: { code: "AI_PROVIDER_NOT_CONFIGURED" }, message: "no provider" },
      ]),
    );
    watched.handleStartError(ORGANIZATION_ID, new MountayaServerError("boom", 500, []));
    watched.handleStartError(ORGANIZATION_ID, new Error("offline"));
    watched.missingOrganization();

    expect(invalidateMemberships).not.toHaveBeenCalled();
  });

  test("still writes the fault's own copy beside the refresh", () => {
    watched.handleStartError(ORGANIZATION_ID, new MountayaForbiddenError("forbidden", 403, []));

    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("NO_ACCESS");
  });
});

describe("onSignInRefused", () => {
  let invalidateMemberships: Mock<NonNullable<ConversationFaultsConfig["invalidateMemberships"]>>;
  let onSignInRefused: Mock<NonNullable<ConversationFaultsConfig["onSignInRefused"]>>;
  let signedIn: ConversationFaults;

  /** refused is the 401 the API answers a credential it no longer accepts. */
  const refused = () => new MountayaAuthenticationError("not signed in", 401, []);

  beforeEach(() => {
    invalidateMemberships = vi.fn<NonNullable<ConversationFaultsConfig["invalidateMemberships"]>>();
    onSignInRefused = vi.fn<NonNullable<ConversationFaultsConfig["onSignInRefused"]>>();
    signedIn = createConversationFaults({
      copy: copy,
      invalidateAiConfig,
      invalidateMemberships,
      onSignInRefused,
      writer,
    });
  });

  test("tells the host once when a run's start is answered 401, with the generic line", () => {
    signedIn.handleStartError(ORGANIZATION_ID, refused());

    expect(onSignInRefused).toHaveBeenCalledOnce();
    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("GENERIC");
    expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
    expect(writer.setSessionState).toHaveBeenCalledExactlyOnceWith("awaiting_input");
    // A refused credential says nothing of the viewer's role or of the organization's provider.
    expect(invalidateMemberships).not.toHaveBeenCalled();
    expect(invalidateAiConfig).not.toHaveBeenCalled();
  });

  test("tells the host once when the stream of a run the start opened is answered 401", () => {
    // The API ends a stream once the session it was opened with is signed out, and the reopen's
    // 401 is what the run's read rejects with.
    signedIn.handleStartError(ORGANIZATION_ID, refused(), "run-1");

    expect(onSignInRefused).toHaveBeenCalledOnce();
    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("GENERIC");
    expect(invalidateMemberships).not.toHaveBeenCalled();
  });

  test("tells the host once when a follow-up is answered 401, and keeps the run", () => {
    signedIn.recover(false, refused());

    expect(onSignInRefused).toHaveBeenCalledOnce();
    expect(writer.appendError).toHaveBeenCalledExactlyOnceWith("GENERIC");
    expect(writer.setRunId).not.toHaveBeenCalled();
    expect(invalidateMemberships).not.toHaveBeenCalled();
  });

  test("tells the host once when a reconnect is answered 401, and writes no line", () => {
    signedIn.resumeFailed(refused());

    expect(onSignInRefused).toHaveBeenCalledOnce();
    expect(writer.appendError).not.toHaveBeenCalled();
    expect(writer.setRunId).toHaveBeenCalledExactlyOnceWith(null);
    expect(invalidateMemberships).not.toHaveBeenCalled();
  });

  test("tells the host once per refusal", () => {
    signedIn.handleStartError(ORGANIZATION_ID, refused());
    signedIn.recover(false, refused());
    signedIn.resumeFailed(refused());

    expect(onSignInRefused).toHaveBeenCalledTimes(3);
  });

  test("reads a 401 structurally, as a duplicate client raises it", () => {
    signedIn.handleStartError(ORGANIZATION_ID, { message: "not signed in", status: 401 });

    expect(onSignInRefused).toHaveBeenCalledOnce();
  });

  test.each([
    ["a 402", new MountayaBillingError("not entitled", 402, [])],
    ["a 403", new MountayaForbiddenError("forbidden", 403, [])],
    ["a 404", new MountayaNotFoundError("not found", 404, [])],
    [
      "a 409",
      new MountayaConflictError("no provider", 409, [
        { extensions: { code: "AI_PROVIDER_NOT_CONFIGURED" }, message: "no provider" },
      ]),
    ],
    ["a 429", new MountayaRateLimitError("limited", 429, [])],
    ["a 500", new MountayaServerError("boom", 500, [])],
    ["a dropped connection", new TypeError("network down")],
    ["the engine's own refusal", new Error("the run has ended")],
  ])("leaves the host alone for %s, wherever it was answered", (_name, error) => {
    signedIn.handleStartError(ORGANIZATION_ID, error);
    signedIn.handleStartError(ORGANIZATION_ID, error, "run-1");
    signedIn.recover(false, error);
    signedIn.recover(true, error);
    signedIn.resumeFailed(error);

    expect(onSignInRefused).not.toHaveBeenCalled();
  });

  test("is asked for nothing by a follow-up that names no failure, or a missing organization", () => {
    signedIn.recover(true);
    signedIn.missingOrganization();

    expect(onSignInRefused).not.toHaveBeenCalled();
  });

  test("is optional: a host that leaves it out still gets every fault written", () => {
    const bare = createConversationFaults({ copy: copy, onSettled, writer });

    expect(() => {
      bare.handleStartError(ORGANIZATION_ID, refused());
      bare.recover(false, refused());
      bare.resumeFailed(refused());
    }).not.toThrow();

    expect(writer.appendError.mock.calls).toEqual([["GENERIC"], ["GENERIC"]]);
    expect(onSettled).toHaveBeenCalledTimes(3);
  });
});

describe("the host's invalidations", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** surfacedFaults holds the tasks queued on a microtask, where the runtime raises a fault. */
  const surfacedFaults = (): (() => void)[] => {
    const surfaced: (() => void)[] = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    return surfaced;
  };

  test("run after the fault is written and settled", () => {
    const order: string[] = [];
    const ordered = createConversationFaults({
      copy: copy,
      invalidateAiConfig: () => order.push("invalidateAiConfig"),
      invalidateMemberships: () => order.push("invalidateMemberships"),
      onSettled: () => order.push("onSettled"),
      writer: {
        appendError: () => order.push("appendError"),
        setRunId: () => order.push("setRunId"),
        setSessionState: () => order.push("setSessionState"),
      },
    });

    ordered.handleStartError(
      ORGANIZATION_ID,
      new MountayaConflictError("no provider", 409, [
        { extensions: { code: "AI_PROVIDER_NOT_CONFIGURED" }, message: "no provider" },
      ]),
    );
    ordered.handleStartError(ORGANIZATION_ID, new MountayaForbiddenError("forbidden", 403, []));

    expect(order).toEqual([
      "setRunId",
      "setSessionState",
      "appendError",
      "onSettled",
      "invalidateAiConfig",
      "setRunId",
      "setSessionState",
      "appendError",
      "onSettled",
      "invalidateMemberships",
    ]);
  });

  test("that throw leave the fault written and surface apart", () => {
    const surfaced = surfacedFaults();
    const fault = new Error("the host's cache is gone");
    const throwing = createConversationFaults({
      copy: copy,
      invalidateMemberships: () => {
        throw fault;
      },
      onSettled,
      writer,
    });

    expect(() => {
      throwing.handleStartError(ORGANIZATION_ID, new MountayaForbiddenError("forbidden", 403, []));
      throwing.recover(true, new MountayaNotFoundError("not found", 404, []));
    }).not.toThrow();

    expect(writer.appendError).toHaveBeenNthCalledWith(1, "NO_ACCESS");
    expect(writer.appendError).toHaveBeenNthCalledWith(2, "GENERIC");
    expect(onSettled).toHaveBeenCalledTimes(2);
    expect(surfaced).toHaveLength(2);
    expect(surfaced[0]).toThrow(fault);
  });

  test("tell a refused sign-in after the fault is written and settled", () => {
    const order: string[] = [];
    const ordered = createConversationFaults({
      copy: copy,
      onSettled: () => order.push("onSettled"),
      onSignInRefused: () => order.push("onSignInRefused"),
      writer: {
        appendError: () => order.push("appendError"),
        setRunId: () => order.push("setRunId"),
        setSessionState: () => order.push("setSessionState"),
      },
    });
    const refused = new MountayaAuthenticationError("not signed in", 401, []);

    ordered.handleStartError(ORGANIZATION_ID, refused);
    ordered.recover(false, refused);
    ordered.resumeFailed(refused);

    expect(order).toEqual([
      "setRunId",
      "setSessionState",
      "appendError",
      "onSettled",
      "onSignInRefused",
      "appendError",
      "setSessionState",
      "onSettled",
      "onSignInRefused",
      "setRunId",
      "setSessionState",
      "onSettled",
      "onSignInRefused",
    ]);
  });

  test("leave the fault written and surface apart a sign-in seam that throws", () => {
    const surfaced = surfacedFaults();
    const fault = new Error("the host's sign-in check is gone");
    const throwing = createConversationFaults({
      copy: copy,
      onSettled,
      onSignInRefused: () => {
        throw fault;
      },
      writer,
    });
    const refused = new MountayaAuthenticationError("not signed in", 401, []);

    expect(() => {
      throwing.handleStartError(ORGANIZATION_ID, refused);
      throwing.recover(false, refused);
      throwing.resumeFailed(refused);
    }).not.toThrow();

    expect(writer.appendError.mock.calls).toEqual([["GENERIC"], ["GENERIC"]]);
    expect(writer.setRunId.mock.calls).toEqual([[null], [null]]);
    expect(onSettled).toHaveBeenCalledTimes(3);
    expect(surfaced).toHaveLength(3);
    expect(surfaced[0]).toThrow(fault);
  });
});
