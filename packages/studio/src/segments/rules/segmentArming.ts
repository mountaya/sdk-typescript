import type { Position } from "geojson";

import type { Mountaya } from "@mountaya/client";
import type { SegmentEditOptions } from "@mountaya/elements/map-client";
import { DEFAULT_SEGMENT_COLOR } from "@mountaya/elements/style";

import type { ConfirmationRequest } from "../../bus/rules/types.js";
import {
  buildAnalyzeFn,
  buildRouteFn,
  type RouteAdvisory,
  type RouteHazardMemo,
} from "../../itinerary/rules/routing.js";
import { HAZARD_CODE_SEPARATOR, routeHazardBody } from "../../strings/rules/routeHazardCopy.js";
import type { SegmentEditSession } from "../stores/segmentEdit.js";

/**
 * SegmentArmingSeams are what arming a segment edit takes beyond its session: the client its
 * routes and profiles resolve through, and the answers only a host can give. The editor calls
 * each one when it needs it, so a closure reading the host's current state stays current.
 */
export interface SegmentArmingSeams {
  /**
   * The client a directions edit routes through and a freehand edit analyses its line through.
   * Undefined arms the editor with neither resolver.
   */
  readonly client: Mountaya | undefined;
  /**
   * Asks the person to approve a routed line's hazards this session has not accepted, resolving
   * true to adopt the line and false to undo the placement behind it. Omitted, the line is
   * adopted. See {@link routeHazardConfirmation}.
   */
  readonly confirmHazards?: ((hazards: RouteAdvisory[]) => Promise<boolean>) | undefined;
  /**
   * The session's record of accepted hazards, so one way is asked about once per edit. Omitted,
   * the routing function keeps its own for as long as it lives.
   */
  readonly hazardMemo?: RouteHazardMemo | undefined;
  /** Told when a click is declined because the draft holds the router's maximum vias. */
  readonly onViaCapRefused?: (() => void) | undefined;
}

/**
 * buildSegmentEditOptions builds what the map's segment editor is armed with for one open segment
 * edit session: its segment, mode, colour, activity, pinned boundaries and seed handles, and the
 * resolvers the editor calls back through.
 *
 * A directions edit routes through {@link buildRouteFn}, which adopts the opening shape's own
 * hazards without asking; a freehand edit resolves its line's profile through
 * {@link buildAnalyzeFn}. An absent activity or pin arms as `undefined`, the editor's defaults, and
 * an absent colour as `DEFAULT_SEGMENT_COLOR`, the colour the map draws such a segment in. Every
 * coordinate is a copy. Arming the same segment and mode again with an unchanged seed is the map
 * client's no-op, so a caller re-arms on any change.
 *
 * @example
 * ```ts
 * const session = ctx.ui.getState().segmentEditSession;
 * if (session !== null) {
 *   ctx.map?.beginSegmentEdit(buildSegmentEditOptions(session, { client: ctx.api?.client }));
 * }
 * ```
 */
export const buildSegmentEditOptions = (
  session: SegmentEditSession,
  seams: SegmentArmingSeams,
): SegmentEditOptions => {
  const { client, confirmHazards, hazardMemo, onViaCapRefused } = seams;
  const seedVias = session.seedVias.map((via): Position => [via[0], via[1]]);

  return {
    activitySlug: session.activitySlug ?? undefined,
    analyzeFn: session.mode === "linestring" && client ? buildAnalyzeFn(client) : undefined,
    color: session.draftColor ?? DEFAULT_SEGMENT_COLOR,
    featureId: session.segmentId,
    mode: session.mode,
    onViaCapRefused,
    pinnedEnd: session.pinnedEnd ? [session.pinnedEnd[0], session.pinnedEnd[1]] : undefined,
    pinnedStart: session.pinnedStart ? [session.pinnedStart[0], session.pinnedStart[1]] : undefined,
    routeFn:
      session.mode === "directions" && client
        ? buildRouteFn(client, { confirmHazards, hazardMemo, seedVias })
        : undefined,
    seedVias,
  };
};

/**
 * RouteHazardPromptTexts are the words the route-hazard prompt is written in, resolved once per
 * language: how it tells each hazard, its title for several, and the line its body closes on.
 */
export interface RouteHazardPromptTexts {
  /** The line the prompt's body closes on, after the sentence of each hazard it names. */
  readonly closing: string;
  /**
   * Each hazard a route can cross: the prompt's title when it is the only kind the route
   * crosses, and the sentence its body tells it in, saying who the way is for.
   */
  readonly hazards: Readonly<
    Record<RouteAdvisory, { readonly sentence: string; readonly title: string }>
  >;
  /** The prompt's title when the route crosses more than one kind of hazard. */
  readonly severalTitle: string;
}

/**
 * routeHazardConfirmation is the question a confirm gate is asked when a routed segment crosses a
 * hazard the session has not accepted: whether to adopt the line anyway.
 *
 * The prompt is titled by the one kind of hazard the route crosses (a private way, a tollway), or
 * by the title for several kinds, and its body tells each hazard in its own sentence, in the order
 * given, then closes on what the reader can do. The request carries the hazards as their codes,
 * joined with a comma, under the `hazards` value the studio's `editing.routeHazard*` labels read,
 * so a confirm gate builds the title and the body in its own reader's language; `description`
 * holds the body in the words given here, for a gate that resolves no label. The tone is
 * `cautionary`: nothing is lost, but the line may cross a way the person is not allowed on. It is
 * a question rather than a tool's confirmation policy because whether to ask depends on the route
 * that came back.
 *
 * @example
 * ```ts
 * declare const strings: StudioStrings;
 *
 * const approved = await ctx.confirm?.(
 *   routeHazardConfirmation(["private"], {
 *     closing: strings.editing.routeHazardClosing,
 *     hazards: strings.editing.routeHazards,
 *     severalTitle: strings.editing.routeHazardsTitle,
 *   }),
 * );
 * ```
 */
export const routeHazardConfirmation = (
  hazards: readonly RouteAdvisory[],
  texts: RouteHazardPromptTexts,
): ConfirmationRequest => ({
  confirmLabel: "editing.routeHazardConfirm",
  description: routeHazardBody(hazards, texts),
  descriptionLabel: "editing.routeHazardDescription",
  input: { hazards },
  name: "studio.segment.route.hazard",
  titleLabel: "editing.routeHazardTitle",
  tone: "cautionary",
  values: { hazards: hazards.join(HAZARD_CODE_SEPARATOR) },
});
