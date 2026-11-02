/**
 * ITINERARY_FIT_MAX_ZOOM caps how far framing a single itinerary may zoom in.
 *
 * A short route fit to its bare bounds would reach street level, hiding the surrounding
 * terrain that gives an outdoor route its context. One ceiling, shared by every caller that
 * frames an itinerary, so none of them restates it.
 */
export const ITINERARY_FIT_MAX_ZOOM = 13;
