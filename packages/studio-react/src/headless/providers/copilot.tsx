import { createContext, type ReactNode, use } from "react";

/**
 * CopilotAvailability is what a surface needs to know before offering the co-pilot.
 *
 * Several flags rather than one, because "unavailable" says different things: the viewer may
 * not write here, nobody has configured a provider, they could configure one themselves, or the
 * answer has not arrived yet. A single boolean would collapse the setup card, the no-access card
 * and the cold reload into one blank.
 */
export interface CopilotAvailability {
  /** Whether the viewer may configure a provider themselves: an owner or an admin. */
  readonly canConfigure: boolean;
  /** A provider is configured for this organization. */
  readonly configured: boolean;
  /** Neither answer has arrived; every flag above defaults false while this is true. */
  readonly loading: boolean;
  /** A provider is definitively NOT configured, which is not the same as not yet knowing. */
  readonly notConfigured: boolean;
  /** The viewer may write to this organization. */
  readonly writable: boolean;
}

/**
 * StudioCopilotSeam answers availability, and the model line to show, for ONE organization.
 *
 * The whole rule is the host's, and every part of it is something a licensee spells differently:
 * which roles may configure a provider, whether a credential is on file, and what the resulting
 * model is called. None of it is in the public contract, so the studio receives the answer
 * rather than the fields it was derived from.
 *
 * A function per organization, like the billing gate, because the resource an operator is
 * looking at decides which organization pays for the run. Its identity must be stable: it is
 * called unconditionally in a surface's body and the host's implementation calls hooks.
 */
export type StudioCopilotSeam = (organizationId: string | undefined) => {
  /** Whether the co-pilot may run for the organization, and why not. */
  readonly availability: CopilotAvailability;
  /** The provider and model a configured co-pilot runs on, for the panel's footer. */
  readonly modelLine: string | null;
  /**
   * What the panel shows INSTEAD of the conversation when the host withholds the co-pilot from
   * this organization, or null when nothing is withheld: for example "The co-pilot is not part
   * of this organization's agreement."
   *
   * A ReactNode rather than a flag, because the words and any action beside them are the
   * host's: the studio places the node and links nowhere, and the host attaches what its own
   * product offers. And a node rather than a boolean beside it, because the two questions
   * collapse: a host that withholds nothing has nothing to show, and null says both at once.
   */
  readonly withheldNotice: ReactNode | null;
  /**
   * The control that sends a reader who may configure a provider to wherever that is done, or
   * null when this reader may not, or when the host has nowhere to send them.
   *
   * A ReactNode for the same reason the withheld notice is one, and one step further: not only the
   * destination but the ROUTER that reaches it is the host's (an in-app link, a new tab, a modal
   * over the studio are all reasonable and none is a studio's call). The setup card places
   * whatever arrives and falls back to "ask an admin" when nothing does, which is also the
   * right sentence for a reader whose role cannot configure anything.
   */
  readonly setupAction: ReactNode | null;
};

/**
 * What a studio mounted without a host binding reads.
 *
 * Unavailable and settled, never loading. A consumer with no AI provider of their own gets a
 * studio with no co-pilot rather than one that spins, and `notConfigured` stays false, because
 * "nobody configured a provider" invites a setup card that a host with no setup surface cannot
 * honour.
 */
const inertCopilot = {
  availability: {
    canConfigure: false,
    configured: false,
    loading: false,
    notConfigured: false,
    writable: false,
  },
  modelLine: null,
  setupAction: null,
  withheldNotice: null,
} as const;

const StudioCopilotContext = createContext<StudioCopilotSeam>(() => inertCopilot);

/** The props of {@link StudioCopilotProvider}. */
export interface StudioCopilotProviderProps {
  /** The surfaces that read the co-pilot's availability. */
  readonly children: ReactNode;
  /** The host's answer per organization. Its identity must be stable across renders. */
  readonly seam: StudioCopilotSeam;
}

/** StudioCopilotProvider supplies the host's co-pilot binding to every surface beneath it. */
export const StudioCopilotProvider = ({ children, seam }: StudioCopilotProviderProps) => (
  <StudioCopilotContext value={seam}>{children}</StudioCopilotContext>
);

/**
 * useCopilotAnswer asks the host's co-pilot seam once for an organization. The seam is the host's
 * function, which calls hooks and builds elements, so a surface that reads several members reads
 * them off this one answer rather than asking once per member.
 *
 * @param organizationId - The resource's organization, or undefined for a personal resource.
 * @returns The host's answer for it, or the unavailable and settled one where no host binding is
 * mounted.
 */
export const useCopilotAnswer = (
  organizationId: string | undefined,
): ReturnType<StudioCopilotSeam> => use(StudioCopilotContext)(organizationId);

/**
 * useCopilotAvailability reports whether the co-pilot may run for a resource's organization.
 *
 * Like the zone edit gate and the share-link gate, an organization's resource is answered by a
 * write role there, whoever created it. Unlike them, it has NO personal arm: the other two let
 * the creator of a personal resource edit it, and this one is unavailable on personal content
 * for everyone, its creator included. That is on purpose: the co-pilot spends an organization's
 * own provider credential, and a personal resource has no organization to bill or to hold one.
 * The asymmetry is the point: do not "fix" it by adding the personal arm the other two use.
 *
 * @param organizationId - The resource's organization, or undefined for a personal resource.
 * @returns The host's {@link CopilotAvailability} for it, or one unavailable and settled where
 * no host binding is mounted.
 */
export const useCopilotAvailability = (organizationId: string | undefined): CopilotAvailability =>
  useCopilotAnswer(organizationId).availability;

/** useCopilotModelLine names the provider and model a configured co-pilot runs on. */
export const useCopilotModelLine = (organizationId: string | undefined): string | null =>
  useCopilotAnswer(organizationId).modelLine;

/**
 * useCopilotWithheldNotice reads what the host shows in place of the conversation where it
 * withholds the co-pilot from this organization, or null where it withholds nothing.
 *
 * The panel branches on the NODE rather than on an entitlement, because what an organization's
 * agreement covers is the host's to know and to word: an entitlement read as "show a notice"
 * would put the studio's words where the host's belong.
 */
export const useCopilotWithheldNotice = (organizationId: string | undefined): ReactNode =>
  useCopilotAnswer(organizationId).withheldNotice;

/**
 * useCopilotSetupAction reads the control that opens the host's provider configuration.
 *
 * Null covers every way of having nothing to offer (this reader may not configure, the host
 * has no configuration surface, or there is no organization in scope), and the setup card
 * treats them identically, because the sentence a reader needs is the same in each: someone
 * else has to set this up.
 */
export const useCopilotSetupAction = (organizationId: string | undefined): ReactNode =>
  useCopilotAnswer(organizationId).setupAction;
