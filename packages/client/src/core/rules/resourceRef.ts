/**
 * Where a studio's server state lives, named as a RESOURCE rather than as a request.
 *
 * The refs name what this package FETCHES: an itinerary, a zone, a collection, a listing of
 * them. A cache above the transport (a binding's query keys, a studio's own store) decides what
 * it holds and when to drop it, and keys its entries by these refs, so a binding builds a query
 * key for a resource without naming whoever holds it. The transport neither caches nor knows who
 * does: a ref is a reference to one resource, which every SDK's transport has a use for.
 */

import type { operations } from "../../rest/schema.gen.js";
import type { operations as tileOperations } from "../../tiles/schema.gen.js";

/**
 * ListingFilters is what narrows one listing: the query parameters of its operation, less the
 * page it is cut into. The cursor and the page size choose a page of a listing, not which
 * listing it is, so a ref never carries them.
 */
type ListingFilters<Op extends "getCollections" | "getItineraries" | "getZones"> = Omit<
  NonNullable<operations[Op]["parameters"]["query"]>,
  "cursor" | "limit"
>;

/**
 * CollectionSpecificationQuery is what a collection's specification is read with: the layers it
 * declares, each the organization's own default where it is left out.
 */
type CollectionSpecificationQuery = NonNullable<
  tileOperations["getCollectionSpecification"]["parameters"]["query"]
>;

/**
 * ResourceRef names one resource a cache above the transport may hold.
 *
 * A member with an optional narrowing field means both things: supplied, it names one entry;
 * omitted, it names the family. A listing's `filters` narrow the same way, member by member:
 * `{ kind: "collections", filters: { itinerary_id } }` names every listing of the collections
 * that hold one itinerary, whatever else it was filtered or sorted by, and
 * `{ kind: "collections" }` names every collection listing, which is what a write that changes
 * a collection has to drop, since each listing serves the collection's own record.
 */
export type ResourceRef =
  /** The activity catalog. One entry, no id: it is the same list for every reader. */
  | { kind: "activities" }
  /** One collection's own record. */
  | { kind: "collection"; id: string }
  /**
   * The itineraries one collection holds, as its contents listing (`getCollectionItineraries`)
   * reads them: every walk of it, whatever its order or page size. `id` omitted names every
   * collection's, which a write that does not know where an itinerary was filed has to drop.
   */
  | { kind: "collectionItineraries"; id?: string | undefined }
  /**
   * One collection's contents, as the specification a viewer renders, read with the `query` it
   * names. `query` omitted names every read of the collection's specification, whatever layers it
   * asked for, and `id` omitted names every collection's: a write that changes a specification
   * without knowing which collections hold what it wrote drops the family. A zone's publication
   * is not such a write: the specification declares its zone layers by the toggles alone and its
   * `bbox` counts itineraries alone, so publishing or withdrawing a zone moves the collection's
   * tiles and leaves its specification as it was.
   */
  | {
      kind: "collectionSpecification";
      id?: string | undefined;
      query?: CollectionSpecificationQuery | undefined;
    }
  /**
   * The zones one collection holds, as its contents listing (`getCollectionZones`) reads them:
   * every walk of it, whatever its order or page size. `id` omitted names every collection's.
   */
  | { kind: "collectionZones"; id?: string | undefined }
  /**
   * The collection listing (`getCollections`), narrowed by the `filters` it was read with;
   * omitted, every collection listing.
   */
  | { kind: "collections"; filters?: ListingFilters<"getCollections"> | undefined }
  /**
   * The itinerary listing (`getItineraries`), narrowed by the `filters` it was read with;
   * omitted, every itinerary listing, which a create or a delete has to drop because it does
   * not know which listing a reader currently has open.
   */
  | { kind: "itineraries"; filters?: ListingFilters<"getItineraries"> | undefined }
  /**
   * One itinerary. `surface` selects the DRAFT the editor holds or the PUBLISHED record a
   * visitor reads; omitted means the draft, which is what a write always touches.
   */
  | { kind: "itinerary"; id: string; surface?: "draft" | "published" | undefined }
  /** One itinerary's contents, as the specification a viewer renders. */
  | { kind: "itinerarySpecification"; id: string }
  /**
   * The layers manifest: the terrains, the overlays and the always-on slots a credential may
   * draw. No id: the manifest is narrowed to the credential that reads it, and a cache holds
   * the reads of one credential. `organizationId` names the studio scope it was read for, the
   * `organization_id` of `getLayers`; omitted, it is the read that names none, and the family
   * of every scope's read, which is what a change to the catalogue has to drop.
   */
  | { kind: "layers"; organizationId?: string | undefined }
  /**
   * One zone. `surface` selects the DRAFT the editor holds or the PUBLISHED record a visitor
   * reads; omitted means the draft, which is what a write always touches.
   */
  | { kind: "zone"; id: string; surface?: "draft" | "published" | undefined }
  /**
   * The zone listing (`getZones`), narrowed by the `filters` it was read with; omitted, every
   * zone listing.
   */
  | { kind: "zones"; filters?: ListingFilters<"getZones"> | undefined };

/** ResourceKind is the `kind` discriminant {@link ResourceRef} carries, as a union of its own. */
export type ResourceKind = ResourceRef["kind"];
