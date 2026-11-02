/**
 * Real-time collaboration: presence, soft-locks, and the frames that mirror a peer's work.
 *
 * One namespace per module, assembled in `studioToolContracts` (`bus/contracts/studioTools.ts`).
 * The split is not filing: a namespace is the unit a consumer adopts and the unit a reviewer
 * reads, and a single table of every verb in the studio is neither.
 *
 * This is the RECEIVE side, and reading it as anything else is the way to get it wrong. Each
 * verb reconciles the local studio with something that ALREADY happened elsewhere (a peer
 * joined, took a lock, selected a segment, saved a change), so none of them initiates a write. What
 * announces a local edit to the other side is the transport's business, not a tool's.
 *
 * That is also why every verb is `authenticated` rather than `editor`, and the weakness is the
 * decision rather than an oversight: a member who may view and not edit still has to see who
 * else is in the document. Gating these on the edit capability would leave a read-only reader
 * looking at a picture that stopped updating.
 *
 * `resource` rides nearly every input because a studio can hold more than one editor session at
 * a time and a frame belongs to exactly one of them. The two SNAPSHOT verbs
 * (`presence.snapshot`, `lock.snapshot`) then REPLACE that resource's set rather than merging
 * into it, which is what lets a badge whose holder departed uncleanly clear itself on the next
 * one instead of outliving the session that raised it.
 */

import type { Polygon } from "geojson";
import * as z from "zod";

import type { CollabChangeAction, CollabChangeKind } from "@mountaya/client";
import type { ItinerarySegment } from "@mountaya/elements/data";

import { emptyInput, toolNoDataSchema } from "../../bus/contracts/shared.js";
import { itinerarySelectionSchema } from "../../itinerary/stores/itinerary.js";
import { tileRevisionSchema } from "../../layers/contracts/itinerary.js";
import {
  collabLockEntrySchema,
  collabLockKindSchema,
  collabPresencePeerSchema,
  collabResourceSchema,
} from "../stores/collab.js";

/**
 * scopedEntityInput is the entity a lock or a live draft is keyed on, inside the session it
 * belongs to.
 *
 * The two families share one shape on purpose: a lock and a draft on the same segment name the
 * same slot, so a holder that releases one and clears the other is speaking about one thing.
 * `resource` is what keeps that slot inside its own session: the same segment id can be under
 * edit in a second editor a viewer also has open.
 */
const scopedEntityInput = z.object({
  id: z.string(),
  kind: collabLockKindSchema,
  resource: collabResourceSchema,
});

/**
 * bustTokenSchema is the change frame's stream id, used as the vector-tile cache-bust token.
 *
 * The stream id rather than the entity's revision number, and the difference is load-bearing:
 * two entities can land the same revision, which would reuse a tile URL and skip the refetch
 * that the change was supposed to cause. A stream id is unique per change across the whole
 * itinerary, so every peer converges on one deterministic fresh read. It IS the `revision` query
 * parameter the tiles are requested with, so it reads that parameter's one declaration, and it is
 * optional because a frame that carried none degrades to a wall-clock bust.
 */
const bustTokenSchema = tileRevisionSchema;

/**
 * collabChangeActions is every action a change frame reports, each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `CollabChangeAction` in both directions: an
 * action the contract adds leaves a missing key, and one it does not declare is an excess
 * property, so a frame the server sends is never refused by a list that fell behind it.
 */
const collabChangeActions = {
  created: "created",
  updated: "updated",
  deleted: "deleted",
} as const satisfies { [K in CollabChangeAction]: K };

/**
 * collabChangeKinds is every entity kind a change frame names, each keyed by itself and tied to
 * the generated `CollabChangeKind` in both directions for the reason {@link collabChangeActions}
 * gives.
 */
const collabChangeKinds = {
  itinerary: "itinerary",
  segment: "segment",
  waypoint: "waypoint",
  zone: "zone",
  collection: "collection",
} as const satisfies { [K in CollabChangeKind]: K };

/**
 * isRelayedDraftSegment shape-gates the segment projection a peer draft frame relays.
 *
 * It confirms the two fields the draft consumers key on: a non-empty string `id`, and a
 * `geojson` that, when carried, is an object or null, never a primitive. Deliberately
 * shallow: a live draft frame arrives roughly every 60ms off the wire, so re-parsing the whole
 * segment per frame would be wasted work, and each consumer re-checks the geometry it reads.
 */
const isRelayedDraftSegment = (value: unknown): boolean => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const id: unknown = "id" in value ? value.id : undefined;
  if (typeof id !== "string" || id.length === 0) {
    return false;
  }

  const geojson: unknown = "geojson" in value ? value.geojson : undefined;

  return geojson === undefined || geojson === null || typeof geojson === "object";
};

/**
 * isRelayedDraftZone shape-gates the drawn geometry a peer ZONE draft frame relays.
 *
 * It confirms the two fields the zone ghost keys on: a `type` of "Polygon" (the shape every
 * zone mode draws) and a `coordinates` array. Shallow for the same reason
 * {@link isRelayedDraftSegment} is: the map re-reads the coordinates it renders rather than
 * paying a deep parse per frame.
 */
const isRelayedDraftZone = (value: unknown): boolean => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  return (
    "type" in value &&
    value.type === "Polygon" &&
    "coordinates" in value &&
    Array.isArray(value.coordinates)
  );
};

/** Every `studio.collab` verb a consumer can drive, keyed by the name the bus dispatches. */
export const collabToolContracts = {
  "studio.collab.change.apply": {
    capability: "authenticated",
    description:
      "Reconcile a persisted change a collaborator made (an itinerary, segment, waypoint, zone, or collection created/updated/deleted): evict the affected server-state cache and, when the change hit the open itinerary, refetch its vector tiles keyed to the change's bust token.",
    // `itineraryId` is the OWNING itinerary, which is why it is nullable rather than absent for
    // an itinerary-level change: there the change's own `id` IS the itinerary, and a zone or a
    // collection hangs off an organization instead.
    input: z.object({
      action: z.enum(collabChangeActions),
      bustToken: bustTokenSchema.optional(),
      id: z.string(),
      itineraryId: z.string().nullable(),
      kind: z.enum(collabChangeKinds),
    }),
    output: toolNoDataSchema,
  },
  "studio.collab.list.apply": {
    capability: "authenticated",
    description:
      "Refetch every itineraries listing after a collaborator created or deleted an itinerary, so the sidenav reflects the new set.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.collab.lock.clear": {
    capability: "authenticated",
    description: "Release the live lock on an entity a collaborator finished editing.",
    input: scopedEntityInput,
    output: toolNoDataSchema,
  },
  "studio.collab.lock.set": {
    capability: "authenticated",
    description:
      "Mark an entity (a segment, segment group, waypoint, or zone) as being edited by a collaborator so the local UI can show a locked affordance.",
    input: scopedEntityInput.extend({ userId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.collab.lock.snapshot": {
    capability: "authenticated",
    description:
      "Replace the tracked entity locks with the session's authoritative held-lock set (sent on connect or periodically), so a stale locked affordance clears once its holder departs.",
    // Every entry is a PEER lock (the local user's own are filtered out before the frame is
    // sent), so unlike a single lock frame this one is not echo-suppressed.
    input: z.object({
      locks: z.array(collabLockEntrySchema),
      resource: collabResourceSchema,
    }),
    output: toolNoDataSchema,
  },
  "studio.collab.peerDraft.clear": {
    capability: "authenticated",
    description: "Drop the live draft preview on an entity a collaborator finished editing.",
    input: scopedEntityInput,
    output: toolNoDataSchema,
  },
  "studio.collab.peerDraft.set": {
    capability: "authenticated",
    description:
      "Record a collaborator's in-flight edit for live preview, keyed by the edited entity: a segment's live projection or a zone's drawn shape.",
    // The geometry is backend-relayed peer content decoded off the wire, so it is third-party
    // input rather than an in-process value, and it is shape-gated on the fields consumers key
    // on rather than deep-validated, because a draft frame arrives roughly every 60ms. `z.custom`
    // is what keeps the static geometry type while the predicate holds the boundary. Waypoints
    // carry no draw-editable draft geometry, so the union omits them.
    input: z.discriminatedUnion("kind", [
      z.object({
        id: z.string(),
        kind: z.literal("segment"),
        resource: collabResourceSchema,
        segment: z.custom<ItinerarySegment>(isRelayedDraftSegment),
        userId: z.string(),
      }),
      z.object({
        id: z.string(),
        kind: z.literal("zone"),
        resource: collabResourceSchema,
        userId: z.string(),
        zone: z.custom<Polygon>(isRelayedDraftZone),
      }),
    ]),
    output: toolNoDataSchema,
  },
  "studio.collab.peerSelection.set": {
    capability: "authenticated",
    description: "Mirror the entity a collaborator has focused (null clears their focus).",
    input: z.object({
      resource: collabResourceSchema,
      selection: itinerarySelectionSchema.nullable(),
      userId: z.string(),
    }),
    output: toolNoDataSchema,
  },
  "studio.collab.presence.clear": {
    capability: "authenticated",
    description:
      "Stop tracking a collaborator that left the session, dropping their live selection and drafts.",
    input: z.object({ resource: collabResourceSchema, userId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.collab.presence.set": {
    capability: "authenticated",
    description: "Track a collaborator that joined the session (or refresh one already tracked).",
    input: collabPresencePeerSchema.extend({ resource: collabResourceSchema }),
    output: toolNoDataSchema,
  },
  "studio.collab.presence.snapshot": {
    capability: "authenticated",
    description:
      "Replace the tracked collaborators with the session's authoritative connected list (sent on connect or reconnect).",
    input: z.object({
      peers: z.array(collabPresencePeerSchema),
      resource: collabResourceSchema,
    }),
    output: toolNoDataSchema,
  },
  "studio.collab.reset": {
    capability: "authenticated",
    description:
      "Clear the mirrored collaboration state (peers, locks, and drafts) for an editor resource when its collaboration session tears down, so no stale collaborator lingers into the next document.",
    input: z.object({ resource: collabResourceSchema }),
    output: toolNoDataSchema,
  },
} as const;
