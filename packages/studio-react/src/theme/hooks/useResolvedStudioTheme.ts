import type { MantineThemeOverride } from "@mantine/core";
import { useMemo, useRef } from "react";

import { sameOverrides } from "@mountaya/elements-react/headless";

import type { StudioDensity } from "../rules/density.js";
import { resolveStudioTheme } from "../rules/mountayaStudioTheme.js";

/**
 * useResolvedStudioTheme answers the studio's theme folded with `density` and the host's
 * `override`, one value for as long as the override states the same tree.
 *
 * A host writes `appearance={{ theme: { primaryColor } }}` inline, a new tree at each of its
 * renders, and a new resolved theme renders every Mantine component again and rewrites the
 * variables block the provider writes. So the override is held by its content, compared through
 * `sameOverrides` of `@mountaya/elements-react/headless`: a plain object and an array member by
 * member at every depth, a function and an instance of a class by identity. The held override
 * is written during render: it is the override itself or an earlier one equal to it, so a render
 * React discards leaves nothing a fresh render would answer differently.
 *
 * @param override - The theme the host merges over the studio's published base.
 * @param density - How tightly the studio draws its panels, forms and conversation.
 * @returns The resolved theme, one value while the override's content and the density stand.
 */
export const useResolvedStudioTheme = (
  override: MantineThemeOverride | undefined,
  density: StudioDensity,
): MantineThemeOverride => {
  const held = useRef(override);
  if (!sameOverrides(held.current, override)) {
    held.current = override;
  }

  const heldOverride = held.current;

  return useMemo(() => resolveStudioTheme(heldOverride, density), [density, heldOverride]);
};
