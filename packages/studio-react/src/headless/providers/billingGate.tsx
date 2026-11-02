import { createContext, type ReactNode, use } from "react";

import type { ToolResult } from "@mountaya/studio";

/**
 * StudioBillingSubject names WHAT a refused dispatch was trying to make.
 *
 * A closed studio vocabulary rather than a sentence, and the direction is why. The prompts travel
 * the other way, host to studio, so they arrive as nodes in the host's own billing words. This
 * travels studio to host, and the studio has no billing bundle to resolve anything in: a sentence
 * here would be a string only the host reads, resolved through a bundle a licensee does not have.
 *
 * Its one member is what every surface that hands a refusal on is making: an itinerary.
 */
export type StudioBillingSubject = "itinerary";

/**
 * StudioBillingGate is what one surface needs to know about paying for what it is about to do.
 *
 * Its members answer different moments. The prompts are BEFORE: nodes the host words and the
 * studio places beside the act they concern, while the studio's own reading of the viewer says
 * they apply. `handleRefusal` is AFTER: a dispatch that came back refused for a reason the host
 * can fix, replayed verbatim once it is fixed.
 *
 * Whether an act is held before it is attempted is the studio's own reading of what the viewer
 * seam answers for the resource's scope. The gate words what is said where an act is held, and
 * holds nothing back itself.
 */
export interface StudioBillingGate {
  /**
   * What the host wants to say where a create would exceed the itinerary ceiling of its scope, or
   * undefined. On Mountaya's platform that ceiling is the personal space's, which no agreement
   * changes.
   *
   * The studio decides WHERE and WHEN: a surface places it beside the create it belongs to, and
   * only while `useItineraryUsage` reports the ceiling reached, which is a viewer-seam fact the
   * studio already gates several other affordances on. What it says, and any action beside it,
   * is entirely the host's: the studio places the node and links nowhere.
   *
   * Undefined is the answer for every consumer whose scopes carry no ceiling, and their readers
   * meet nothing.
   */
  readonly limitPrompt?: ReactNode;
  /**
   * What the host wants to say where a resource has NO ORGANIZATION to bill at all, or
   * undefined.
   *
   * Separate from {@link limitPrompt} because it answers another question, and a permanent one.
   * That one is about a reader at a scope's itinerary ceiling; this is about a personal resource,
   * which produces no billed output under any agreement. The studio decides WHERE and WHEN: a
   * surface places it where it withheld the act, and only for a resource `usePublishableScope`
   * refuses. What it says, and any action beside it, is entirely the host's: the studio places
   * the node and links nowhere.
   *
   * It is deliberately NOT a {@link StudioBillingSubject} on `handleRefusal`: that is the AFTER
   * path for a refusal the reader can recover from, and this is BEFORE and permanent.
   *
   * Undefined is the answer for every consumer with no organizations, and their readers meet
   * nothing.
   */
  readonly publicationPrompt?: ReactNode;
  /**
   * handleRefusal takes a finished dispatch the host may be able to recover.
   *
   * It answers whether it took it: true means the host has opened its own resolution and will
   * replay `retry`, so the surface shows no inline error; false means the surface reports the
   * failure the way it reports every other one. Returning true and doing nothing would leave a
   * form that swallowed a refusal, which is why the contract is an answer rather than a void.
   *
   * `subject` names what was being made, so the host can say so in its own words.
   */
  handleRefusal(result: ToolResult, retry: () => void, subject: StudioBillingSubject): boolean;
}

/**
 * StudioBillingGateSeam answers the gate for ONE organization.
 *
 * A function rather than a value, because the organization is chosen at render time: a create
 * form's target organization is whatever its picker currently holds, and a gate resolved once
 * at the host would answer for a different one.
 *
 * The host's implementation may call hooks (an agreement read, a store of its own), so the seam is
 * called unconditionally in a component body, exactly like a hook. Its identity is the host's to
 * keep: {@link StudioBillingGateProvider} hands on the function it is given, and every surface that
 * reads the gate renders again for a new one. That is how a seam written over the host's own state
 * answers anew, and what a seam written inline costs at each render of the host.
 */
export type StudioBillingGateSeam = (organizationId: string | null) => StudioBillingGate;

/**
 * The gate a studio mounted without a host billing binding reads.
 *
 * No prompt is placed and no refusal is taken, which is the correct defined absence: a consumer
 * with nothing to say about an agreement should meet no prompt at all, and a refusal they cannot
 * resolve must reach their own error surface rather than vanish into a resolution that does not
 * exist.
 */
const inertGate: StudioBillingGate = { handleRefusal: () => false };

const StudioBillingGateContext = createContext<StudioBillingGateSeam>(() => inertGate);

/** The props of {@link StudioBillingGateProvider}. */
export interface StudioBillingGateProviderProps {
  /** The surfaces that read the gate. */
  readonly children: ReactNode;
  /** The host's answer per organization, handed on as it is given. */
  readonly seam: StudioBillingGateSeam;
}

/**
 * StudioBillingGateProvider supplies the host's billing binding to every surface beneath it.
 *
 * `seam` is handed on as it is given, and held by nothing here: a surface reads the gate again
 * whenever the function is a new one. A seam declared once, at module scope or under
 * `useCallback`, renders no surface of its own accord.
 */
export const StudioBillingGateProvider = ({ children, seam }: StudioBillingGateProviderProps) => (
  <StudioBillingGateContext value={seam}>{children}</StudioBillingGateContext>
);

/**
 * useStudioBillingGate resolves the gate for the organization a surface is acting on.
 *
 * @param organizationId - The organization the surface acts on, or null for a personal resource.
 * @returns The host's gate for it, or a gate that places no prompt and takes no refusal where no
 * host binding is mounted.
 */
export const useStudioBillingGate = (organizationId: string | null): StudioBillingGate =>
  use(StudioBillingGateContext)(organizationId);
