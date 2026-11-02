import type { DataSchema } from "@mountaya/client";
import type { UserWaypointIcon } from "@mountaya/elements/icons";
import { poiCategoryStyles } from "@mountaya/elements/layers";

import { userWaypointIconSchema } from "../rules/icons.js";

/**
 * WaypointSeedStyle is the draft style a POI category contributes to a waypoint: the marker color
 * always, and the marker icon only when the category's canonical glyph is one the waypoint catalog
 * carries. The icon is null otherwise so the caller keeps its own: the search-only POI categories
 * name sprites like `plane`/ `mountain` the waypoint enum does not include.
 */
export interface WaypointSeedStyle {
  color: string;
  icon: UserWaypointIcon | null;
}

/**
 * poiCategoryWaypointStyle resolves the draft style a POI category seeds onto a
 * waypoint: the color + icon from the canonical tile-overlay POI contract
 * (`poiCategoryStyles`), with the icon narrowed to the waypoint catalog (null
 * when the category's glyph falls outside it). It is the single source for the
 * POI→waypoint style mapping, shared by the poi-pick engine commit path
 * (`studio.itinerary.waypoint.editSetPosition`) and the right-click "add POI to
 * waypoints" action so both seed a captured POI identically.
 */
export const poiCategoryWaypointStyle = (category: DataSchema.PoiCategory): WaypointSeedStyle => {
  const style = poiCategoryStyles[category];
  const parsed = userWaypointIconSchema.safeParse(style.icon);

  return { color: style.color, icon: parsed.success ? parsed.data : null };
};
