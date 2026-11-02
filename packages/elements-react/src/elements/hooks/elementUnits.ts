import { useMemo } from "react";

import { defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";

import { useMountayaLocale } from "../../headless/providers/MountayaElementsProvider.js";
import { useHeldOptions } from "./heldOptions.js";

/**
 * useElementUnits answers the units an element states its figures in: `units` where the caller
 * gives them, held by their members so an object written inline renders no row again, and
 * otherwise {@link defaultUnits} written in the provider's locale.
 *
 * The locale, not the language, because a locale decides how a number is written
 * (`MountayaElementsProviderProps.locale`), and it defaults to the language.
 */
export const useElementUnits = (units: UnitFormatOptions | undefined): UnitFormatOptions => {
  const locale = useMountayaLocale();
  const held = useHeldOptions(units);
  const fallback = useMemo<UnitFormatOptions>(
    () => ({ ...defaultUnits, language: locale }),
    [locale],
  );

  return held ?? fallback;
};
