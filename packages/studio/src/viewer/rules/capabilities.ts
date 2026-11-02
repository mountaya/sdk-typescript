import * as z from "zod";

/**
 * studioCapabilitySchema is every capability the MAP STUDIO grants, closed.
 *
 * `toolCapabilitySchema` in `bus/rules/types.ts` is a different thing and both are right. That
 * one is the two words a tool BUS can mean on its own behalf, and `ToolCapability` leaves the
 * union open, because two words are not an authorization model and the rest belongs to whoever
 * grants it. This one is the studio's own model, and the studio is a product rather than a
 * mechanism, so its vocabulary is finite and stating it is the point:
 *
 * - `authenticated`: there is a session behind this surface.
 * - `editor`: this surface may change the resource.
 * - `embedding`: the iframe surface, where a visitor drives the map and changes nothing.
 * - `share`: a share-link visitor, who reads one resource and changes nothing.
 *
 * The last two are spelled as the usage surfaces they stand for, and are published rather than
 * the platform's alone, which is what makes the embedded and share surfaces something a consumer
 * can mount rather than something Mountaya alone can assemble. A display verb gated on
 * `embedding` is available to anyone who grants `embedding`; a word that existed only in
 * Mountaya's own tree would be a tool that cannot travel.
 *
 * `share` gates NO tool, and that is a deliberate state rather than an oversight. The read-only
 * view verbs it would obviously hold (segment/waypoint select, itinerary emphasis, map hover)
 * are driven by the published viewer's OWN surfaces (the docked elevation profile's segment
 * chooser, the map-click selection), and the public embed grants `embedding` alone. Gating them
 * on `share` would make that chooser inert on the embed, silently: the pick would be refused on
 * the capability gate while `studio.map.fitBoundsToSegment` (`embedding`) flies the camera anyway.
 *
 * The word is kept because the two audiences are not the same audience (a share-link visitor
 * reads ONE resource they were handed a token for, an iframe visitor reads what a publisher
 * embedded), and the first verb that distinguishes them has somewhere to go. The rule for
 * placing a new one: gate on `embedding` when a surface the VIEWER publishes drives it, and on
 * `share` only when the share route's own chrome does and the embed's must not.
 *
 * Bound into the studio's tool type, so the open union closes again at the studio's boundary:
 * `capability: "editr"` is a compile error even though `ToolCapability` would accept it.
 */
export const studioCapabilitySchema = z.enum(["authenticated", "editor", "embedding", "share"]);

/** One capability the map studio grants, derived from {@link studioCapabilitySchema}. */
export type StudioCapability = z.infer<typeof studioCapabilitySchema>;
