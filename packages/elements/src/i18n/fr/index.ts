/**
 * `@mountaya/elements/i18n/fr`: the elements' copy in French, an entry of its own so a page that
 * reads in English never loads it.
 *
 * English is built into `@mountaya/elements/i18n`. A host that reads French imports this entry
 * and hands its bundle over among the translations, keyed `fr`; asked for French without it, the
 * elements read in English and say so once in development.
 *
 * ```ts
 * import { resolveElementsStrings } from "@mountaya/elements/i18n";
 * import { frElementsStrings } from "@mountaya/elements/i18n/fr";
 *
 * const words = resolveElementsStrings("fr", undefined, { fr: frElementsStrings });
 * ```
 */

export { frElementsStrings } from "./rules/fr.js";
