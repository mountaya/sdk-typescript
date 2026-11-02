import { surfaceFault } from "../../rules/listeners.js";
import type { AgentEngineState } from "../engines/session.js";
import { statusOf } from "./errorStatus.js";

/**
 * ConversationWriter is the narrow store surface a fault writes through: the
 * error turn it appends, the run id it drops, and the lifecycle state it parks
 * the conversation on. Deliberately three methods and no key: a multi-chat
 * surface binds one writer per thread and a single-conversation surface binds an
 * unkeyed one, so which conversation is being written stays entirely with the
 * caller and never enters this module.
 */
export interface ConversationWriter {
  appendError(message: string): void;
  setRunId(runId: string | null): void;
  setSessionState(state: AgentEngineState): void;
}

/**
 * ConversationFaultCopy is the already-localized copy a fault surfaces, so this
 * module stays a pure, i18n-free mapping. generic covers a transport fault and
 * any unrecognized start failure; missingOrganization is the surface-specific
 * hint shown when no organization can scope the run (the co-pilot names the
 * resource to open, the director names the itinerary still loading); noAccess,
 * notConfigured and notEntitled are the gating failures the gateway reports by status;
 * rateLimited and tooLarge are the refusals of a request the gateway would not take as sent.
 */
export interface ConversationFaultCopy {
  generic: string;
  missingOrganization: string;
  /**
   * What a viewer reads when the run is refused for their role or their membership: a 403, or the
   * 404 a start answers for an organization the reader does not belong to. A 404 refusing the
   * stream of a run that opened is a run the gateway no longer holds, and reads `generic`.
   */
  noAccess: string;
  /** What a viewer reads when the organization has no AI provider configured (409). */
  notConfigured: string;
  /**
   * What a viewer reads when the organization's agreement does not include the product (402):
   * a fact a retry never changes.
   */
  notEntitled: string;
  /**
   * What a viewer reads when the gateway refused a start or a follow-up for its rate (429) after
   * the client's own waits ran out: a moment later, the same message goes through.
   */
  rateLimited: string;
  /**
   * What a viewer reads when the gateway refused a start or a follow-up as too large (413): the
   * body over its ceiling, or what the run would be handed, the tools the page provides included,
   * over the payload bound once encoded. The same request meets the same answer, so the line
   * says what changes it rather than asking for a retry.
   */
  tooLarge: string;
}

/**
 * ConversationFaultsConfig is what one conversation's fault handling writes through: the
 * localized `copy` it surfaces, the `writer` of the conversation's store, and the optional
 * seams the host answers.
 */
export interface ConversationFaultsConfig {
  copy: ConversationFaultCopy;
  /**
   * invalidateAiConfig refreshes the organization's AI-config read after the
   * gateway reports the credential is gone, so the surface flips to its setup
   * card instead of offering a conversation that cannot start.
   *
   * Optional, because its absence is a defined answer rather than a gap: a host with no
   * cache of its own has nothing to mark stale, and the config is re-read on the next
   * natural fetch. The fault still surfaces its message either way: the invalidation
   * only decides how soon the surface notices the credential is gone. It is called once the
   * fault is written, and one that throws reaches the program as an uncaught error on a
   * microtask, so the fault is written whatever it does.
   */
  invalidateAiConfig?(organizationId: string): void;
  /**
   * invalidateMemberships marks the viewer's memberships stale after the gateway refused or
   * ended a run for want of access, so the surface's notice follows the role the viewer holds
   * now: a start, or the stream of the run it opened, answered 402, 403 or 404, and a follow-up
   * the gateway answered 404 because its run is closed, which is what becomes of a run whose
   * member lost access to its organization.
   *
   * Optional, for the reason {@link ConversationFaultsConfig.invalidateAiConfig} is: a host with
   * no cache of its own re-reads the memberships on its next natural fetch, and the fault still
   * surfaces its message either way. Called as that one is, once the fault is written.
   */
  invalidateMemberships?(): void;
  /**
   * onSignInRefused tells the host the API refused the credential the conversation runs on: a
   * run's start, the stream of a run it opened or reconnected to, or a follow-up was answered 401.
   * Under the browser's own session that is a sign-in the API no longer accepts, so the host asks
   * whether the person is still signed in and, when nobody is, sends them to sign in.
   *
   * Called once per refusal, as the invalidations are, once the fault is written. A 401 says
   * nothing of the viewer's access, so the memberships are not read again for it. Optional, for
   * the reason {@link ConversationFaultsConfig.invalidateAiConfig} is: the fault still surfaces
   * its message either way.
   */
  onSignInRefused?: (() => void) | undefined;
  /**
   * onSettled runs after a fault is written, for a host that mirrors run ids into the URL, as
   * the co-pilot does.
   */
  onSettled?(): void;
  writer: ConversationWriter;
}

/**
 * ConversationFaults is the ways a conversation fails outside its own event
 * stream. recover recovers a conversation whose follow-up message failed to reach its
 * run, a fault that raises no `error` event and would otherwise leave the conversation
 * wedged on `running` with its composer disabled. missingOrganization handles a
 * submit that cannot be scoped to an organization. handleStartError maps a
 * rejection of the run's start or of its read onto the surface's copy. resumeFailed
 * settles a conversation whose reconnect to its run failed for good. Each re-enables
 * input, since a surface the user cannot type into is the one failure mode none of them
 * may leave behind.
 */
export interface ConversationFaults {
  /**
   * handleStartError maps a rejection of the run's start or of its read onto the surface's copy.
   *
   * @param organizationId The organization the run was started in.
   * @param error What the start rejected with.
   * @param runId The run the start opened, when it was the run's stream that failed, as
   *   `ConversationHostConfig.onStartError` reports it. A 404 then says the gateway no longer
   *   holds the run (it expired, or its member lost the write role it was started under), and
   *   reads the generic copy rather than the no-access one a refused start reads.
   */
  handleStartError(organizationId: string, error: unknown, runId?: string | undefined): void;
  missingOrganization(): void;
  /**
   * recover surfaces the copy of a follow-up's failure and re-enables input: the too-large or the
   * rate-limited line for a 413 or a 429, and the generic one otherwise.
   *
   * @param runGone Whether the failure says the run is gone, as
   *   `ConversationHostConfig.onSendFault` reports it. The run id is dropped only then, so a
   *   reload resumes a run the conversation kept and never one it has left.
   * @param error What the follow-up failed with. The memberships are read again only when the
   *   gateway answered it 404, which is what a run closed for want of access answers, and never
   *   for the engine's own refusal of a run it already let go.
   */
  recover(runGone: boolean, error?: unknown): void;
  /**
   * resumeFailed settles a conversation whose reconnect to the run it held failed for good, as
   * `ConversationHost.resume` reports it: the run id is dropped, so a reload reconnects to no run
   * that is gone, and input is re-enabled. It writes no line: the transcript the reconnect would
   * have continued stands as it was, and the next message opens a run.
   *
   * @param error What the reconnect failed with. A 401 tells the host the API refused its
   *   credential, as a start's does (see {@link ConversationFaultsConfig.onSignInRefused}).
   */
  resumeFailed(error: unknown): void;
}

/**
 * StartRefusal is a failed run start the gateway classified: the HTTP `status` it answered
 * with, and the machine-readable `code` of its envelope when it carried one.
 */
interface StartRefusal {
  code?: string | undefined;
  status: number;
}

/**
 * startRefusal reads the status and the machine-readable code off a failed run start, or null
 * when the failure is not one the gateway classified.
 *
 * Both members are read structurally and never with `instanceof`, for the reason
 * {@link statusOf} gives. Here the cost of a class check is a viewer shown a generic failure
 * where the gateway said they have no access, and an organization with no AI credential whose
 * stale read is never refreshed. The studio's tool bus reads the same two members the same way,
 * in its `codeForThrown`.
 *
 * The failure arrives as the client's own `MountayaConflictError` / `MountayaForbiddenError`
 * rather than as a class this package declares: the transport is published, so a second
 * hierarchy over the same status and the same envelope code would be two taxonomies for one
 * refusal.
 */
const startRefusal = (error: unknown): StartRefusal | null => {
  const status = statusOf(error);
  if (status === undefined || typeof error !== "object" || error === null) {
    return null;
  }

  const code = "code" in error && typeof error.code === "string" ? error.code : undefined;

  return { code, status };
};

/** TOO_LARGE_STATUS is the status of a request the gateway refused for its size. */
const TOO_LARGE_STATUS = 413;

/** RATE_LIMITED_STATUS is the status of a request the gateway refused for its rate. */
const RATE_LIMITED_STATUS = 429;

/**
 * refusedAsSent reads the copy of a refusal of the request as it was sent, its size or its rate,
 * or undefined for any other failure: neither is a fault a viewer reads as "try again" alone.
 */
const refusedAsSent = (
  status: number | undefined,
  copy: ConversationFaultCopy,
): string | undefined => {
  if (status === TOO_LARGE_STATUS) {
    return copy.tooLarge;
  }

  if (status === RATE_LIMITED_STATUS) {
    return copy.rateLimited;
  }

  return undefined;
};

/**
 * ACCESS_STATUSES are the answers that say the viewer's standing in the run's organization moved
 * under the conversation: a 402 for an agreement that does not include the product, a 403 for a
 * role that does not write there, and a 404 for an organization or a run the viewer does not
 * reach.
 */
const ACCESS_STATUSES: readonly number[] = [402, 403, 404];

/**
 * SIGN_IN_REFUSED_STATUS is the answer that says the API did not accept the credential the
 * request carried, which under the browser's own session is a sign-in it no longer accepts.
 */
const SIGN_IN_REFUSED_STATUS = 401;

/**
 * createConversationFaults binds the shared fault handling to one conversation's
 * writer. The co-pilot and the video director resolve identical failures (the
 * same 403, the same 409 `AI_PROVIDER_NOT_CONFIGURED` credential refresh), and
 * held apart they drift: a status the gateway starts returning, or a copy change,
 * has to land twice or the two surfaces disagree about the same failure.
 *
 * Dropping the run id keeps a reload from resuming a run the conversation has left: a
 * start that failed, or a run a follow-up found gone.
 */
export const createConversationFaults = (config: ConversationFaultsConfig): ConversationFaults => {
  const { copy, invalidateAiConfig, invalidateMemberships, onSettled, onSignInRefused, writer } =
    config;

  // The host's invalidations run once the fault is written, each held apart: one that throws is
  // the host's own defect, and it reaches the program on a microtask rather than leaving the
  // conversation without its error line or its settle.
  const tellHost = (tell: () => void): void => {
    try {
      tell();
    } catch (fault) {
      surfaceFault(fault);
    }
  };

  // A 401 is the API refusing the credential the conversation runs on, wherever it was answered.
  // It says nothing of the viewer's access, so it reaches the host on its own seam alone.
  const tellSignInRefused = (status: number | undefined): void => {
    if (status === SIGN_IN_REFUSED_STATUS) {
      tellHost(() => onSignInRefused?.());
    }
  };

  return {
    handleStartError: (organizationId, error, runId) => {
      writer.setRunId(null);
      writer.setSessionState("awaiting_input");

      const refusal = startRefusal(error);
      // The organization lost its credential between opening the surface and starting the run,
      // so the cached AI-config read is stale by exactly the fact that produced this failure.
      const credentialGone =
        refusal?.status === 409 && refusal.code === "AI_PROVIDER_NOT_CONFIGURED";
      // A 404 is the start's own only when the start opened no run. On the stream of a run that
      // opened it is the run the gateway no longer holds, expired or closed, which says nothing
      // the no-access copy could, so it reads the generic line and the next message opens a run.
      const startNotReached = refusal?.status === 404 && runId === undefined;

      if (refusal?.status === 402) {
        // The organization does not hold the product, whichever 402 code the gateway states.
        writer.appendError(copy.notEntitled);
      } else if (refusal?.status === 403 || startNotReached) {
        // The acting user may not run the co-pilot in the run's organization. A 403 is a viewer,
        // or a non-member under a key, whose organization the key names; a 404 is a non-member
        // under the signed-in application's own session, which the gateway answers as an
        // organization it does not know, so no reader learns which organizations exist. Neither
        // is repeated: the same start meets the same answer until the memberships change.
        writer.appendError(copy.noAccess);
      } else if (credentialGone) {
        writer.appendError(copy.notConfigured);
      } else {
        // A start too large for the gateway is refused again whatever the retry, its key stored
        // with the refusal; one refused for its rate goes through a moment later. Anything else
        // reads the generic line.
        writer.appendError(refusedAsSent(refusal?.status, copy) ?? copy.generic);
      }

      onSettled?.();

      if (credentialGone) {
        tellHost(() => invalidateAiConfig?.(organizationId));
      }

      if (refusal !== null && ACCESS_STATUSES.includes(refusal.status)) {
        // The memberships the surface gated the conversation on are stale by exactly the fact
        // that produced this refusal, so they are read again and the notice follows them.
        tellHost(() => invalidateMemberships?.());
      }

      tellSignInRefused(refusal?.status);
    },

    // No onSettled here: no run opened, so there is no run id for a surface to
    // mirror anywhere, only the hint and the re-enabled input.
    missingOrganization: () => {
      writer.appendError(copy.missingOrganization);
      writer.setSessionState("awaiting_input");
    },

    recover: (runGone, error) => {
      if (runGone) {
        writer.setRunId(null);
      }

      // A follow-up refused for its size or its rate says so; any other failure reads the generic
      // line.
      writer.appendError(refusedAsSent(statusOf(error), copy) ?? copy.generic);
      writer.setSessionState("awaiting_input");
      onSettled?.();

      // A follow-up the gateway answered 404 found its run closed, which is what becomes of a
      // run whose member lost access to its organization, so the memberships are read again.
      // The engine's own refusal of a run it already let go says nothing of access.
      if (runGone && statusOf(error) === 404) {
        tellHost(() => invalidateMemberships?.());
      }

      tellSignInRefused(statusOf(error));
    },

    resumeFailed: (error) => {
      writer.setRunId(null);
      writer.setSessionState("awaiting_input");
      onSettled?.();
      tellSignInRefused(statusOf(error));
    },
  };
};
