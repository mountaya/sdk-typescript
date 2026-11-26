/**
 * The studio's clock seam: the elements' `Clock`, where a product-meaningful moment or delay comes
 * from, with the implementations that read no host. `systemClock`, which reads the platform's, is
 * chosen by the assembly (`seams.ts`) alone, and published by the entry beside these.
 *
 * One seam for the family rather than one per package. The elements read the time through the
 * same shape a studio does, so a host that pins or replays time hands one clock to both, and
 * `@mountaya/studio/seams` re-exports the elements' own declarations rather than stating a second
 * shape under the same name.
 *
 * **It is for PRODUCT time, not for rendering time.** A banner that stays up for four seconds, a
 * rename that commits after a pause, a hint that re-reads the clock each minute: each of those is
 * a duration somebody chose, and a host embedding the studio in a driving app or a kiosk may
 * choose differently. A `requestAnimationFrame` is not (it is the frame rate, which belongs to the
 * display), so animation stays on the platform and is named on an allowlist in the boundary test
 * rather than routed through here.
 */

export { type Clock, manualClock, repeatEvery } from "@mountaya/elements/seams";

/**
 * MAX_TIMER_MS is the longest delay a timer honours, in milliseconds: the largest signed 32-bit
 * integer. A runtime handed a longer delay fires the timer at once.
 *
 * Declared beside the clock seam and nowhere else in this package. An engine that takes a delay
 * from its caller refuses one past it by importing this constant, and never states the number.
 */
export const MAX_TIMER_MS = 2 ** 31 - 1;
