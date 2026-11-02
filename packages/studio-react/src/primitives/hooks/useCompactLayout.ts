import { useMediaQuery } from "@mantine/hooks";

/**
 * COMPACT_LAYOUT_QUERY is the viewport below Mantine's `sm` breakpoint (48em): phones and
 * the narrowest tablets. It is spelled as a raw query rather than read off the theme because
 * a media query string is what matchMedia takes, and the studio's theme overrides none of
 * Mantine's stock breakpoints.
 */
const COMPACT_LAYOUT_QUERY = "(max-width: 47.99em)";

/**
 * useCompactLayout reports whether the viewport is phone-sized.
 *
 * This is the ONE place this package reads a breakpoint in JavaScript, and the rule it follows
 * is worth stating rather than inferring: anything that merely RESTYLES per breakpoint belongs
 * in `visibleFrom`/`hiddenFrom` or a CSS media query, which cost no render and no listener.
 * This exists for the cases CSS genuinely cannot express, where the compact layout changes
 * BEHAVIOUR:
 *
 * - the elevation profile becomes a drag-to-resize bottom sheet whose sections mount by snap
 *   point, replacing a hover reveal a touch device cannot perform;
 * - its chart drops the Y axis, which the chart takes as a number rather than as a class.
 *
 * It answers `false` while `matchMedia` is unavailable, so a render-free environment lands on
 * the desktop layout rather than throwing, which is also the right default for a first paint,
 * since the wide layout degrades on a narrow screen and the narrow one does not widen.
 *
 * @returns True while the viewport is narrower than Mantine's `sm` breakpoint.
 */
export const useCompactLayout = (): boolean => useMediaQuery(COMPACT_LAYOUT_QUERY, false);
