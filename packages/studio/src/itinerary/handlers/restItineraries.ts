/**
 * The REST calls the itinerary tool handlers make.
 *
 * A `rest*.ts` module under a domain's `handlers/` holds the REST calls the tool handler beside
 * it makes: the prefix is what tells the two apart in the one directory they share.
 */
import * as z from "zod";

import type {
  ItineraryCreateParams,
  ItineraryDuplicateParams,
  ItinerarySegment,
  ItineraryUpdateParams,
  ItineraryWaypoint,
  ItineraryWithDetails,
  Mountaya,
  SegmentConvertParams,
  SegmentCreateParams,
  SegmentGroupCreateParams,
  SegmentGroupUpdateParams,
  SegmentSplitParams,
  SegmentUpdateParams,
  ShareLink,
  WaypointCreateParams,
  WaypointUpdateParams,
} from "@mountaya/client";
import { MountayaElementsError } from "@mountaya/elements/errors";

import { type DeclaredFields, declaredBody } from "../../data/rules/requestBody.js";
import {
  createdIdOf,
  reconcileMadeWrite,
  rethrowSegmentWriteError,
} from "../../data/rules/restErrors.js";
import { withItineraryAnalysis, withSegmentAnalysis } from "../rules/analysis.js";
import { fetchItineraryRecord } from "./restItineraryRecord.js";

/** The members an itinerary's update declares. */
const itineraryUpdateFields: DeclaredFields<ItineraryUpdateParams> = {
  description: true,
  is_private: true,
  name: true,
};

/** The members an itinerary's create declares. */
const itineraryCreateFields: DeclaredFields<ItineraryCreateParams> = {
  activity_id: true,
  description: true,
  is_private: true,
  name: true,
  organization_id: true,
};

/** The members a segment's create declares, the place it is inserted at among them. */
const segmentCreateFields: DeclaredFields<SegmentCreateParams> = {
  before_segment_id: true,
  color: true,
  description: true,
  geojson: true,
  mode: true,
  name: true,
  speed: true,
  start_at: true,
};

/** The members a segment's update declares. */
const segmentUpdateFields: DeclaredFields<SegmentUpdateParams> = {
  color: true,
  description: true,
  geojson: true,
  name: true,
  speed: true,
  start_at: true,
};

/** The members a segment's split declares. */
const segmentSplitFields: DeclaredFields<SegmentSplitParams> = {
  first_name: true,
  fraction: true,
  second_name: true,
};

/** The members a segment's conversion declares. */
const segmentConvertFields: DeclaredFields<SegmentConvertParams> = { mode: true };

/** The members a segment group's create declares. */
const segmentGroupCreateFields: DeclaredFields<SegmentGroupCreateParams> = {
  color: true,
  name: true,
  segment_ids: true,
  speed: true,
};

/** The members a segment group's update declares. */
const segmentGroupUpdateFields: DeclaredFields<SegmentGroupUpdateParams> = {
  color: true,
  name: true,
  segment_ids: true,
  speed: true,
};

/** The members an itinerary's duplicate declares. */
const itineraryDuplicateFields: DeclaredFields<ItineraryDuplicateParams> = {
  name: true,
  organization_id: true,
  segment_ids: true,
  waypoint_ids: true,
};

/** The members a waypoint's create declares. */
const waypointCreateFields: DeclaredFields<WaypointCreateParams> = {
  amenities: true,
  color: true,
  contact: true,
  description: true,
  geojson: true,
  icon: true,
  media: true,
  mode: true,
  name: true,
  position: true,
  properties: true,
  timing: true,
};

/** The members a waypoint's update declares. */
const waypointUpdateFields: DeclaredFields<WaypointUpdateParams> = {
  amenities: true,
  color: true,
  contact: true,
  description: true,
  geojson: true,
  icon: true,
  media: true,
  name: true,
  position: true,
  properties: true,
  timing: true,
};

/**
 * partOf reads one part out of the itinerary a write answers: every write to an itinerary's
 * segments and waypoints answers the whole itinerary as it stands after it, and a caller of a
 * part's write reads the part.
 *
 * @throws {MountayaElementsError} When the itinerary holds no part of that id: the write landed,
 * and its answer does not show what it wrote.
 */
const partOf = <P extends { readonly id: string }>(
  parts: readonly P[],
  id: string | undefined,
  operation: string,
): P => {
  const part = parts.find((candidate) => candidate.id === id);
  if (part === undefined) {
    throw new MountayaElementsError(
      `${operation}: the write landed, and the itinerary it answered holds no part ${String(id)}. ` +
        "Read the itinerary again to see it.",
    );
  }

  return part;
};

/**
 * updateItinerary persists a partial update to one itinerary: a rename sends `{ name }`, but the
 * generated params also carry description + is_private for a fuller edit. It returns the
 * refreshed itinerary (segments + waypoints + geometry) the server echoes so a caller can mirror
 * it into the active slot. The body is read as the client types it (the client decodes the
 * instants the contract declares, so the type is what arrived), with no assertion here; a non-ok
 * response throws.
 *
 * The update is unconditional, sent with no `If-Match`: a patch carries the fields it changes
 * and keeps the rest, so a privacy toggle never undoes a rename another writer made. The
 * itinerary's `etag` moves with every write to any of its parts, its collaborators' and this
 * editor's own overlapping ones included, so a condition on it would refuse edits that touch
 * nothing the update changes; the soft locks are what keep two writers off one part.
 */
export const updateItinerary = async (
  client: Mountaya,
  itineraryId: string,
  params: ItineraryUpdateParams,
): Promise<ItineraryWithDetails> => {
  const body = await client.studio.itineraries.patchItinerary({
    body: declaredBody(params, itineraryUpdateFields),
    itinerary_id: itineraryId,
  });

  return withItineraryAnalysis(body.data);
};

/**
 * updateSegment persists a partial update to one segment within an itinerary: a rename sends
 * `{ name }`, while the generated params also carry the other editable fields (color,
 * description, geojson, speed, start_at). It returns the refreshed segment, read out of the
 * itinerary the server answers (its geometry metrics are recomputed server-side).
 *
 * A 409 naming no lock holder means the revision is stale (a concurrent edit, or the
 * server's own neighbour cascade, advanced it) and throws RevisionConflictError so the
 * caller refetches the whole itinerary, while a 409 naming one is a collaborator's lock,
 * re-thrown for the tool bus to classify `collab-locked`; a 400 carries the server's own
 * refusal in the error envelope (a geometry the router would not accept), which the shared
 * thrower preserves so the editor can say why the save did not take.
 */
export const updateSegment = async (
  client: Mountaya,
  itineraryId: string,
  segmentId: string,
  params: SegmentUpdateParams,
): Promise<ItinerarySegment> => {
  try {
    const body = await client.studio.itineraries.patchItinerarySegment({
      body: declaredBody(params, segmentUpdateFields),
      itinerary_id: itineraryId,
      segment_id: segmentId,
    });

    return withSegmentAnalysis(partOf(body.data.segments, segmentId, "update segment"));
  } catch (error) {
    return rethrowSegmentWriteError(error);
  }
};

/**
 * deleteItinerary removes one itinerary. The server returns a body-less success
 * envelope (no data object), so this resolves to void; a non-ok response throws
 * so the caller can surface the failure and skip its optimistic update.
 */
export const deleteItinerary = async (client: Mountaya, itineraryId: string): Promise<void> => {
  await client.studio.itineraries.deleteItinerary({
    itinerary_id: itineraryId,
  });
};

/**
 * readMadeItinerary reads the itinerary a create the API made and could not answer again names at
 * the `Location` of its first answer, or answers null where that answer named none or the read
 * fails.
 *
 * Null is an itinerary that was saved and that the caller cannot name: it reads its listings
 * again rather than sending the create a second time. A read that fails says nothing of the
 * create, and reported as its failure it would make the itinerary twice.
 */
const readMadeItinerary = async (
  client: Mountaya,
  location: string | undefined,
): Promise<ItineraryWithDetails | null> => {
  const itineraryId = createdIdOf({ location });
  if (itineraryId === undefined) {
    return null;
  }

  try {
    return await fetchItineraryRecord(client, itineraryId);
  } catch {
    return null;
  }
};

/**
 * createItinerary creates the itinerary shell from an activity + name (+ optional
 * description/privacy), the first step of the create flow before any segment
 * exists. It returns the created itinerary (with empty segment/waypoint lists)
 * the server echoes so a caller sets it active without a refetch; a non-ok
 * response throws.
 *
 * A create the API made and cannot answer again (a 504 after the itinerary was written, repeated
 * under its key) is never sent again: the itinerary its first answer's `Location` names is read,
 * and the answer is null where that answer named none or the read fails. Null is an itinerary
 * that was saved and that the caller cannot name, so it reads its itinerary listings again rather
 * than creating it a second time.
 */
export const createItinerary = async (
  client: Mountaya,
  params: ItineraryCreateParams,
): Promise<ItineraryWithDetails | null> =>
  reconcileMadeWrite<ItineraryWithDetails | null>(
    async () => {
      const body = await client.studio.itineraries.postItinerary({
        body: declaredBody(params, itineraryCreateFields),
      });

      return withItineraryAnalysis(body.data);
    },
    (answer) => readMadeItinerary(client, answer.location),
  );

/**
 * createSegment adds a segment to an itinerary: appended at the tail, or, with
 * `before_segment_id`, inserted ahead of that segment, the chain renumbering behind it. The
 * server snaps the new segment to its neighbours, recomputes the adjoining boundaries so the
 * chain stays continuous, and computes its metrics, so the caller sends the geometry (a
 * GeometryCollection holding only the vias' MultiPoint in directions mode, where the server routes
 * the line and the routed line is never sent, or a single LineString in linestring mode) and
 * reconciles by refetching. It returns the created segment,
 * read out of the itinerary the server answers by the id it names as created. A 409 naming no
 * lock holder throws RevisionConflictError; a 400 carries the server's own refusal (an
 * unroutable geometry) in the error envelope, which the shared thrower preserves so the editor
 * can say why the segment was not created.
 */
export const createSegment = async (
  client: Mountaya,
  itineraryId: string,
  params: SegmentCreateParams,
): Promise<ItinerarySegment> => {
  try {
    const body = await client.studio.itineraries.postItinerarySegment({
      body: declaredBody(params, segmentCreateFields),
      itinerary_id: itineraryId,
    });

    return withSegmentAnalysis(
      partOf(body.data.segments, body.extensions.metadata.created.id, "create segment"),
    );
  } catch (error) {
    return rethrowSegmentWriteError(error);
  }
};

/**
 * deleteSegment removes one segment. Deletion is server-enforced at the ends (the
 * chain may only shrink from its first or last segment), so the contract's refusal
 * of an interior segment, a 409 coded CONFLICT naming no lock holder, throws
 * SegmentDeleteNotEdgeError, which lets the caller branch instead of treating the
 * failure as generic. The delete's other 409 is a collaborator's lock, which names its holder
 * and is re-thrown for the tool bus to classify `collab-locked`. The operation answers the whole
 * itinerary with its ETag; this helper deliberately drops that answer and resolves to void, since
 * its callers reconcile through their own read.
 */
export const deleteSegment = async (
  client: Mountaya,
  itineraryId: string,
  segmentId: string,
): Promise<void> => {
  try {
    await client.studio.itineraries.deleteItinerarySegment({
      itinerary_id: itineraryId,
      segment_id: segmentId,
    });
  } catch (error) {
    return rethrowSegmentWriteError(error, "delete");
  }
};

/**
 * mergeSegment fuses a segment into the one that follows it. The direction is
 * fixed and carries no body: on an ordered chain, merging i with i-1 is the same
 * operation as merging i-1 with its next, so a direction field would only add a
 * second way to say the same thing. The merged result keeps the lower-positioned
 * id, and the chain renumbers server-side, which is why the response is the whole
 * refreshed itinerary rather than one segment. A 400 carries a refusal of the merged line (a
 * combined waypoint count over the directions limit), and a 409 naming no lock holder throws
 * RevisionConflictError: the chain as the API holds it forbids the merge (the last segment,
 * mismatched modes or mismatched groups), which the editor offered on a chain read before it
 * changed, so the itinerary is read again.
 */
export const mergeSegment = async (
  client: Mountaya,
  itineraryId: string,
  segmentId: string,
): Promise<ItineraryWithDetails> => {
  try {
    const body = await client.studio.itineraries.postItinerarySegmentMerge({
      itinerary_id: itineraryId,
      segment_id: segmentId,
    });

    return withItineraryAnalysis(body.data);
  } catch (error) {
    return rethrowSegmentWriteError(error);
  }
};

/**
 * splitSegment cuts a segment in two at a fraction of its length. The fraction is
 * projected server-side onto the stored geometry and becomes the shared junction
 * vertex of both halves, so no neighbour recompute fires; the first half keeps the
 * original id. The chain renumbers, so the response is the whole refreshed
 * itinerary. A 400 carries the refusal (the projected point lands too close to an
 * endpoint) and a 409 naming no lock holder throws RevisionConflictError.
 */
export const splitSegment = async (
  client: Mountaya,
  itineraryId: string,
  segmentId: string,
  params: SegmentSplitParams,
): Promise<ItineraryWithDetails> => {
  try {
    const body = await client.studio.itineraries.postItinerarySegmentSplit({
      body: declaredBody(params, segmentSplitFields),
      itinerary_id: itineraryId,
      segment_id: segmentId,
    });

    return withItineraryAnalysis(body.data);
  } catch (error) {
    return rethrowSegmentWriteError(error);
  }
};

/**
 * convertSegment switches which engine defines a segment's geometry and re-derives it
 * accordingly. It is its own operation rather than a field on updateSegment because it can fail
 * routing where a metadata update cannot. Both directions keep the segment's endpoints, so neither
 * neighbour changes; the response is the whole itinerary, for the totals the API recomputed. A 400
 * carries the refusal and a 409 naming no lock holder throws RevisionConflictError.
 */
export const convertSegment = async (
  client: Mountaya,
  itineraryId: string,
  segmentId: string,
  params: SegmentConvertParams,
): Promise<ItineraryWithDetails> => {
  try {
    const body = await client.studio.itineraries.postItinerarySegmentConvert({
      body: declaredBody(params, segmentConvertFields),
      itinerary_id: itineraryId,
      segment_id: segmentId,
    });

    return withItineraryAnalysis(body.data);
  } catch (error) {
    return rethrowSegmentWriteError(error);
  }
};

/**
 * createSegmentGroup groups a contiguous run of segments under one name, colour, and
 * optional speed. The members themselves are untouched (a group overrides only what
 * the elevation profile shows for the run), but creating it rewrites every member's
 * group_id, which is why the response is the whole refreshed itinerary rather than the
 * created group. A 400 carries the refusal (a non-contiguous run, or fewer than two
 * segments) and a 409 naming no lock holder throws RevisionConflictError: a segment already in
 * another group, or a chain a concurrent writer changed, either of which the itinerary read
 * again shows.
 */
export const createSegmentGroup = async (
  client: Mountaya,
  itineraryId: string,
  params: SegmentGroupCreateParams,
): Promise<ItineraryWithDetails> => {
  try {
    const body = await client.studio.itineraries.postItinerarySegmentGroup({
      body: declaredBody(params, segmentGroupCreateFields),
      itinerary_id: itineraryId,
    });

    return withItineraryAnalysis(body.data);
  } catch (error) {
    return rethrowSegmentWriteError(error);
  }
};

/**
 * updateSegmentGroup changes a group's name, colour, speed, or membership. A
 * membership change obeys the same contiguity rules as creation and un-groups every
 * segment dropped from the run, so, like creation, the response is the whole
 * refreshed itinerary. It contends on the GROUP's lock, never its members': renaming
 * a group while a collaborator edits one of its members' geometry is legal. A 400
 * carries the refusal and a 409 naming no lock holder throws RevisionConflictError.
 */
export const updateSegmentGroup = async (
  client: Mountaya,
  itineraryId: string,
  groupId: string,
  params: SegmentGroupUpdateParams,
): Promise<ItineraryWithDetails> => {
  try {
    const body = await client.studio.itineraries.patchItinerarySegmentGroup({
      body: declaredBody(params, segmentGroupUpdateFields),
      group_id: groupId,
      itinerary_id: itineraryId,
    });

    return withItineraryAnalysis(body.data);
  } catch (error) {
    return rethrowSegmentWriteError(error);
  }
};

/**
 * deleteSegmentGroup dissolves a group. No segment is deleted (every member is
 * un-grouped and otherwise untouched), so the response is the whole refreshed
 * itinerary carrying the cleared group_id on each former member, rather than the
 * body-less envelope the segment/waypoint deletes return. A 409 naming no lock holder throws
 * RevisionConflictError.
 */
export const deleteSegmentGroup = async (
  client: Mountaya,
  itineraryId: string,
  groupId: string,
): Promise<ItineraryWithDetails> => {
  try {
    const body = await client.studio.itineraries.deleteItinerarySegmentGroup({
      group_id: groupId,
      itinerary_id: itineraryId,
    });

    return withItineraryAnalysis(body.data);
  } catch (error) {
    return rethrowSegmentWriteError(error);
  }
};

/**
 * duplicateItinerary copies an itinerary (a contiguous run of its segments plus any
 * subset of its waypoints) into a new one, optionally in another organization the
 * caller can write to. It is a pure copy: the stored geometry and metrics are reused
 * verbatim and nothing is re-routed. The copy is always private, never carries the
 * source's share link, and starts unpublished. The response is the created itinerary
 * with its own segments, waypoints, and groups. A 400 carries the refusal (a
 * non-contiguous segment selection).
 *
 * A copy the API made and cannot answer again is reconciled as {@link createItinerary} reconciles
 * a create, and never sent again: the copy its first answer's `Location` names is read, and the
 * answer is null where nothing names it or the read fails, a copy that was saved and that the
 * caller cannot name.
 */
export const duplicateItinerary = async (
  client: Mountaya,
  itineraryId: string,
  params: ItineraryDuplicateParams,
): Promise<ItineraryWithDetails | null> =>
  reconcileMadeWrite<ItineraryWithDetails | null>(
    async () => {
      const body = await client.studio.itineraries.postItineraryDuplicate({
        body: declaredBody(params, itineraryDuplicateFields),
        itinerary_id: itineraryId,
      });

      return withItineraryAnalysis(body.data);
    },
    (answer) => readMadeItinerary(client, answer.location),
  );

/**
 * publishItinerary freezes the itinerary's current content into the next publication,
 * which is what the public surfaces then serve; the studio keeps reading and writing
 * the draft. It takes no body. The response is the refreshed itinerary carrying the
 * derived status, published_at, and has_unpublished_changes.
 *
 * A 409 naming a holder means a segment, waypoint, or group is locked in the collaboration
 * session, the caller's own lock included, since a held lock is an edit that has not been
 * committed. A 409 naming no holder is either an itinerary with no segments (there would be
 * nothing to serve) or a publication another writer reached first. Both throw
 * `RevisionConflictError`, whose refetch shows the chain as the API holds it: no segments, or
 * what the other writer left.
 *
 * A publication the API made and cannot answer again answers the itinerary read again, carrying
 * the publication it holds, and is never sent a second time.
 */
export const publishItinerary = async (
  client: Mountaya,
  itineraryId: string,
): Promise<ItineraryWithDetails> =>
  reconcileMadeWrite(
    async () => {
      try {
        const body = await client.studio.itineraries.postItineraryPublication({
          itinerary_id: itineraryId,
        });

        return withItineraryAnalysis(body.data);
      } catch (error) {
        // A write the API made is re-thrown as it came, and read again below.
        return rethrowSegmentWriteError(error);
      }
    },
    () => fetchItineraryRecord(client, itineraryId),
  );

/**
 * unpublishItinerary withdraws the itinerary's publication, so the share link and the
 * embed stop serving it; the draft is untouched. It takes no body. The response is the
 * refreshed itinerary carrying the derived status back on draft and `published_at` null,
 * the twin of publishItinerary's, so a caller mirrors it into the active slot the same way.
 * An itinerary that is not published is answered as it stands, so a repeat of a withdrawal
 * that landed is no failure.
 *
 * Unlike its twin it runs the failure through NO domain seam, and that is the operation
 * rather than an omission: withdrawal declares no 409 and no 400, so there is no chain-shape
 * refusal to translate, and the refusals it does answer already carry the server's sentence,
 * which the bus classifies (see codeForThrown).
 *
 * The one 409 it reads is the key's, not the operation's: a withdrawal the API made and cannot
 * answer again answers the itinerary read again, as its twin does, and is never sent a second
 * time.
 */
export const unpublishItinerary = async (
  client: Mountaya,
  itineraryId: string,
): Promise<ItineraryWithDetails> =>
  reconcileMadeWrite(
    async () => {
      const body = await client.studio.itineraries.deleteItineraryPublication({
        itinerary_id: itineraryId,
      });

      return withItineraryAnalysis(body.data);
    },
    () => fetchItineraryRecord(client, itineraryId),
  );

/**
 * createWaypoint adds a standalone waypoint (a POI or a point marker) to an
 * itinerary from its Point geometry plus an optional icon/name. The mode
 * ("poi" | "point") and zero-based position are required by the generated
 * params. It returns the created waypoint, read out of the itinerary the server answers by the
 * id it names as created, so a caller appends it to the active itinerary without a refetch; a
 * non-ok response throws.
 */
export const createWaypoint = async (
  client: Mountaya,
  itineraryId: string,
  params: WaypointCreateParams,
): Promise<ItineraryWaypoint> => {
  const body = await client.studio.itineraries.postItineraryWaypoint({
    body: declaredBody(params, waypointCreateFields),
    itinerary_id: itineraryId,
  });

  return partOf(body.data.waypoints, body.extensions.metadata.created.id, "create waypoint");
};

/**
 * updateWaypoint persists a partial update to one waypoint: a move sends the new
 * Point `{ geojson }`, while the generated params also carry name/icon/color and
 * position. It returns the refreshed waypoint, read out of the itinerary the server answers; a
 * non-ok response throws.
 */
export const updateWaypoint = async (
  client: Mountaya,
  itineraryId: string,
  waypointId: string,
  params: WaypointUpdateParams,
): Promise<ItineraryWaypoint> => {
  const body = await client.studio.itineraries.patchItineraryWaypoint({
    body: declaredBody(params, waypointUpdateFields),
    itinerary_id: itineraryId,
    waypoint_id: waypointId,
  });

  return partOf(body.data.waypoints, waypointId, "update waypoint");
};

/**
 * deleteWaypoint removes one waypoint. Waypoints are standalone POIs (not part of
 * the segment chain), so any waypoint may be deleted. The operation answers the whole itinerary
 * with its ETag; this helper deliberately drops that answer and resolves to void, since its callers
 * reconcile through their own read. A non-ok response throws.
 */
export const deleteWaypoint = async (
  client: Mountaya,
  itineraryId: string,
  waypointId: string,
): Promise<void> => {
  await client.studio.itineraries.deleteItineraryWaypoint({
    itinerary_id: itineraryId,
    waypoint_id: waypointId,
  });
};

/**
 * shareLinkSchema is an itinerary's share link as a mint, a rotate or a read answers it. The
 * token is validated at the boundary rather than cast, matching the repo's Zod-parse-at-the-edge
 * norm for write responses.
 *
 * The non-empty bound is load-bearing, not decoration. An empty token parses as a
 * perfectly good string, and a rotate that resolved one would report success while
 * the dialog kept displaying the URL that write had just retired: the user copies a
 * dead link believing the reset landed. Failing the parse instead throws, which the
 * bus classifies and the dialog surfaces as the refusal it is, leaving the old link
 * visible AND saying so.
 */
const shareLinkSchema = z.object({
  created_at: z.date(),
  share_token: z.string().min(1),
});

/** shareLinkResponseSchema is the REST envelope around a minted or rotated share link. */
const shareLinkResponseSchema = z.object({ data: shareLinkSchema });

/** The envelope of a share link's read: the link, or `null` where none is set. */
const shareLinkReadSchema = z.object({ data: shareLinkSchema.nullable() });

/**
 * mintItineraryShareLink gets-or-creates the share link for one itinerary and
 * resolves it. The POST carries no body (the itinerary id in the path is the
 * whole request) and answers the link already set where there is one, so reopening the share
 * modal returns the same token rather than churning it. It authenticates through the client's
 * strategy (the owner's session) and Zod-parses the envelope at the boundary; a non-ok response
 * throws a typed API error carrying the status and the server's own localized sentence,
 * so the tool bus classifies the refusal (a 403 becomes `forbidden`) rather than
 * collapsing every failure into a generic internal one.
 */
export const mintItineraryShareLink = async (
  client: Mountaya,
  itineraryId: string,
): Promise<ShareLink> => {
  const envelope = await client.studio.itineraries.postItineraryShareLink({
    itinerary_id: itineraryId,
  });

  return shareLinkResponseSchema.parse(envelope).data;
};

/**
 * rotateItineraryShareLink invalidates the current share token and resolves a fresh
 * one, so the previous link stops authorizing reads immediately. Same bodyless POST +
 * envelope-parse + structured-throw-on-non-ok contract as the mint, on the /rotate
 * path. Rotating and minting both need a write role, so a member whose role is read-only
 * meets a 403 on either, and the structured throw is what lets the bus say so. An itinerary
 * with no link to rotate is a 409.
 */
export const rotateItineraryShareLink = async (
  client: Mountaya,
  itineraryId: string,
): Promise<ShareLink> => {
  const envelope = await client.studio.itineraries.postItineraryShareLinkRotate({
    itinerary_id: itineraryId,
  });

  return shareLinkResponseSchema.parse(envelope).data;
};

/**
 * disableItineraryShareLink revokes the itinerary's share link, so every existing URL
 * stops authorizing reads. The server answers 200 with an empty success envelope, an itinerary
 * with no link included, so this resolves to void without reading the response body; a non-ok
 * response throws the same typed API error the mint and the rotate do.
 */
export const disableItineraryShareLink = async (
  client: Mountaya,
  itineraryId: string,
): Promise<void> => {
  await client.studio.itineraries.deleteItineraryShareLink({ itinerary_id: itineraryId });
};

/**
 * fetchItineraryShareLink reads the itinerary's share link without setting one: the link, or
 * `null` where none is set. Reading it needs the write role a mint needs.
 */
export const fetchItineraryShareLink = async (
  client: Mountaya,
  itineraryId: string,
): Promise<ShareLink | null> => {
  const envelope = await client.studio.itineraries.getItineraryShareLink({
    itinerary_id: itineraryId,
  });

  return shareLinkReadSchema.parse(envelope).data;
};
