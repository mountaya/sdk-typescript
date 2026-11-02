/**
 * The Data API vocabulary the studio's rules read.
 *
 * Separate from `rules/types.ts` because the two contracts are separate: that module aliases the
 * REST schema, this one the Data API's, and the same concept is spelled differently in each
 * (a zone level is `danger` on REST and `DANGER` here). Keeping them in one module would make
 * a reader guess which contract a name came from at the moment that guess matters most.
 *
 * Type-only imports from `@mountaya/client`, never value imports, for the reason
 * `rules/types.ts` gives: the client is a peer dependency, and the built bundle holds none of
 * its code. `boundary.test.ts` holds every value reach of the package.
 *
 * The aliases below are deliberately NOT re-exported from the package root: a consumer
 * holding one of them already has it from `@mountaya/client`, where the contract lives.
 *
 * An answer a tool contract's `output` names is none of them: it is named by the name
 * `@mountaya/client` publishes it under at its root (`GeocodeResult`, `PoisResult`,
 * `ReverseGeocodeResult`, `SearchResult`), which a declaration file can print, where a member of
 * the type-only `DataSchema` is no portable name (TS2883). `data/contracts/data.ts` reads them
 * there.
 */

import type { DataSchema } from "@mountaya/client";

export type ActivitySlug = DataSchema.ActivitySlug;
export type ElevationSummary = DataSchema.ElevationSummary;
export type GeometryAnalysis = DataSchema.GeometryAnalysis;
export type PoiCategory = DataSchema.PoiCategory;
export type RouteAdvisories = DataSchema.RouteAdvisories;
export type RouteHazard = DataSchema.RouteHazard;
export type SlopeInfo = DataSchema.SlopeInfo;
export type SpeedInfo = DataSchema.SpeedInfo;
export type SuggestionRoute = DataSchema.SuggestionRoute;
export type SuggestionsInput = DataSchema.SuggestionsInput;
export type SurfaceInfo = DataSchema.SurfaceInfo;
export type SurfaceType = DataSchema.SurfaceType;
export type TrailDifficultyInfo = DataSchema.TrailDifficultyInfo;
export type TrailDifficultyType = DataSchema.TrailDifficultyType;
export type WayTypeInfo = DataSchema.WayTypeInfo;
export type WayType = DataSchema.WayType;
