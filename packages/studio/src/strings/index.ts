/**
 * `@mountaya/studio/strings`: the studio's words, and the pure rules that pick one.
 *
 * The copy is the bulk of it: the complete English `StudioStrings`, plus `resolveStudioStrings`
 * to fold a consumer's overrides onto one language, and `studioLanguageOptions` for what a
 * language picker offers. Every other language is an entry of its own a host imports
 * (`@mountaya/studio/strings/fr`), so a page that reads in English loads no other language.
 * Beside them sit the rules that turn a STATE into one of those sentences: which confirmation a
 * tool raises, what an itinerary's publication reads as, which unit options a preferences form
 * offers, how a routing maneuver is worded.
 *
 * An entry of its own rather than names on the root barrel, and the reason is weight.
 * `StudioStrings` is DERIVED from the English bundle and so as wide as the whole of the
 * studio's copy, and every rule here names it: on the root, the bundles and the rules would
 * put all of that copy in the declarations of every consumer who imports a tool contract.
 * The same rule `@mountaya/elements/video` follows: an entry a consumer either wants entirely
 * or not at all belongs behind its own specifier, because `exports` is where that choice is
 * expressed.
 *
 * It sits in THIS package rather than in the React one, and that placement is the answer to a
 * layering question rather than a filing preference. `StudioStrings` is the type a render-free
 * rule reads to turn a state into a sentence (a confirmation's wording, a publication label, a
 * unit option list), and those rules belong beside the vocabulary they describe, not in a
 * package that exists to render. The bundle imports nothing from React.
 *
 * ```ts
 * import { studioStrings } from "@mountaya/studio/strings";
 * ```
 */

export type { ConfirmationValues, ToolResult } from "../bus/rules/types.js";
export type {
  ManeuverType,
  UnitLength,
  UnitPace,
  UnitSlope,
  UnitTemperature,
} from "../rules/types.js";
export type { SegmentMergeRefusal } from "../segments/rules/chainModel.js";
export { CONFIRM_COPY_LABELS, confirmSentence } from "./rules/confirmCopy.js";
export {
  type DraftEditorFlow,
  type DraftEditorToolNames,
  EMPTY_STRINGS,
  toolNamesFor,
} from "./rules/draftToolNames.js";
export type { StudioStrings } from "./rules/en.js";
export { failureAlertFor } from "./rules/failureAlert.js";
export {
  type FormErrorCopy,
  type FormErrorOptions,
  type FormErrorResource,
  mapRestError,
  mapToolError,
  type RestFormError,
} from "./rules/formError.js";
export {
  type ManeuverCopy,
  type ManeuverGlyph,
  maneuverIcon,
  maneuverText,
} from "./rules/maneuvers.js";
export {
  ASPECT_OPTIONS,
  FORMAT_OPTIONS,
  FPS_OPTIONS,
  QUALITY_OPTIONS,
  RESOLUTION_OPTIONS,
} from "./rules/outputOptions.js";
export {
  type PublicationCopy,
  type PublicationState,
  publicationColor,
  publicationLabel,
  publicationStateOf,
} from "./rules/publicationState.js";
export { type SearchLabelCopy, searchLabelWord } from "./rules/searchLabels.js";
export {
  mergeDisabledHintKey,
  type SegmentMergeDisabledReason,
  type SegmentSplitDisabledReason,
  splitDisabledHintKey,
} from "./rules/segmentChainVerbs.js";
export {
  type PartialCopy,
  resolveStudioStrings,
  type StudioStringsOverrides,
  studioLanguageOptions,
  studioStrings,
} from "./rules/studioCopy.js";
export {
  lengthUnitOptions,
  paceUnitOptions,
  slopeUnitOptions,
  temperatureUnitOptions,
  type UnitCopy,
  type UnitOption,
} from "./rules/unitOptions.js";
