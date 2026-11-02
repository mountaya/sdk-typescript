import { defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";

import type { ViewerPreferences } from "../../bus/rules/types.js";

/**
 * resolveViewerUnits turns the viewer's stated preferences into the concrete options every
 * formatter takes.
 *
 * Two things make this worth a module rather than five lines at each call site. The defaults
 * are a CONTRACT: they are {@link defaultUnits} from `@mountaya/elements/profile`, the value every
 * element falls back to, and a surface that picked its own would render a distance in different
 * units from the confirm prompt about to describe it, which is a disagreement a reader reads as a
 * bug in the number rather than in the unit. And the preferences are OPTIONAL on the seam, each
 * independently, so "unset" has to fall through per field rather than per object: a viewer who
 * set only `slope` still gets metric lengths.
 *
 * Every field the seam carries is read, `temperature` included. A dropped field is silent: the
 * formatter still receives a legal options object and renders the default where the viewer
 * stated otherwise.
 *
 * `language` falls back on a FALSY test rather than a nullish one, deliberately. The identity
 * stores this preference as a string and defaults an unset field to `""`, and an empty string
 * reaching `Intl` is a RangeError rather than a default, so the one spelling that matters is
 * the one that treats empty as absent.
 */
export const resolveViewerUnits = (
  preferences: ViewerPreferences | null | undefined,
): UnitFormatOptions => ({
  language: preferences?.language || defaultUnits.language,
  length: preferences?.length ?? defaultUnits.length,
  pace: preferences?.pace ?? defaultUnits.pace,
  slope: preferences?.slope ?? defaultUnits.slope,
  temperature: preferences?.temperature ?? defaultUnits.temperature,
});
