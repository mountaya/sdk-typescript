/**
 * `@mountaya/studio/strings/fr`: the studio's copy in French, an entry of its own so a page that
 * reads in English never loads it.
 *
 * English is built into `@mountaya/studio/strings`. A host that offers French imports this entry
 * and hands its bundle over among the studio's translations, keyed `fr`, beside the elements'
 * French of `@mountaya/elements/i18n/fr`. Asked for French without it, the studio reads in
 * English, says so once in development, and its language pickers offer no French.
 *
 * ```ts
 * import { resolveStudioStrings } from "@mountaya/studio/strings";
 * import { frStudioStrings } from "@mountaya/studio/strings/fr";
 *
 * const words = resolveStudioStrings("fr", undefined, { fr: frStudioStrings });
 * ```
 */

export { frStudioStrings } from "./rules/fr.js";
