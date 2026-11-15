import type { EmbeddedStudioDefaultProps } from "../../rules/types.js";
import { EMBED_CONFIG_FIELDS, type EmbedConfigField, type EmbedConfigFieldKey } from "./snippet.js";

/**
 * EmbedSectionId names the embed configuration groups both the wizard rail and a
 * host's organization settings form cluster the embed default-props into rather than one
 * flat column of controls. "appearance" holds the preference enums, the terrain + its
 * light/dark tint, and the segment color; "controls" holds the on-map control toggles;
 * "collection" holds the collection-content toggles (the itinerary/zone collection
 * layers), which are ORGANIZATION-level clamps with no per-embed spelling: the
 * organization's own settings set them and the wizard renders no such section;
 * "profile" holds the elevation-panel toggles; "layers" holds the layers-button toggle that
 * governs the layers panel plus the terrain + overlay allowlist MultiSelects it offers. The
 * iframe width/height live OUTSIDE this union: they are not EmbedConfigField entries
 * (the snippet builder owns them separately), so the wizard ships them as a fixed default a
 * publisher tunes in the pasted HTML, and an organization settings form omits them entirely
 * (size is iframe-only, not an organization default).
 */
export type EmbedSectionId = "appearance" | "controls" | "collection" | "profile" | "layers";

/**
 * EMBED_SECTION_ORDER is the top-to-bottom order the WIZARD renders the config
 * sections in: the look first (Appearance), then what the viewer can touch on the map
 * (Map controls), then the elevation panel (Profile), then the layer allowlists
 * (Layers). "collection" is deliberately absent: its toggles are organization
 * clamps the server applies to a collection-target embed, so there is nothing for a
 * publisher to set per embed; an organization settings form still reaches that section through
 * sectionDefaultPropsFields. The Default view block is not an EmbedConfigField group
 * either, so it is not in this union; the wizard weaves it into the rendered sequence
 * right before Appearance. Stable so every render reads the same.
 */
export const EMBED_SECTION_ORDER: readonly EmbedSectionId[] = [
  "appearance",
  "controls",
  "profile",
  "layers",
];

/**
 * embedSectionFieldKeys maps each section to the EmbedConfigFieldKey set it owns.
 * It is the single grouping the wizard's controls and a host's organization settings
 * form both drive from, the presentation counterpart to {@link EMBED_CONFIG_FIELDS}
 * (which owns the serialization). The partition invariant (every descriptor key lands
 * in exactly one section, none dropped or duplicated) is asserted in
 * embedSectionFields.test.ts, so a field added to EMBED_CONFIG_FIELDS that is not
 * placed here fails the test rather than silently vanishing from either surface. A Set
 * per section so the per-section lookup that buckets the descriptors is O(1).
 */
export const embedSectionFieldKeys: Record<EmbedSectionId, ReadonlySet<EmbedConfigFieldKey>> = {
  appearance: new Set<EmbedConfigFieldKey>([
    "preferredLanguage",
    "preferredTheme",
    "preferredUnitLength",
    "preferredUnitPace",
    "preferredUnitSlope",
    "preferredUnitTemperature",
    "terrain",
    "terrainVariant",
    "segmentsColor",
  ]),
  // Empty: the collection section's toggles are organization clamps with no
  // per-embed spelling, so they carry no EMBED_CONFIG_FIELDS descriptor. They reach
  // an organization settings form through orgOnlySectionProps below.
  collection: new Set<EmbedConfigFieldKey>(),
  controls: new Set<EmbedConfigFieldKey>([
    "withNavigationControl",
    "withPreferencesControl",
    "withDownloadControl",
    "withDirectionsControl",
    "withStreetviewControl",
  ]),
  layers: new Set<EmbedConfigFieldKey>([
    "withOverlaysControl",
    "withTerrains",
    "withOverlays",
    "withAccessRestrictions",
  ]),
  profile: new Set<EmbedConfigFieldKey>([
    "withProfileCharacteristics",
    "withProfileElevation",
    "withProfilePaceControl",
    "withProfileAnalysis",
  ]),
};

/**
 * sectionFields returns the EmbedConfigField descriptors a section renders, in
 * EMBED_CONFIG_FIELDS order (so each surface's per-section field order matches the
 * serializer's deterministic order). It filters the shared descriptor list by the
 * section's key set, so the controls and the URL serialization stay driven from one
 * descriptor list and only the bucketing lives here.
 */
export const sectionFields = (section: EmbedSectionId): readonly EmbedConfigField[] =>
  EMBED_CONFIG_FIELDS.filter((field) => embedSectionFieldKeys[section].has(field.key));

/**
 * orgOnlySectionProps names the default-props fields a section owns that are NOT
 * per-embed configuration. The collection-content clamps are the whole of it:
 * they decide what a collection-target embed may expose of the collection, the server
 * applies them, and no embed URL spells them, so they carry no EMBED_CONFIG_FIELDS
 * descriptor and would otherwise disappear from the organization settings form that sets
 * them.
 */
const orgOnlySectionProps: Partial<
  Record<EmbedSectionId, readonly (keyof EmbeddedStudioDefaultProps)[]>
> = {
  collection: ["with_collection_itineraries", "with_collection_zones"],
};

/**
 * sectionDefaultPropsFields returns the snake_case default-props field names a section
 * owns: its EmbedConfigField descriptors in EMBED_CONFIG_FIELDS order, then any
 * organization-only fields the section carries. Each EmbedConfigField pairs a
 * camelCase EmbedConfig key with the snake_case search-param name (which is also the
 * default_props key), so this resolves the section's grouping into the wire field
 * names an organization settings form reads and writes. The form works in
 * default_props (snake_case) while the wizard works in EmbedConfig (camelCase), and
 * both derive their section grouping from this one registry. The wizard reads the
 * descriptors directly (sectionFields); the form reads these param names.
 */
export const sectionDefaultPropsFields = (
  section: EmbedSectionId,
): readonly (keyof EmbeddedStudioDefaultProps)[] => [
  ...sectionFields(section).map((field) => field.param),
  ...(orgOnlySectionProps[section] ?? []),
];
