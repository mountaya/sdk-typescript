import type { UiGlyph } from "@mountaya/elements/icons";

/**
 * REACHABILITY_GLYPH is the studio's one mark for a reachability area: how far a given
 * activity can get from a point inside a given budget. A dashed boundary drawn around a clock
 * says exactly that: a soft edge, because the frontier is computed rather than drawn, and a
 * clock, because the budget is almost always a time.
 *
 * It is named once and shared because the idea appears in two places a user moves between in a
 * single gesture: the map's right-click menu, which offers the flow, and the zone panel's method
 * control, which the flow lands on. Both show this mark, and neither shows the route mark the
 * itinerary segments own, so the entry point to the zone editor never wears the other editor's
 * icon.
 *
 * It names a ROLE rather than a component: the role is what a glyph set is keyed by, and every
 * call site reads it from here.
 */
export const REACHABILITY_GLYPH: UiGlyph = "reachability";
