import { EDITOR_ROOT_ATTRIBUTE } from "../../internal/rules/editorRoot.js";

/**
 * ACTIVITY_BADGE_BACKGROUND is the soft chip behind an activity glyph in the light scheme: a faint
 * translucent black that reads as a frame rather than a fill.
 *
 * The sheet states it as `--mtya-activity-badge-bg` on the studio's root, which is what
 * {@link ActivityIcon} paints from, and states another value under the dark scheme. A surface
 * that paints the badge where no sheet reaches, such as a map marker's head, reads the property
 * off the studio's root with `getComputedStyle`, so the dark scheme and a host's tokens follow,
 * and takes this value where the root states none. It names no design system, so a Mantine-free
 * entry can read it.
 */
export const ACTIVITY_BADGE_BACKGROUND = "rgba(0, 0, 0, 0.04)";

/**
 * ACTIVITY_GLYPH_COLOR is the neutral tint every activity silhouette is drawn in under the light
 * scheme, stated by the sheet as `--mtya-activity-glyph-color` on the studio's root and read
 * there as {@link ACTIVITY_BADGE_BACKGROUND} is.
 */
export const ACTIVITY_GLYPH_COLOR = "rgb(100, 116, 139)";

/** The chip and the glyph tint of an activity badge, as one scheme paints it. */
export interface ActivityBadgeColors {
  /** The chip behind the glyph. */
  readonly background: string;
  /** The tint the glyph is drawn in. */
  readonly color: string;
}

/** The badge in the light scheme, and wherever no studio root states its tokens. */
const lightBadge: ActivityBadgeColors = {
  background: ACTIVITY_BADGE_BACKGROUND,
  color: ACTIVITY_GLYPH_COLOR,
};

/** The custom properties the sheet states the badge in, on the studio's root. */
const BADGE_BACKGROUND_TOKEN = "--mtya-activity-badge-bg";
const GLYPH_COLOR_TOKEN = "--mtya-activity-glyph-color";

/** The badges read so far, by their two colours, so one pair answers one object. */
const badgesRead = new Map<string, ActivityBadgeColors>();

/**
 * activityBadgeOf answers the badge colours a studio's root states, for a surface that paints the
 * badge where the sheet does not reach: the follow-marker's head is painted with colours as
 * values, and a glyph's `fill` attribute resolves no custom property.
 *
 * It reads `--mtya-activity-badge-bg` and `--mtya-activity-glyph-color` as the root computes them,
 * so the pair follows the root's colour scheme and the tokens a host restates. The root is the
 * ref's element, or the editor root found in the document where the ref holds none; with no root,
 * or a token the root does not state, the light value stands. Read it as the badge is painted
 * rather than during render: the root is attached when the studio commits. One pair answers one
 * object, so a descriptor built from it keeps its identity across calls.
 *
 * @param studioRoot The ref of the studio's editor root (`useStudioEditorRoot`), or null outside a
 *   studio of this package.
 */
export const activityBadgeOf = (
  studioRoot: { readonly current: Element | null } | null,
): ActivityBadgeColors => {
  const root =
    studioRoot?.current ??
    (typeof document === "undefined" ? null : document.querySelector(`[${EDITOR_ROOT_ATTRIBUTE}]`));
  if (root === null || typeof getComputedStyle !== "function") {
    return lightBadge;
  }

  const computed = getComputedStyle(root);
  const background =
    computed.getPropertyValue(BADGE_BACKGROUND_TOKEN).trim() || lightBadge.background;
  const color = computed.getPropertyValue(GLYPH_COLOR_TOKEN).trim() || lightBadge.color;
  if (background === lightBadge.background && color === lightBadge.color) {
    return lightBadge;
  }

  const key = `${background}|${color}`;
  const held = badgesRead.get(key);
  if (held !== undefined) {
    return held;
  }

  const badge: ActivityBadgeColors = { background, color };
  badgesRead.set(key, badge);

  return badge;
};
