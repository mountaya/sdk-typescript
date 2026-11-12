import type { Polygon } from "geojson";

import type {
  Mountaya,
  Zone,
  ZoneCreateParams,
  ZoneFeature,
  ZoneUpdateParams,
} from "@mountaya/client";

import { type DeclaredFields, declaredBody } from "../../data/rules/requestBody.js";
import { createdIdOf, reconcileMadeWrite } from "../../data/rules/restErrors.js";
import { zoneSourceRefusalOf } from "../rules/zoneSourceRefusal.js";

/** The members a zone's create declares. */
const zoneCreateFields: DeclaredFields<ZoneCreateParams> = {
  description: true,
  end_at: true,
  geojson: true,
  is_private: true,
  level: true,
  mode: true,
  name: true,
  organization_id: true,
  source: true,
  start_at: true,
};

/** The members a zone's update declares. */
const zoneUpdateFields: DeclaredFields<ZoneUpdateParams> = {
  description: true,
  end_at: true,
  geojson: true,
  is_private: true,
  level: true,
  mode: true,
  name: true,
  source: true,
  start_at: true,
};

/**
 * POSITION_VALUES_MAX is the most values a position of a zone's area carries on the wire: a
 * longitude, a latitude and an altitude, which the API accepts and does not keep. A fourth is a
 * `400` at the position.
 */
const POSITION_VALUES_MAX = 3;

/**
 * zoneFeature wraps a drawn polygon into the Feature a zone write carries.
 *
 * Only the geometry means anything to the API: it keeps none of a zone feature's properties
 * (a read answers `{}`), and it mints the feature's id itself, so a write sends no id and an
 * empty property bag whatever the caller's own Feature carried.
 *
 * The geometry is rebuilt from its rings rather than forwarded, for the same reason. The API
 * holds a zone's Polygon to `type` and `coordinates` and refuses any other member, so a `bbox`
 * (RFC 7946, section 5) or a foreign member a caller's Polygon carries stays behind, and every
 * position is cut to its first three values: a measure past the altitude is what many exporters
 * write and what the API refuses. A position of two or three values is sent as it is.
 *
 * The draw engines and the geometry builders hold an `@types/geojson` Polygon, whose positions
 * are `number[]`; the wire type states a position's two-number floor. Same shape, two spellings,
 * and this is the one place they meet.
 */
export const zoneFeature = (geometry: Polygon): ZoneFeature => ({
  geometry: {
    coordinates: geometry.coordinates.map((ring) =>
      ring.map((position) => position.slice(0, POSITION_VALUES_MAX)),
    ) as ZoneFeature["geometry"]["coordinates"],
    type: "Polygon",
  },
  properties: {},
  type: "Feature",
});

/**
 * refusedSource runs a zone write and throws the API's refusal of its `source` under that
 * refusal's own name (`zoneSourceRefusalOf`): the area the API computed from the query cannot be
 * stored as a zone, or the query itself is refused. Every other failure is thrown as it came,
 * a refused outline among them, which the API answers at the geometry and whose sentence is the
 * failure's own.
 *
 * A tool's failure carries the sentence and no path, so this is where the two are told apart for
 * a form that shows the first where a save failed and the second at the source's fields.
 */
const refusedSource = async <TAnswer>(write: () => Promise<TAnswer>): Promise<TAnswer> => {
  try {
    return await write();
  } catch (error) {
    throw zoneSourceRefusalOf(error) ?? error;
  }
};

/**
 * createZone creates a new zone from its name, mode, level, privacy and geometry (and optional
 * description, temporal window and owning organization), answering the created zone the server
 * echoes so a caller can read its id/revision without a refetch. A zone is created as a draft:
 * nothing of it reaches the public until it is published ({@link publishZone}), whatever its
 * privacy. A non-ok response throws: a 400 if the geometry or window is invalid, a 409 when
 * another zone in the organization already carries the name.
 *
 * A create the API made and cannot answer again (a 504 after the zone was written, repeated
 * under its key) is never sent again: the zone its first answer's `Location` names is read, and
 * the answer is null where that answer named none or the read fails. Null is a zone that was
 * saved and that the caller cannot name, so it reads its zone listings again rather than
 * creating it a second time.
 *
 * A 400 about the `source` is thrown as a `ZoneSourceRefusedError` ({@link refusedSource}).
 */
export const createZone = async (
  client: Mountaya,
  params: ZoneCreateParams,
): Promise<Zone | null> =>
  refusedSource(() =>
    reconcileMadeWrite<Zone | null>(
      async () => {
        const { data } = await client.studio.zones.postZone({
          body: declaredBody(params, zoneCreateFields),
        });

        return data;
      },
      async (answer) => {
        const zoneId = createdIdOf(answer);
        if (zoneId === undefined) {
          return null;
        }

        try {
          return await fetchZone(client, zoneId);
        } catch {
          // The zone was made. A read of it that fails says nothing of the create, and reported
          // as its failure it would send a create of the zone a second time.
          return null;
        }
      },
    ),
  );

/**
 * updateZone updates a zone's metadata (name, description, level, temporal window)
 * and, when `params.geojson` is present, replaces its geometry, which the server
 * persists as a new revision; an absent geojson carries the existing geometry
 * forward. A `mode` rides with the area it describes, `geojson` or `source`, and is refused
 * sent alone. Returns the updated zone the server echoes. A non-ok
 * response throws: a 400 for an invalid geometry/window, a 409 when another zone in
 * the organization already carries the requested name (re-sending the zone's own
 * name is never one). It is unconditional, sent with no `If-Match`: a patch carries the fields
 * it changes, the zone editor lets a write go out while an earlier one is in flight, and the
 * soft lock on the zone is what keeps another writer off it.
 *
 * An update the API made and cannot answer again answers the zone read again, as the write left
 * it or newer, and is never sent a second time.
 *
 * A 400 about the `source` is thrown as a `ZoneSourceRefusedError` ({@link refusedSource}).
 */
export const updateZone = async (
  client: Mountaya,
  zoneId: string,
  params: ZoneUpdateParams,
): Promise<Zone> =>
  refusedSource(() =>
    reconcileMadeWrite(
      async () => {
        const { data } = await client.studio.zones.patchZone({
          body: declaredBody(params, zoneUpdateFields),
          zone_id: zoneId,
        });

        return data;
      },
      () => fetchZone(client, zoneId),
    ),
  );

/**
 * deleteZone permanently deletes a zone. The success envelope carries no data
 * the caller needs, so this resolves to void; a non-ok response throws so the
 * caller can skip its optimistic update. Mirrors deleteItinerary. A delete the API made and
 * cannot answer again resolves as one that answered.
 */
export const deleteZone = async (client: Mountaya, zoneId: string): Promise<void> =>
  reconcileMadeWrite(
    async () => {
      await client.studio.zones.deleteZone({ zone_id: zoneId });
    },
    () => undefined,
  );

/**
 * publishZone freezes the zone's latest revision into its publication, which is what the public
 * surfaces then serve: the collection embeds and share links that hold it, and every read made
 * with a publishable key alone. The studio keeps reading and writing the draft. It takes no
 * body. The response is the zone's draft carrying the derived `status`, `published_at` and
 * `has_unpublished_changes`. A non-ok response throws: a 402 when the organization's agreement
 * does not include Map Publishing, a 429 coded `LIMIT_REACHED` when its published zones are at
 * their limit, a 403 for a personal zone or a role that reads only, and a 409 while the zone is
 * locked in the collaboration session, the caller's own lock included, since a held lock is an
 * edit that has not been committed.
 *
 * A publication the API made and cannot answer again answers the zone read again, carrying the
 * publication it holds, and is never sent a second time.
 */
export const publishZone = async (client: Mountaya, zoneId: string): Promise<Zone> =>
  reconcileMadeWrite(
    async () => {
      const { data } = await client.studio.zones.postZonePublication({ zone_id: zoneId });

      return data;
    },
    () => fetchZone(client, zoneId),
  );

/**
 * unpublishZone withdraws the zone's publication, so no public surface serves it any longer; the
 * draft is untouched. It takes no body. The response is the zone's draft carrying `status` back
 * on draft and `published_at` null, the twin of {@link publishZone}'s, so a caller mirrors it
 * into the active slot the same way. A zone that is not published is answered as it stands, so
 * a repeat of a withdrawal that landed is no failure. One the API made and cannot answer again
 * answers the zone read again.
 */
export const unpublishZone = async (client: Mountaya, zoneId: string): Promise<Zone> =>
  reconcileMadeWrite(
    async () => {
      const { data } = await client.studio.zones.deleteZonePublication({ zone_id: zoneId });

      return data;
    },
    () => fetchZone(client, zoneId),
  );

/**
 * addZoneToCollection adds one or more zones to a collection. The server
 * accepts a batch (`{ zone_ids }`), so the caller passes an array even for a
 * single zone. The success envelope carries no data the caller needs, so this
 * resolves to void; a non-ok response throws. Mirrors addItineraryToCollection. An add the API
 * made and cannot answer again resolves as one that answered.
 */
export const addZoneToCollection = async (
  client: Mountaya,
  collectionId: string,
  zoneIds: string[],
): Promise<void> =>
  reconcileMadeWrite(
    async () => {
      await client.studio.collections.postCollectionZones({
        body: { zone_ids: zoneIds },
        collection_id: collectionId,
      });
    },
    () => undefined,
  );

/**
 * removeZoneFromCollection removes one zone from a collection, which leaves the zone itself
 * untouched. A removal names one zone, so a caller removing several sends one per zone. It
 * resolves to void; a non-ok response throws. Mirrors removeItineraryFromCollection. A removal
 * the API made and cannot answer again resolves as one that answered.
 */
export const removeZoneFromCollection = async (
  client: Mountaya,
  collectionId: string,
  zoneId: string,
): Promise<void> =>
  reconcileMadeWrite(
    async () => {
      await client.studio.collections.deleteCollectionZone({
        collection_id: collectionId,
        zone_id: zoneId,
      });
    },
    () => undefined,
  );

/**
 * fetchZone loads the canonical zone from GET /v1/zones/{id}: the authoritative geometry (the
 * full, unclipped `geojson`) plus `created_by`, the level, the mode, and the temporal window,
 * authenticating through the client's strategy. This is the geometry an edit seeds the engine
 * from, NOT the simplified/clipped tile feature. Hookless so render-free callers (the
 * openForEdit tool) and the useQuery binding share it; a non-ok response throws.
 */
export const fetchZone = async (client: Mountaya, zoneId: string): Promise<Zone> => {
  const { data } = await client.studio.zones.getZone({ zone_id: zoneId });

  return data;
};
