/**
 * Activity marker glyphs.
 *
 * Every activity the platform knows (hiking, ski touring, gravel) has a silhouette that
 * can sit inside a marker pin instead of a generic dot. Whether a given set actually
 * carries that silhouette is a property of the set, not of the activity, so resolving one
 * is a question for an {@link IconProvider} rather than a lookup table here.
 */

import type { IconProvider } from "./provider.js";

/**
 * ACTIVITY_MARKER_PREFIX namespaces activity silhouettes inside a glyph table, so an
 * activity slug can never collide with a waypoint icon name and silently swap one marker
 * for another.
 */
export const ACTIVITY_MARKER_PREFIX = "activity-";

/**
 * activityMarkerIcon resolves an activity slug to the glyph name that paints its
 * silhouette in the given provider, or null when that provider carries no artwork for it.
 *
 * Null rather than a fallback, deliberately. The caller knows what its own marker means
 * and can choose a generic pin; a helper that quietly substituted a glyph would hide a
 * missing asset behind a marker that looks intentional. An activity added to the API
 * before its artwork ships takes the same path, as does any slug a partial licensed set
 * does not cover.
 */
export const activityMarkerIcon = (
  provider: IconProvider,
  slug: string | null | undefined,
): string | null => {
  if (!slug) {
    return null;
  }

  const icon = `${ACTIVITY_MARKER_PREFIX}${slug}`;

  return provider.has(icon) ? icon : null;
};
