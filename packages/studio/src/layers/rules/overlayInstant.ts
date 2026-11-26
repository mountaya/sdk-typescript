/**
 * The moment a studio's time-dependent surfaces show (the tiles a server stamps with an instant,
 * the light a hillshade is drawn under, the "as of" line a surface states beside them) is the
 * elements' `overlayInstant`: a pinned instant as it is, and with none pinned the start of the
 * minute the clock seam reads, which is the instant the zone layers are read against
 * (`zoneTimeReferenceSeconds`), so every surface shows one moment under a host's own clock.
 *
 * Re-exported rather than stated again, so a studio and an application of the elements show the
 * same moment for the same pin.
 */

export { overlayInstant } from "@mountaya/elements/layers";
