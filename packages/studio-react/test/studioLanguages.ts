/**
 * The studio's words in every language Mountaya translates it into, as the package's suites read
 * them.
 *
 * English is built into `@mountaya/studio/strings` and French is an entry of its own, so a suite
 * that renders French hands {@link studioTranslations} to the provider, as a host does, and reads
 * the words it expects from {@link studioCopy}. A host that also draws the elements in French
 * hands them {@link elementTranslations}.
 */

import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import { type StudioStrings, studioStrings } from "@mountaya/studio/strings";
import { frStudioStrings } from "@mountaya/studio/strings/fr";

/** The studio's words, keyed by every language a suite renders in. */
export const studioCopy: Readonly<Record<"en" | "fr", StudioStrings>> = {
  en: studioStrings.en,
  fr: frStudioStrings,
};

/** The studio's translations beyond English, as a host hands them to the provider. */
export const studioTranslations = { fr: frStudioStrings };

/** The elements' translations beyond English, as a host hands them over beside the studio's. */
export const elementTranslations = { fr: frElementsStrings };
