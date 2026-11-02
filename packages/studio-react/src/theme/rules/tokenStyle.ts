import type { StudioTokens } from "./tokens.js";

/**
 * studioTokenStyle renders a token override as the `style` object a root takes.
 *
 * Its own module, and the import is TYPE-only, so nothing that calls it pulls the default map
 * into its bundle. The provider republishes a host's overrides to every surface that mounts an
 * element, and those surfaces are on the Mantine-free entries, where a kilobyte of colour
 * literals nobody reads is a kilobyte a headless consumer downloads.
 *
 * A function rather than a spread at the call site, because the studio has to write the same
 * block in two places: on its own root, and as a `style` prop on every ELEMENT it mounts. An
 * element root ASSIGNS its token block rather than inheriting one (deliberately, so a package
 * never writes to `:root`), which means a value set on an ancestor is shadowed and does nothing.
 * The inline `style` is the one place that outranks it.
 */
export const studioTokenStyle = (tokens: StudioTokens | undefined): Record<string, string> =>
  tokens === undefined ? {} : { ...tokens };
