import type { Locales } from "@mountaya/client";

import { clampMapLanguage } from "./language.js";

/**
 * localizedName reads a catalogue entry's display name in a language: its name in that language,
 * else its English name, else its slug.
 *
 * The entry is anything the catalogue localizes, which is every shape carrying `locales` beside a
 * `slug`: an activity, an activity category, an overlay category, an overlay, a terrain. The
 * chain is the contract rather than a preference. A translation is genuinely allowed to be
 * missing, and degrading to the slug rather than to blank is what keeps a picker legible in a
 * language the catalogue has not been translated into yet: an overlay reading `snow-depth` says
 * what it is, where an empty row selects and says nothing.
 *
 * - `language` is read by its primary subtag, as {@link clampMapLanguage} reads the map's label
 *   language: `fr-CA` and `FR` read French, and a language the catalogue is not translated into
 *   reads English.
 * - A step with an EMPTY name falls through exactly as a missing one does, because `name` is
 *   `string | null` on the wire and `""` is a value it can carry.
 * - The answer is empty only when every name and the slug are.
 *
 * One rule for every surface, so two pickers never label the same overlay differently.
 */
export const localizedName = (
  entry: { readonly locales: Locales; readonly slug: string },
  language: string,
): string => {
  const { locales } = entry;
  const names = locales[clampMapLanguage(language)];

  return names?.name || locales.en?.name || entry.slug;
};
