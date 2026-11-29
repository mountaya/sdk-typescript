/**
 * `@mountaya/elements/i18n`: the languages a surface reads in, and how a bundle of words in them
 * is overridden.
 *
 * It carries a vocabulary, the machinery that folds words in it, and a bundle of those words, and
 * each is the reason the next is here. `./language` is the vocabulary: the languages the base map
 * labels in, their endonyms, and the rule that reads one from a loose language tag by its primary
 * subtag, so `fr-CA` reads as French everywhere a surface asks. `./localizedName` reads the words
 * the catalogue itself carries: an activity's, a category's, an overlay's or a terrain's name in
 * one of those languages. `./bundle` and `./merge` are the machinery: the merge rule, the two
 * override shapes, the resolver that folds them, with no renderer and no schema library.
 * `./strings` is the bundle THIS package draws from: every word an element puts on screen, in
 * English, the language built in. Every other language Mountaya translates the elements into is
 * an entry of its own (`@mountaya/elements/i18n/fr`) a host imports and hands over among the
 * `Translations`, so a page that reads in English loads no other language's words.
 *
 * They sit together because a consumer overriding a label needs each of them, and because the
 * studio's copy and the video overlay's labels resolve through the same fold, keyed by the same
 * languages. A build that takes only the machinery shakes the table out; a build that cannot
 * shake takes a table it was always going to need the moment it rendered a control.
 *
 * That is what it is FOR. An entry carrying neither the renderer nor the studio's vocabulary is
 * reachable by both callers, where the merge would otherwise exist twice: the two could not reach
 * one another without one of them dragging in the renderer or the studio's whole vocabulary.
 *
 * A consumer writes overrides rather than calling this directly; it is published because a
 * consumer building their own surface over `@mountaya/elements` needs the same fold, and because
 * a Dart or Swift port re-implements exactly this: three layers, innermost first, a leaf replaces
 * and two objects merge.
 */

export {
  type Bundle,
  type BundleLanguageOverrides,
  type BundleOverrides,
  isPerLanguage,
  type PartialDeep,
  resolveBundle,
  type Translations,
  translatedLanguages,
} from "./rules/bundle.js";
export type { MountayaI18n } from "./rules/config.js";
export { formatDate, formatDateRange } from "./rules/dates.js";
export {
  clampMapLanguage,
  type DataLanguage,
  dataLanguageFor,
  languageEndonym,
  MAP_LANGUAGES,
  type MapLanguage,
} from "./rules/language.js";
export { localizedName } from "./rules/localizedName.js";
export { mergeSection } from "./rules/merge.js";
export {
  type ElementsScope,
  type ElementsScopeStatement,
  inheritsWords,
  scopeOf,
} from "./rules/scope.js";
export {
  type AmenityStrings,
  type CardStrings,
  type ControlStrings,
  type ElementsStrings,
  type ElementsStringsOverrides,
  elementsStrings,
  elementsStringsPartial,
  type LayersStrings,
  type PartialElementsStrings,
  type PoiStrings,
  type PreferencesStrings,
  type ProfileStrings,
  type ReadoutStrings,
  resolveElementsStrings,
  type SearchStrings,
  type StreetViewStrings,
  type TableStrings,
  type TooltipStrings,
  type WatermarkStrings,
  type WaypointStrings,
} from "./rules/strings.js";
export { type VideoOverlayStrings, videoOverlayStringsFor } from "./rules/videoOverlay.js";
