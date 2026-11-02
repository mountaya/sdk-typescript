/**
 * MAP_ALERT_MESSAGE_MAX is the longest message the map's alert strip carries, in characters.
 *
 * One strip line a reader takes in at a glance. It bounds the alert in the store
 * (`mapAlertSchema`) and the `studio.alert.show` tool's input, and `failureAlertFor` clamps the
 * line it composes from a refused dispatch to it, for the reason its docblock gives. No entry
 * publishes this constant, so the published docblocks of `mapAlertSchema` and `failureAlertFor`
 * state the number itself, and `mapAlert.test.ts` pins the constant to that number.
 *
 * A module of its own, holding nothing else, so the copy bundles that clamp to it take no schema
 * and no store with the number.
 */
export const MAP_ALERT_MESSAGE_MAX = 280;
