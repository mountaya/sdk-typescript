/**
 * PROFILE_CURSOR_LINE_COLOR is the tint of the vertical line the profile bar draws at the
 * hovered distance: a near-black hairline over a light surface and a light one over a dark
 * surface, so the line stays legible on either.
 *
 * It reads Mantine's text colours, as the chart's own cursor does through `--mtya-profile-cursor`,
 * so the two lines match. Each variable carries Mantine's value as its fallback, since an
 * undefined custom property would drop the declaration and the line with it.
 */
export const PROFILE_CURSOR_LINE_COLOR =
  "light-dark(var(--mantine-color-dark-9, #141414), var(--mantine-color-dark-0, #c9c9c9))";
