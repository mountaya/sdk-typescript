/**
 * How a plugin's names are kept out of everybody else's.
 *
 * Three rules, and they only work together: plugin ids are unique and vendor-namespaced, the
 * reserved namespaces are refused, and every tool a plugin registers carries its plugin's id as
 * a prefix. That composition is what protects the studio's `studio.*` verbs without a list of
 * reserved tool names, a list that would be complete the day it is written and silently wrong
 * the day the next studio tool ships.
 */

/**
 * studioPluginToolPrefix is what every tool a plugin registers must start with.
 *
 * `${pluginId}.`: a DOT, because a tool name is already a dotted path
 * (`studio.itinerary.export`) and a plugin's verbs should read as one: `acme.avalanche.refresh`
 * is a tool name a model can be shown beside the studio's own without explanation.
 */
export const studioPluginToolPrefix = (pluginId: string): string => `${pluginId}.`;

/**
 * isStudioPluginToolName answers whether a tool name belongs to a given plugin.
 *
 * The prefix and not merely a `startsWith` on the bare id: `acme.avalanche` must not be read as
 * owning `acme.avalanche-pro.refresh`, which is a different plugin from a vendor who picked an
 * adjacent name.
 *
 * It reads the prefix and nothing after it, so `acme.avalanche.` belongs to `acme.avalanche`
 * while naming no tool. `validateStudioPlugin` refuses that name under `tool_name_empty`.
 */
export const isStudioPluginToolName = (pluginId: string, name: string): boolean =>
  name.startsWith(studioPluginToolPrefix(pluginId));

/**
 * qualifyStudioContributionId makes a plugin-local contribution id globally unique.
 *
 * A COLON separates the two halves, and the choice is load-bearing rather than cosmetic: a dot
 * already separates a tool's namespaces and a slot's regions, so `acme.avalanche.risk` would be
 * ambiguous about where the plugin ends. `acme.avalanche:risk` cannot be misread, and it splits
 * back apart with no grammar.
 */
export const qualifyStudioContributionId = (pluginId: string, contributionId: string): string =>
  `${pluginId}:${contributionId}`;
