/**
 * The grammar a plugin id and a contribution id are held to.
 *
 * A plugin's tools land on the SAME bus the studio's own verbs are registered on, and its
 * contributions land in the SAME menus. Both are namespaces a third party is writing into, so
 * the only thing standing between "acme adds an export verb" and "acme shadows
 * `studio.itinerary.export`" is a rule about names.
 *
 * It is a rule rather than a list, deliberately. A list of reserved tool names is right the day
 * it is written and wrong the day the next tool ships, and nobody would notice: the new studio
 * verb would collide with a plugin that had been installed for a year. Three rules do the whole
 * job instead (a plugin id is vendor-namespaced, the first segment may not be ours, and a
 * plugin's tools are prefixed with its own id), and none of them goes stale.
 *
 * **It is a collision discipline, not a sandbox.** A plugin runs in the host's own realm with the
 * host's own tool context: it can dispatch every verb and write every store, whatever these
 * patterns say about names. What they buy is that two vendors and the package itself can never
 * mean the same name by accident. What decides whether a plugin may do any of it is the host's
 * decision to install it.
 *
 * What stops a plugin REMOVING one of the studio's verbs is a different mechanism, one directory
 * over, and it is worth knowing which does which: `ctx.bus` carries `ToolBus.dispatcher` (two
 * methods and nothing else on the object), so a plugin's `run` cannot reach `unregister` in
 * TypeScript or out of it. {@link RESERVED_PLUGIN_NAMESPACES} is read a second time behind that,
 * as the bus's own `reserved`, which covers whoever holds a concrete bus. Names are what these
 * patterns are for; reachability is what that pair is for.
 */

/**
 * studioPluginIdPattern is the shape of a plugin id: two or more dot-joined lowercase slugs.
 *
 * The first segment is the VENDOR (`acme.avalanche`, `alpine-club.huts`), which is what makes a
 * collision between two organizations' plugins something neither has to think about. A single
 * segment is refused precisely because it is the shape a collision arrives in: `avalanche` is a
 * name two vendors both reach for, and `acme.avalanche` is not.
 *
 * Lowercase and hyphen-separated inside a segment, so an id reads the same in a URL, a log line
 * and a settings file. A digit is allowed after the first character, which is what lets a vendor
 * version a plugin in its own id (`acme.avalanche2`) without a second vocabulary for it.
 */
export const studioPluginIdPattern = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;

/**
 * studioContributionIdPattern is the same grammar with one segment allowed.
 *
 * A contribution id is LOCAL to its plugin (the registry qualifies it with the plugin's id
 * before anything else sees it), so `send-to-strava` is unambiguous where a bare plugin id would
 * not be. Dots are still allowed, so a plugin contributing to several surfaces can group its own
 * ids (`export.strava`, `export.garmin`) rather than flattening them.
 */
export const studioContributionIdPattern = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)*$/;

/**
 * RESERVED_PLUGIN_NAMESPACES are the first segments a plugin may not claim.
 *
 * `mountaya` and `studio` are the two this package's own names are built from (every shipped
 * tool is `studio.<surface>.<verb>`), so a plugin holding either as its vendor segment could
 * produce a prefixed tool name indistinguishable from one of ours. Reserving them is what makes
 * {@link studioPluginIdPattern} plus the tool prefix a complete answer rather than a
 * convention that happens to hold.
 *
 * `as const` rather than `readonly string[]`, so the two names are in the TYPE as well as in the
 * value. A port generating its own vocabulary from this list, or a host narrowing a vendor
 * segment against it, reads them off the declaration instead of restating them.
 */
export const RESERVED_PLUGIN_NAMESPACES = ["mountaya", "studio"] as const;
