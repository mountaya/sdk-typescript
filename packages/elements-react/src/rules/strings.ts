/**
 * The words this package renders, named where a consumer overriding them will look.
 *
 * There is no bundle here. Every string an ELEMENT puts on screen (a zoom button's label, an
 * elevation chart's axis, a waypoint's amenity badge) lives one level down in
 * `@mountaya/elements/i18n`, because none of it is a React idea and a Dart or Swift port draws
 * the same controls from the same table. Every string a STUDIO says lives one level up, in
 * `@mountaya/studio/strings`, because a section keyed by `ToolErrorCode` or narrating an editing
 * session needs a tool bus to make sense and this package has none.
 *
 * What is here is the re-export: the section types, and one value. The bundle's own values,
 * `elementsStrings` and `resolveElementsStrings`, are not republished, because two runtime
 * addresses for one table is the duplication this file exists to avoid. A consumer resolving a
 * bundle calls the package that owns it; a consumer naming a section's type reaches whichever
 * entry they already imported, which is what this list is for. `Translations` is the type of the
 * provider's `translations`, the languages beyond English a page imported.
 *
 * **Units are not in either bundle, and must not be added.** The measurement formatters of
 * `@mountaya/elements/profile` write a unit in CLDR's pattern for the reader's language, so a
 * `km` key would be a second, worse translation of something CLDR already states, and it would
 * be wrong first in the languages nobody on the team reads.
 */

export type {
  AmenityStrings,
  ControlStrings,
  ElementsStrings,
  ElementsStringsOverrides,
  LayersStrings,
  PartialElementsStrings,
  PoiStrings,
  PreferencesStrings,
  ProfileStrings,
  SearchStrings,
  StreetViewStrings,
  TableStrings,
  TooltipStrings,
  Translations,
} from "@mountaya/elements/i18n";
