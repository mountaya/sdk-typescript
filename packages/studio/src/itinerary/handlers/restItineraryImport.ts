import * as z from "zod";

import type {
  ImportGranularity,
  ImportProvider,
  ItineraryImportConfirmParams,
  ItineraryImportConfirmSegment,
  ItineraryImportConfirmWaypoint,
  ItineraryImportPreview,
  ItineraryWithDetails,
  Mountaya,
  ProposedCandidate,
  ProposedSegment,
  ProposedWaypoint,
} from "@mountaya/client";

import { type DeclaredFields, declaredBody } from "../../data/rules/requestBody.js";
import { createdIdOf, reconcileMadeWrite } from "../../data/rules/restErrors.js";
import { waypointIconSchema } from "../../waypoints/rules/icons.js";
import { withItineraryAnalysis } from "../rules/analysis.js";
import {
  importRecommendationReasonSchema,
  importSegmentModeSchema,
  importWarningSchema,
  importWaypointModeSchema,
} from "../rules/import.js";
import {
  indexedInfoSchema,
  surfaceTypeSchema,
  trailDifficultyTypeSchema,
  wayTypeSchema,
} from "../rules/liveSegment.js";
import { geometrySchema } from "../rules/suggest.js";
import { fetchItineraryRecord } from "./restItineraryRecord.js";

/**
 * WireShape is a Zod shape that names every member of the wire type `T`, required or optional,
 * and no other.
 *
 * The preview is parsed, so a value a newer server sends outside an enum is one refusal rather
 * than a missing sentence downstream. A parse strips every key its shape does not name, and
 * `satisfies z.ZodType<T>` holds the output to the wire type in one direction only: a member the
 * contract adds would vanish at runtime with no compile error. A shape declared
 * `satisfies WireShape<T>` fails to compile instead, for a member missing and for one the wire
 * type does not hold.
 */
type WireShape<T> = { readonly [K in keyof Required<T>]: z.ZodType };

/**
 * proposedCandidateSchema validates one candidate of a proposed segment: its
 * authoring mode, the GeoJSON geometry, the optional summary + scalar elevation
 * metrics the server computed, and the per-coordinate analysis stretches. Only mode
 * + geojson are required (matching the wire ProposedCandidate); everything else is
 * optional and, as the wire types it, nullable, so a 2D source (no elevation) or an activity
 * that cannot be analyzed still parses whether the server omits a member or sends it as null.
 *
 * The analysis arrays are modelled, not stripped. Nothing recomputes them for a
 * staged import (the live recompute belongs to an armed geometry edit), so a schema
 * that dropped them would leave the review's elevation panel with a bare curve and no
 * surface, way-type or difficulty bands, which is most of what "what did I get" means
 * for a route someone just uploaded. This is also the only Zod gate they pass: the
 * draft store writes them straight through.
 *
 * Its shape names every member of the wire ProposedCandidate ({@link WireShape}), and the parse
 * is pinned to the wire type via `satisfies`.
 */
const proposedCandidateSchema = z.object({
  altitude_max: z.number().nullable().optional(),
  altitude_min: z.number().nullable().optional(),
  ascent: z.number().nullable().optional(),
  descent: z.number().nullable().optional(),
  distance: z.number().nullable().optional(),
  duration: z.number().nullable().optional(),
  geojson: geometrySchema,
  gradient_max: z.number().nullable().optional(),
  gradient_min: z.number().nullable().optional(),
  mode: importSegmentModeSchema,
  slope_info: z.array(indexedInfoSchema(z.number())).nullable().optional(),
  surface_info: z.array(indexedInfoSchema(surfaceTypeSchema)).nullable().optional(),
  trail_difficulty_info: z
    .array(indexedInfoSchema(trailDifficultyTypeSchema))
    .nullable()
    .optional(),
  way_type_info: z.array(indexedInfoSchema(wayTypeSchema)).nullable().optional(),
} satisfies WireShape<ProposedCandidate>) satisfies z.ZodType<ProposedCandidate>;

/**
 * proposedSegmentSchema validates one proposed segment of the preview: the
 * server recommendation + the code saying why it recommended the recorded line
 * (null when it recommends routing), the always-present linestring candidate, the
 * optional directions candidate (absent when the activity cannot route), the
 * best-effort name + color, and the moving speed a timed source yields. Its shape names every
 * member of the wire ProposedSegment ({@link WireShape}), since the parse strips every key it does
 * not name, and the parse is pinned to the wire type via `satisfies`.
 */
const proposedSegmentSchema = z.object({
  color: z.string(),
  directions: proposedCandidateSchema.optional(),
  linestring: proposedCandidateSchema,
  name: z.string(),
  recommendation: importSegmentModeSchema,
  recommendation_reason: importRecommendationReasonSchema.nullable(),
  speed: z.number().nullable().optional(),
} satisfies WireShape<ProposedSegment>) satisfies z.ZodType<ProposedSegment>;

/**
 * proposedWaypointSchema validates one proposed waypoint carried through the
 * preview: the wire mode, the point geometry, and the optional best-effort name,
 * description, and icon. Held key for key to the wire ProposedWaypoint ({@link WireShape}).
 */
const proposedWaypointSchema = z.object({
  description: z.string().optional(),
  geojson: geometrySchema,
  icon: waypointIconSchema.optional(),
  mode: importWaypointModeSchema,
  name: z.string().optional(),
} satisfies WireShape<ProposedWaypoint>) satisfies z.ZodType<ProposedWaypoint>;

/**
 * importPreviewSchema validates the whole preview envelope the server returns:
 * the best-effort name + resolved activity, the proposed segments + waypoints,
 * and the non-fatal warning codes. The
 * preview carries warnings/fallbacks the user must see, so it is parsed (not
 * blind-cast): a malformed payload is rejected before it seeds a draft. Held key for
 * key to the wire ItineraryImportPreview ({@link WireShape}).
 */
const importPreviewSchema = z.object({
  activity_id: z.string(),
  description: z.string().nullable().optional(),
  name: z.string(),
  segments: z.array(proposedSegmentSchema),
  warnings: z.array(importWarningSchema),
  waypoints: z.array(proposedWaypointSchema),
} satisfies WireShape<ItineraryImportPreview>) satisfies z.ZodType<ItineraryImportPreview>;

const importPreviewResponseSchema = z.object({
  data: importPreviewSchema,
});

/**
 * PREVIEW_MAX_RETRIES is how many times the client sends one preview again: never. Every answer
 * comes back as it is, for the import to say.
 *
 * A preview is the costliest request the API takes and a counted one. The client's own policy
 * sits out the wait a 429 names and sends the request again, and a wait budget alone cannot
 * stop that the same way every time: the wait it judges is the named one plus a jitter it draws,
 * so a 429 naming no wait, or a second, was sent again on one draw and refused on another. So a
 * 429 comes back at once, whatever wait it names, carrying it.
 *
 * Which statuses the client repeats is the contract's rule, not a caller's, so the one rule that
 * holds for the 429 holds for the rest. A 504 comes after the preview has run its whole server
 * budget, and the same file asks the same work of it again: sent again by the client it is
 * minutes of a pending preview before the same refusal. A 502, a 503 or a dropped connection
 * comes back too, and the reader asks again with one pick, where a repeat the client chose would
 * be another count against the allowance. The key the client draws for the call is its own, so
 * no attempt of it can meet the key still in use.
 */
const PREVIEW_MAX_RETRIES = 0;

/**
 * PreviewImportInput is the input previewItineraryImport accepts: the live File handle a human
 * picked (an agent cannot supply one), the file format it is read as, the activity the import is
 * for, the segmentation granularity, the optional owning organization, and the signal that ends
 * the request. The `organizationId` previews the import against a chosen owner (the server
 * defaults to the caller's organization when it is omitted); it rides through so the preview
 * reflects the visibility/ownership the eventual confirm will use. An itinerary is imported from
 * a file the caller uploads, never fetched from another service, so the one encoding is
 * multipart/form-data.
 */
export interface PreviewImportInput {
  activityId?: string | null | undefined;
  file: File;
  granularity?: ImportGranularity | undefined;
  organizationId?: string | null | undefined;
  provider: ImportProvider;
  /**
   * Ends the request once aborted, wherever it is: a preview nothing will read is told to stop
   * rather than left to finish. The call then rejects with the signal's own reason, and is not
   * sent again.
   */
  signal?: AbortSignal | undefined;
}

/**
 * buildPreviewFormData assembles the multipart body of a preview: the binary file, the format
 * slug, and the optional activity, owning organization and granularity. Optional fields are
 * appended only when present so the server reads its own defaults (auto granularity, auth-org
 * owner) for an omitted field rather than an empty string.
 */
const buildPreviewFormData = (input: PreviewImportInput): FormData => {
  const body = new FormData();
  body.append("file", input.file);
  body.append("provider", input.provider);
  if (input.activityId) {
    body.append("activity_id", input.activityId);
  }

  if (input.organizationId) {
    body.append("organization_id", input.organizationId);
  }

  if (input.granularity) {
    body.append("granularity", input.granularity);
  }

  return body;
};

/**
 * previewItineraryImport previews an itinerary import without persisting anything: the server
 * parses the uploaded file into a reviewable draft (proposed segments with candidate modes + a
 * recommendation, proposed waypoints, a best-effort name, the activity, and any non-fatal
 * warnings). It POSTs multipart/form-data (fetch sets the boundary). The response body is
 * Zod-parsed into ItineraryImportPreview rather than blind-cast, because the user must trust the
 * warnings/fallbacks it carries; a non-2xx response throws.
 *
 * It is sent under the input's `signal`, and once ({@link PREVIEW_MAX_RETRIES}): a refusal throws
 * at once, a 429 carrying the wait it named.
 */
export const previewItineraryImport = async (
  client: Mountaya,
  input: PreviewImportInput,
): Promise<ItineraryImportPreview> => {
  const envelope = await client.studio.itineraries.postItineraryPreview(
    { body: buildPreviewFormData(input) },
    { retry: { maxRetries: PREVIEW_MAX_RETRIES }, signal: input.signal },
  );

  return importPreviewResponseSchema.parse(envelope).data;
};

/** The members an import's confirm declares. */
const importConfirmFields: DeclaredFields<ItineraryImportConfirmParams> = {
  activity_id: true,
  description: true,
  is_private: true,
  name: true,
  organization_id: true,
  segments: true,
  waypoints: true,
};

/** The members a segment of an import's confirm declares. */
const importSegmentFields: DeclaredFields<ItineraryImportConfirmSegment> = {
  color: true,
  geojson: true,
  mode: true,
  name: true,
  speed: true,
};

/** The members a waypoint of an import's confirm declares. */
const importWaypointFields: DeclaredFields<ItineraryImportConfirmWaypoint> = {
  description: true,
  geojson: true,
  icon: true,
  mode: true,
  name: true,
};

/**
 * confirmItineraryImport persists a reviewed import draft into a real itinerary:
 * it POSTs the finalized ItineraryImportConfirmParams (name, privacy, activity,
 * the chosen-mode segments, and the waypoints) as JSON. The server recomputes
 * every metric server-side from the geometry, so the params carry only the
 * defining geometry per entity. It returns the created ItineraryWithDetails the
 * server echoes (read as the client types it, with no assertion here; the client decodes the
 * instants the contract declares, and withItineraryAnalysis normalizes each
 * segment's analysis arrays) so a caller sets it active without a refetch; a non-2xx response
 * throws (a 409 is the name-conflict the confirm surface surfaces).
 *
 * A confirm the API made and cannot answer again is never sent again: it resolves to the
 * itinerary its first answer's `Location` names, read again, or to null where that answer named
 * none or the read fails. Null is an itinerary that was saved and that the caller cannot name,
 * so it reads its itinerary listings again rather than importing it a second time.
 */
export const confirmItineraryImport = async (
  client: Mountaya,
  input: ItineraryImportConfirmParams,
): Promise<ItineraryWithDetails | null> =>
  reconcileMadeWrite<ItineraryWithDetails | null>(
    async () => {
      // The draft the confirm is built from holds entities of its own making, so each one is cut
      // to the members the body declares, the segments and the waypoints as much as the import.
      const envelope = await client.studio.itineraries.postItineraryImport({
        body: {
          ...declaredBody(input, importConfirmFields),
          segments: input.segments.map((segment) => declaredBody(segment, importSegmentFields)),
          waypoints: input.waypoints.map((waypoint) =>
            declaredBody(waypoint, importWaypointFields),
          ),
        },
      });

      return withItineraryAnalysis(envelope.data);
    },
    async (answer) => {
      const itineraryId = createdIdOf(answer);
      if (itineraryId === undefined) {
        return null;
      }

      try {
        return await fetchItineraryRecord(client, itineraryId);
      } catch {
        // The itinerary was made. A read of it that fails says nothing of the import, and
        // reported as its failure it would import the itinerary a second time.
        return null;
      }
    },
  );
