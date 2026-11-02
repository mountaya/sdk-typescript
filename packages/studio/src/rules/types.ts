/**
 * The wire types the studio's rules read.
 *
 * Type-only imports from `@mountaya/client`, never value imports: the client is a peer
 * dependency so these names resolve, and the built bundle holds no client code.
 * `boundary.test.ts` enforces both halves.
 *
 * The aliases let the modules below read in the studio's own vocabulary rather than repeat
 * `RestSchema.` at every position. Most of them stay off the root barrel: a consumer holding a
 * segment has its type from `@mountaya/client`, where the contract lives, and a second name here
 * would be two spellings of one type and an open question about which one is authoritative.
 *
 * The root publishes the ones a published declaration of this package names, so a reader of a
 * studio signature finds every name it uses at the entry that declares it, spelled as the
 * studio spells it.
 */

import type { RestSchema } from "@mountaya/client";

// Re-exported rather than re-aliased. `ItinerarySegmentGroup` is declared once, in
// `@mountaya/elements/data`, beside the segment it groups and beside the folding rules that
// collapse a run into one row, which live there because they are a function of their inputs.
// Two `RestSchema.X` aliases of one wire type are not a duplicate the compiler minds, but the
// root barrel re-exports both entries and TypeScript does mind that.
export type { ItinerarySegmentGroup } from "@mountaya/elements/data";

/** Activity is an activity of the contract's catalog: the contract's `RestSchema.Activity`. */
export type Activity = RestSchema.Activity;
/**
 * ActivityCapabilities is what an activity can be planned with: the contract's
 * `RestSchema.ActivityCapabilities`.
 */
export type ActivityCapabilities = RestSchema.ActivityCapabilities;
/**
 * CategoryActivities is the activities of one catalog category: the contract's
 * `RestSchema.CategoryActivities`.
 */
export type CategoryActivities = RestSchema.CategoryActivities;
/**
 * CollabEntityKind is the kinds of entity a collaborator locks: the contract's
 * `RestSchema.CollabEntityKind`.
 */
export type CollabEntityKind = RestSchema.CollabEntityKind;
/**
 * Collection is a folder of itineraries and zones: the contract's `RestSchema.Collection`.
 */
export type Collection = RestSchema.Collection;
/**
 * EmbeddedStudioDefaultProps is an organization's default embed configuration: the contract's
 * `RestSchema.EmbeddedStudioDefaultProps`.
 */
export type EmbeddedStudioDefaultProps = RestSchema.EmbeddedStudioDefaultProps;
/**
 * EmbeddedStudioSafetyRules is the safety rules an embed is held to: the contract's
 * `RestSchema.EmbeddedStudioSafetyRules`.
 */
export type EmbeddedStudioSafetyRules = RestSchema.EmbeddedStudioSafetyRules;
/**
 * ExportFormat is a file format an itinerary exports to: the contract's
 * `RestSchema.ExportFormat`.
 */
export type ExportFormat = RestSchema.ExportFormat;
/** ExportVariant is a variant of an export format: the contract's `RestSchema.ExportVariant`. */
export type ExportVariant = RestSchema.ExportVariant;
export type ImportGranularity = RestSchema.ImportGranularity;
/**
 * ImportRecommendationReason is why an import preview recommends a granularity: the contract's
 * `RestSchema.ImportRecommendationReason`.
 */
export type ImportRecommendationReason = RestSchema.ImportRecommendationReason;
/**
 * ImportWarning is a warning an import preview raises: the contract's `RestSchema.ImportWarning`.
 */
export type ImportWarning = RestSchema.ImportWarning;
/** Itinerary is an itinerary as the REST API answers it: the contract's `RestSchema.Itinerary`. */
export type Itinerary = RestSchema.Itinerary;
export type ItineraryImportConfirmParams = RestSchema.ItineraryImportConfirmParams;
export type ItineraryImportConfirmSegment = RestSchema.ItineraryImportConfirmSegment;
export type ItineraryImportConfirmWaypoint = RestSchema.ItineraryImportConfirmWaypoint;
export type ItineraryImportPreview = RestSchema.ItineraryImportPreview;
// `RestLanguage` below is named apart from the Data API's language vocabulary, deliberately.
// That one is the Data API's enum ("EN", "FR"), which this package spells `dataLanguageSchema`,
// and this is the REST spelling ("en", "fr"). One name for two enums is a trap a consumer
// meets at runtime, having written the value the compiler accepted.
/** Locales is the REST API's locale vocabulary: the contract's `RestSchema.Locales`. */
export type Locales = RestSchema.Locales;
/** ManeuverType is a routing maneuver: the contract's `RestSchema.ManeuverType`. */
export type ManeuverType = RestSchema.ManeuverType;
/**
 * OrganizationRole is a member's role in an organization: the contract's
 * `RestSchema.OrganizationRole`.
 */
export type OrganizationRole = RestSchema.OrganizationRole;
/**
 * RestLanguage is the contract's `RestSchema.Language`: the lowercase REST spelling (`"en"`),
 * named apart from the Data API's uppercase vocabulary, which this package spells
 * `dataLanguageSchema`.
 */
export type RestLanguage = RestSchema.Language;
export type ProposedCandidate = RestSchema.ProposedCandidate;
/** SurfaceType is a surface type of the analysis: the contract's `RestSchema.SurfaceType`. */
export type SurfaceType = RestSchema.SurfaceType;
export type TerrainVariant = RestSchema.TerrainVariant;
export type Theme = RestSchema.Theme;
/**
 * TrailDifficultyType is a trail difficulty grade of the analysis: the contract's
 * `RestSchema.TrailDifficultyType`.
 */
export type TrailDifficultyType = RestSchema.TrailDifficultyType;
export type UnitLength = RestSchema.UnitLength;
/** UnitPace is the form a travel rate is stated in: the contract's `RestSchema.UnitPace`. */
export type UnitPace = RestSchema.UnitPace;
export type UnitSlope = RestSchema.UnitSlope;
/** UnitTemperature is a temperature unit: the contract's `RestSchema.UnitTemperature`. */
export type UnitTemperature = RestSchema.UnitTemperature;
/** WaypointAmenity is an amenity a waypoint lists: the contract's `RestSchema.WaypointAmenity`. */
export type WaypointAmenity = RestSchema.WaypointAmenity;
/** WaypointIcon is a waypoint's glyph: the contract's `RestSchema.WaypointIcon`. */
export type WaypointIcon = RestSchema.WaypointIcon;
/**
 * WaypointPropertyFormat is the format of a customer-defined waypoint field: the contract's
 * `RestSchema.WaypointPropertyFormat`.
 */
export type WaypointPropertyFormat = RestSchema.WaypointPropertyFormat;
/**
 * WaypointTiming is a waypoint's cut-off and stop timing: the contract's
 * `RestSchema.WaypointTiming`.
 */
export type WaypointTiming = RestSchema.WaypointTiming;
export type WaypointUpdateParams = RestSchema.WaypointUpdateParams;
/** WayType is a way type of the analysis: the contract's `RestSchema.WayType`. */
export type WayType = RestSchema.WayType;
/** Zone is a zone as the REST API answers it: the contract's `RestSchema.Zone`. */
export type Zone = RestSchema.Zone;
export type ZoneLevel = RestSchema.ZoneLevel;
export type ZoneSource = RestSchema.ZoneSource;
