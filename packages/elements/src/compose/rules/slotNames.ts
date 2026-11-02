/**
 * ENRICHMENT_SLOT_PREFIX is the prefix the map's slot for an enrichment takes before the
 * enrichment's slug. The overlay renderer tracks its own work under the same name, and the map's
 * testing double mounts under it, so each describes one drawing by one name.
 */
export const ENRICHMENT_SLOT_PREFIX = "enrichment:";

/**
 * SPECIFICATION_SLOT_PREFIX is the namespace a caller's own slot names live in.
 *
 * A prefix rather than a check against the map's own slot names, because the two fail
 * differently. A validation has to be widened every time the package takes a slot of its own,
 * and the cost of forgetting is silent: a caller who happened to pick `itinerary` would find
 * their specification replacing the drawn itinerary rather than drawing beside it, with nothing
 * on the map to blame. Prefixing makes that unrepresentable (`specification:itinerary` is not
 * `itinerary`, and no caller name can ever begin `analysis:` or `enrichment:` either), so every
 * name is available, including the ones the map reserves for itself.
 */
export const SPECIFICATION_SLOT_PREFIX = "specification:";
