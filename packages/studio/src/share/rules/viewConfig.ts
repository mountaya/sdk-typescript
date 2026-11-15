import { resolveOrgEmbedDefaults } from "../../embed/rules/defaults.js";
import { DEFAULT_TERRAIN, type EmbedConfig, languageSchema } from "../../search/rules/params.js";
import type { ShareLinkTarget } from "./link.js";

/**
 * The language a share view falls back to: the one an embed with no stored language resolves
 * to. Read from the embed's own baseline, so the two cannot name different languages.
 */
const fallbackLanguage = resolveOrgEmbedDefaults(undefined).preferredLanguage;

/**
 * buildShareViewConfig produces the fully-resolved {@link EmbedConfig} a read-only share view
 * renders a shared itinerary or collection with. A share view is a fixed presentation with no
 * publisher toggles to resolve, so the config is built from constants around the shared target
 * and the display language. The target is exactly one of an itinerary or a collection, matching
 * the token that was minted:
 *
 * - the download control is ON: a GPX or GeoJSON export is a read-only action the share token
 *   authenticates;
 * - the directions control is OFF: printing directions is an embed control a publisher opts
 *   into, and a share view has no publisher to opt in;
 * - every profile section is ON, as the studio itself mounts them for every viewer: the
 *   elevation analysis is an embed setting a publisher may switch off, and no entitlement gates
 *   it, so a share view carries no gate on it either;
 * - the preferences control and the overlay time slider are ON, so a viewer can switch units
 *   and move the overlays in time where the owning organization's time control allows it;
 * - a COLLECTION token reaches the collection's itineraries and zones. An itinerary link exposes
 *   exactly the one itinerary, never its collection's siblings; a collection link is a link to
 *   the folder, so its contents are the thing shared;
 * - the segment color is EMPTY, so every segment keeps the color its author picked. The
 *   single-color tint is a publisher's embed branding; a share view is the itinerary as
 *   authored.
 *
 * This config carries CONTENT only. Street View is the one control a viewer's own entitlement
 * decides, resolved by the share surface from the viewer as the studio resolves it, so
 * `withStreetviewControl` is off here and inert. The overlays are the link's, not the viewer's: a
 * share link reaches the overlays its organization's allowlist holds, as that organization's
 * embeds do, whoever opens it.
 *
 * The remaining members take neutral defaults: the base terrain and its light variant, the empty
 * overlay and terrain display lists that leave every layer the link reaches selectable, and
 * metric unit placeholders, since a share view reads its display units from the viewer's own
 * preferences.
 *
 * It never throws. The language is the one member a caller resolves from a stored preference,
 * which may be newer than this build: one this build does not know falls back, for that member
 * alone, to the language an embed with no stored language resolves to (English), as an embed's
 * stored defaults fall back member by member. Every other member is a constant or the target's
 * own id, so the answer is an `EmbedConfig` by construction.
 *
 * @param target The resource the share link resolved to.
 * @param language The viewer's display language.
 */
export const buildShareViewConfig = (
  target: ShareLinkTarget,
  language: EmbedConfig["preferredLanguage"],
): EmbedConfig => {
  const known = languageSchema.safeParse(language);

  return {
    activity: null,
    collectionId: target.kind === "collection" ? target.id : null,
    embedded: true,
    enrichments: [],
    itineraryId: target.kind === "itinerary" ? target.id : null,
    overlay: null,
    preferredLanguage: known.success ? known.data : fallbackLanguage,
    preferredTheme: "light",
    preferredUnitLength: "metric",
    preferredUnitPace: "per-time",
    preferredUnitSlope: "degrees",
    preferredUnitTemperature: "celsius",
    segmentsColor: "",
    terrain: DEFAULT_TERRAIN,
    terrainVariant: "light",
    // A share link always warns where its route's access is restricted: no organization
    // default reaches a share view to turn it off.
    withAccessRestrictions: true,
    // Left to the server, which resolves the share link's organization's own defaults.
    withCollectionItineraries: null,
    withCollectionZones: null,
    withDirectionsControl: false,
    withDownloadControl: true,
    withNavigationControl: true,
    withOverlays: [],
    withOverlaysControl: true,
    withPreferencesControl: true,
    withProfileAnalysis: true,
    withProfileCharacteristics: true,
    withProfileElevation: true,
    withProfilePaceControl: true,
    withStreetviewControl: false,
    withTerrains: [],
  };
};
