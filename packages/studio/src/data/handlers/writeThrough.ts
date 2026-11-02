import type { ItineraryWithDetails } from "@mountaya/client";

import { failureFromThrown } from "../../bus/rules/handlerErrors.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { isOlderItinerary } from "../../segments/rules/itineraryEcho.js";
import type { StudioApi, StudioToolContext } from "../../viewer/rules/context.js";
import { refuseUngrantedItinerary } from "../../viewer/rules/ownership.js";
import {
  isAnswerUnavailable,
  isKeyInUse,
  isRevisionConflict,
  isSegmentDeleteNotEdge,
} from "../rules/restErrors.js";

/**
 * WriteThroughOptions describe one optimistic write against the active itinerary.
 * itineraryId scopes the query-cache eviction (its detail key) so the
 * StudioProvider's useItinerary refetch reconciles the active slot with the
 * persisted truth. optimistic applies the local patch the user sees immediately
 * (append a segment, recolor, drop a waypoint) before the request resolves; pass
 * a no-op for a write whose result only the refetch can show (a geometry edit
 * cascades to neighbours server-side, so it patches no neighbour optimistically).
 * persist runs the mutation against the resolved api seam (passed in so the
 * caller needs no null check, since writeThrough has already proved it present) and
 * resolves the value the success summary describes (or void). summary renders that
 * value into the human/LLM-readable success line. conflictSummary, when present,
 * is surfaced on a lost-revision conflict instead of the generic conflict message:
 * the caller names the operation that lost the race.
 */
interface WriteThroughOptions<T> {
  conflictSummary?: string | undefined;
  itineraryId: string;
  optimistic: () => void;
  persist: (api: StudioApi) => Promise<T>;
  /**
   * skipTileRefresh suppresses the post-persist itinerary tile bust. A geometry
   * edit-commit sets it because the bust must run AFTER the edit engine tears
   * down: the dual-render is active mid-commit and MapLibre does not repaint the
   * just-saved geometry at the current zoom while the edit styling is applied
   * (the same bust runs fine once the map is idle, and the editCommit tool fires it
   * after endSegmentEdit/endWaypointEdit). Other writes (recolor, delete, speed)
   * run while the map is idle, so they leave it unset and refresh here.
   */
  skipTileRefresh?: boolean | undefined;
  summary: (value: T) => string;
}

/** An itinerary entity a write can patch, by the id it keeps across the patch. */
interface Identified {
  readonly id: string;
}

/**
 * rollBackFields answers `now` with each field the patch changed, and nothing has changed since,
 * back at its `before` value, or absent where `before` lacks it; `now` itself when no field is.
 */
const rollBackFields = <R extends object>(before: R, after: R, now: R): R => {
  let restored: R | undefined;

  // The assertion holds because `before` and `after` are both R by the signature, so each key
  // they enumerate indexes an R. Object.keys is typed string[] and cannot say so.
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof R>) {
    if (Object.is(after[key], before[key]) || !Object.is(now[key], after[key])) {
      continue;
    }
    restored ??= { ...now };
    if (Object.hasOwn(before, key)) {
      restored[key] = before[key];
    } else {
      Reflect.deleteProperty(restored, key);
    }
  }

  return restored ?? now;
};

/**
 * rollBackEntities undoes one write's patch on a list of entities and keeps every change made
 * since, for the reason {@link rollBack} gives. It answers `now` itself when it keeps every entity
 * as it stands and puts none back.
 */
const rollBackEntities = <E extends Identified>(
  before: readonly E[],
  after: readonly E[],
  now: E[],
): E[] => {
  const originals = new Map(before.map((entity) => [entity.id, entity]));
  const patched = new Map(after.map((entity) => [entity.id, entity]));
  const present = new Set(now.map((entity) => entity.id));
  const entities: E[] = [];

  for (const entity of now) {
    const original = originals.get(entity.id);
    const patch = patched.get(entity.id);
    if (patch === undefined || patch === original) {
      // Not the patch's: untouched by it, or added since.
      entities.push(entity);
    } else if (original === undefined) {
      // The patch created this one: gone again, unless something has touched it since.
      if (patch !== entity) {
        entities.push(entity);
      }
    } else {
      entities.push(patch === entity ? original : rollBackFields(original, patch, entity));
    }
  }

  // An entity the patch removed, and nothing has brought back since, returns where it stood.
  for (const [index, original] of before.entries()) {
    if (!patched.has(original.id) && !present.has(original.id)) {
      entities.splice(Math.min(index, entities.length), 0, original);
    }
  }

  const kept =
    entities.length === now.length && entities.every((entity, index) => entity === now[index]);

  return kept ? now : entities;
};

/**
 * rollBack undoes one write's optimistic patch on the active itinerary as the store holds it
 * now, and keeps every change made since.
 *
 * `before` and `after` are the active itinerary either side of the patch, and `now` is what the
 * store holds when the write fails. Store updates are immutable, so whatever the patch did not
 * touch keeps its identity across the patch, and whatever nothing has touched since is the same
 * value in `now`. Each field the patch changed, on the itinerary or on one of its segments,
 * waypoints or groups, goes back to its `before` value only while `now` still holds the patched
 * value, so a concurrent write that succeeded, or a collaborator's change mirrored in from the
 * change feed, stands, on the entity the patch touched as much as on any other. An entity the
 * patch added goes, and one it removed returns, unless a later change touched it. When `now` is
 * still `after`, the answer is `before` exactly. When the reader has moved to another itinerary
 * or closed it, nothing of the patch is on screen and `now` stands. When later changes replaced
 * everything the patch set, or the patch set nothing, the answer is `now` itself, so the store
 * never re-seats an equal copy of what it holds.
 */
const rollBack = (
  before: ItineraryWithDetails | null,
  after: ItineraryWithDetails | null,
  now: ItineraryWithDetails | null,
): ItineraryWithDetails | null => {
  if (now === after) {
    return before;
  }

  if (
    before === null ||
    after === null ||
    now === null ||
    now.id !== after.id ||
    before.id !== after.id
  ) {
    return now;
  }

  // The lists are rolled back entity by entity, so their own entries override the field rule's.
  const fields = rollBackFields(before, after, now);
  const groups = rollBackEntities(before.groups, after.groups, now.groups);
  const segments = rollBackEntities(before.segments, after.segments, now.segments);
  const waypoints = rollBackEntities(before.waypoints, after.waypoints, now.waypoints);
  if (
    fields === now &&
    groups === now.groups &&
    segments === now.segments &&
    waypoints === now.waypoints
  ) {
    return now;
  }

  return { ...fields, groups, segments, waypoints };
};

/**
 * settled runs one step of the reconciliation that follows a landed write, and waits for it
 * whatever it does.
 *
 * A step reaches a seam a host wrote (the cache, the persistence's read, the map). A cache
 * whose eviction refetches and fails, a read that rejects and a map whose style is reloading
 * each fail a step, and none of them says anything about the write, which is saved. So the
 * failure ends here: reported, it would read as a failed write and roll back a patch that is
 * true. The view keeps its optimistic patch, and the seam that failed has its own way to say
 * so to its host.
 */
const settled = async (step: () => unknown): Promise<void> => {
  try {
    await step();
  } catch {
    // The edit is saved. Reconciling the view is the part that did not happen.
  }
};

/** What {@link failedWrite} reads of the write that failed. */
interface FailedWrite {
  /** The active itinerary once the optimistic patch was applied. */
  readonly after: ItineraryWithDetails | null;
  /** The active itinerary before the optimistic patch. */
  readonly before: ItineraryWithDetails | null;
  /** What the write's request failed with. */
  readonly error: unknown;
  /** The cache entry the write's itinerary is held under. */
  readonly itinerary: { readonly id: string; readonly kind: "itinerary" };
}

/**
 * failedWrite answers a write whose request failed and did not make the write: it undoes the
 * write's patch and nothing else, then answers the two failures the studio classifies itself
 * and re-throws every other for the bus to classify, once the rollback is done.
 *
 * A lost revision reads the itinerary again and answers a conflict; a delete the chain's shape
 * forbids reads it again and answers its own refusal. See {@link writeThrough}.
 */
const failedWrite = async <T>(
  { api, ui }: Pick<StudioToolContext, "ui"> & { readonly api: StudioApi },
  options: WriteThroughOptions<T>,
  { after, before, error, itinerary }: FailedWrite,
): Promise<ToolResult<undefined>> => {
  // Undo this write's patch and nothing else.
  const now = ui.getState().activeItinerary;
  const restored = rollBack(before, after, now);
  if (restored !== now) {
    ui.getState().setActiveItinerary(restored);
  }

  if (isRevisionConflict(error)) {
    // The revision the edit was built on is stale; the local copy can no longer
    // be trusted, so refetch the persisted truth before surfacing the conflict. The
    // conflict is the answer whatever the eviction does.
    await settled(() => api.cache.invalidate(itinerary));

    return {
      code: "conflict",
      error:
        options.conflictSummary ??
        "The itinerary changed since this edit started. Reloaded the latest version.",
      ok: false,
    };
  }

  if (isSegmentDeleteNotEdge(error)) {
    // The chain the edit was built on is not the itinerary's: the API holds an interior
    // segment where the editor offered an end. Read it again, as a conflict is, and tell the
    // person. Classified here rather than re-thrown, because a host's bus may not carry the
    // studio's recognizers, and without them a chain-shape refusal would read as `internal`.
    // The classifier carries the refusal's own `detail`, as the bus's does for any domain error.
    await settled(() => api.cache.invalidate(itinerary));

    return failureFromThrown(error);
  }

  // The rollback is done; the classification is the bus's. See writeThrough's header.
  throw error;
};

/**
 * writeThrough is the single optimistic-write mechanism every mutating
 * itinerary tool builds on. It holds the active itinerary either side of the
 * caller's optimistic patch, which shows the change instantly, awaits the
 * REST mutation, then on success evicts the itinerary's detail query, so the
 * StudioProvider's useItinerary refetch re-mirrors the persisted itinerary
 * into the active slot, reconciling any server-side cascade (a geometry edit
 * re-routes the edited segment's neighbours, so the optimistic patch only
 * ever touches the edited feature and the refetch fills in the rest).
 *
 * A write is failed by its request alone. Once the request has answered, the eviction, the
 * read-back, the tile refresh and the caller's summary run outside the rollback: a seam that
 * throws there leaves the result ok and the patch on screen (see {@link settled}), and a
 * summary that throws is replaced by a plain one.
 *
 * On failure it undoes its own patch and nothing else, field by field (see
 * {@link rollBack}): each field the patch set goes back unless a later change
 * replaced it, so a concurrent write that succeeded, or a collaborator's
 * change that arrived meanwhile, stands. A lost-revision conflict then still
 * evicts the cache (the stale revision must be replaced by a refetch) and
 * answers a conflict failure, and a not-an-edge segment delete answers its
 * own message, with the server's sentence as its detail. Anything else it
 * RE-THROWS, once the rollback is done.
 *
 * Two failures answer the write's `Idempotency-Key` rather than the write, and neither is a
 * write that failed, so neither is rolled back. One says the write was made and its answer
 * cannot be given again: it is reconciled as a landed write, read again, and answered `ok`. The
 * other says the write's first request is still running, past the client's own repeats under
 * the same key: the itinerary is read again and the failure re-thrown, which the bus answers as a
 * conflict tagged as a write still being made, never as a taken name. Taking either for a failed
 * write would undo a write the API holds, and a caller that repeated it would make it twice.
 *
 * Classifying a throw can need the host's own recognizers (a domain error
 * the host throws is a fact only the host knows), and the bus is where those
 * live. Its dispatch boundary catches, classifies and returns the same
 * structured failure, so a caller still never faces a rejection; doing it
 * here as well would mean either a second copy of the recognizer list or a
 * classification made without it. ctx is the first positional parameter. The
 * api seam must be wired: a render-free context returns a failure rather than
 * dropping the write.
 *
 * A write on the open itinerary from a reader who holds no write grant on it is refused with
 * `forbidden` before the patch or the request ({@link refuseUngrantedItinerary}).
 *
 * It answers a summary and no data, so its result is the answer of a verb that states no data.
 * A verb that states data builds its own answer from this one.
 */
export const writeThrough = async <T>(
  ctx: StudioToolContext,
  options: WriteThroughOptions<T>,
): Promise<ToolResult<undefined>> => {
  if (!ctx.api) {
    return { code: "no-api", error: "write-through: no persistence seam", ok: false };
  }

  // A reader who may not edit the open itinerary is refused before the patch shows and before
  // anything is sent, as the API would refuse the write.
  const ungranted = refuseUngrantedItinerary(ctx, options.itineraryId);
  if (ungranted) {
    return ungranted;
  }

  const { api, ui } = ctx;
  const itinerary = { id: options.itineraryId, kind: "itinerary" } as const;

  // Hold the active itinerary either side of the patch: store updates are immutable,
  // so the two references are what rollBack compares the store against on a failed
  // write. The selection is left untouched, since the patch never moves it.
  const before = ui.getState().activeItinerary;
  options.optimistic();
  const after = ui.getState().activeItinerary;

  // What the write answered, held apart from whether it landed: a write the API made may have no
  // answer to give again.
  let answer: { readonly value: T } | undefined;
  try {
    answer = { value: await options.persist(api) };
  } catch (error) {
    if (isKeyInUse(error)) {
      // The first request with the write's key is still running, and may yet make the write, so
      // nothing is undone: the itinerary is read again, and the refusal is the bus's to classify,
      // a conflict tagged as a write still being made, which asks for a read rather than the
      // write again under a new key.
      await settled(() => api.cache.invalidate(itinerary));

      throw error;
    }

    if (!isAnswerUnavailable(error)) {
      return await failedWrite({ api, ui }, options, { after, before, error, itinerary });
    }

    // The write was made, and the API cannot give its answer again. Nothing is undone, and the
    // reconciliation below reads the itinerary as the write left it.
  }

  // The write has landed. Everything below reconciles the view with it, and none of it can
  // turn a saved edit into a reported failure or roll its patch back: each step is settled by
  // itself (see `settled`).

  // Evict the detail query so the StudioProvider refetch reconciles the
  // active slot with the persisted itinerary (including any neighbour cascade).
  await settled(() => api.cache.invalidate(itinerary));

  /*
   * An untiled seam reconciles ITSELF, because the refetch the eviction above counts on is
   * not going to happen.
   *
   * The eviction is only half a reconciliation: it makes a query stale, and something else
   * (`useStudioItinerary`, keyed on an `itineraryId` the host passed) has to re-read and mirror
   * the result into the active slot. Several writes depend on that and patch nothing
   * optimistically, `segment.editCommit` among them, because a geometry commit cascades to its
   * neighbours server-side and a caller cannot guess the cascade. A studio with no `itineraryId`
   * never re-reads, so on a local seam the write landed in storage and the rail kept showing the
   * itinerary as it was before it: measured, a committed segment was in `localStorage` and
   * absent from the segment list, the profile and the map at once.
   *
   * Reading it back from the SAME seam closes that, and only for a seam that says it is not in
   * the tiles: a remote one keeps exactly the behaviour it had, refetch and all. Best-effort,
   * because the write has already succeeded: a read that fails must not turn a landed edit into
   * a reported failure, and the surface still has its optimistic patch either way.
   */
  if (!api.persistence.tiled) {
    await settled(async () => {
      const persisted = await api.persistence.fetchItineraryRecord(options.itineraryId);
      const view = ui.getState().activeItinerary;
      // Only onto the same itinerary, and never over a newer one: a later write's
      // read-back may have landed first.
      if (view?.id === persisted.id && !isOlderItinerary(persisted, view)) {
        ui.getState().setActiveItinerary(persisted);
      }
    });
  }

  // Tell MapLibre to refetch the itinerary vector tiles in place so the
  // persisted geometry shows at the current zoom without a pan or a zoom-
  // change to evict the cache. Render-free contexts (no map mounted, no
  // itinerary tiles attached) treat this as a no-op. A geometry edit-commit
  // skips it here (skipTileRefresh) and refreshes after the edit engine tears
  // down: a bust fired mid-edit does not repaint the saved geometry at the
  // current zoom.
  if (!options.skipTileRefresh) {
    await settled(() => ctx.map?.refreshItineraryTiles());
  }

  const saved = `Saved the change to itinerary ${options.itineraryId}.`;
  if (answer === undefined) {
    // The write was made and its answer is not there to describe: the summary says what is
    // known, and the itinerary read again shows the rest.
    return {
      ok: true,
      summary: `${saved} Its answer could not be given again, so it was read again.`,
    };
  }

  try {
    return { ok: true, summary: options.summary(answer.value) };
  } catch {
    // The caller's summary read something the answer did not hold. The edit is saved all the
    // same, so the result says that much in words of its own.
    return { ok: true, summary: saved };
  }
};
