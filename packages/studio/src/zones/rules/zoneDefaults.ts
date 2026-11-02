import type { ZoneCreateMethod, ZoneEditLevel, ZoneEditMode } from "../stores/zoneEdit.js";

/**
 * The values a zone create opens on, in a module that imports nothing at run time.
 *
 * Their types are the store's, read as types alone. A module that needs a default and no schema,
 * as the zone form's engine does, imports it here and its bundle carries no store. The store
 * module publishes the same names on, so a reader of the store finds them beside the
 * vocabularies they are members of.
 */

/**
 * DEFAULT_ZONE_MODE is the shape a zone create opens on before its reader picks one: `circle`,
 * the quickest area to place and adjust.
 *
 * It seeds the create form's shape picker, so the action that arms the draw is available from
 * the start, and the map binding's engine while no session states a mode.
 */
export const DEFAULT_ZONE_MODE: ZoneEditMode = "circle";

/**
 * DEFAULT_ZONE_CREATE_METHOD is the method a create opens on when nothing seeded one: drawing by
 * hand, which needs no upstream call and works for every activity.
 */
export const DEFAULT_ZONE_CREATE_METHOD: ZoneCreateMethod = "draw";

/**
 * DEFAULT_ZONE_LEVEL is the severity a zone create starts at before its reader picks one: `info`,
 * the least alarming.
 *
 * The zone form seeds its severity picker from it and the map binding paints the draft's first
 * frame in it.
 */
export const DEFAULT_ZONE_LEVEL: ZoneEditLevel = "info";
