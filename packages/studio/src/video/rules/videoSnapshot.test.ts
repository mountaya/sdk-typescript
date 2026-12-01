import { expect, test } from "vite-plus/test";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { type FakeStudioCache, fakeStudioCache } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createStaticViewer } from "../../viewer/rules/viewer.js";
import type { VideoExport } from "../stores/videoExport.js";
import { buildVideoSnapshot } from "./videoSnapshot.js";

/**
 * makeCtx assembles a render-free StudioToolContext over the studio's real stores: the UI
 * store is the single read surface buildVideoSnapshot consumes, so seeding it via the public
 * setters drives every branch.
 */
const makeCtx = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: createStaticViewer(),
});

/**
 * openWizardState is a minimal open-wizard VideoExport: the smart-mode plan, an
 * idle status, the format step, and no narrowing segment. The director snapshot
 * reads the plan and the segment focus off this state.
 */
const openWizardState = (segmentId: string | null = null): VideoExport => ({
  itineraryId: "itin-1",
  plan: {
    mode: "smart",
    output: {
      aspect: "16:9",
      format: "mp4",
      fps: 30,
      preset: "widescreen",
      quality: "high",
      resolution: "1080p",
    },
    shots: [],
    targetDurationMs: 20_000,
    version: 1,
  },
  route: null,
  segmentId,
  status: { kind: "idle" },
  step: "format",
});

/**
 * cachedCtx is a context whose studio holds a cache, as one that persists does: the director's
 * summary is read from it when the editor does not hold the wizard's itinerary.
 */
const cachedCtx = (): { cache: FakeStudioCache; ctx: StudioToolContext } => {
  const cache = fakeStudioCache();
  const client = fakeStudioClient();

  return {
    cache,
    ctx: { ...makeCtx(), api: { cache, client, persistence: restStudioPersistence(client) } },
  };
};

test("returns null when the wizard is closed", () => {
  // No open wizard means no plan to seed a run with, so the provider falls back
  // to a contextless start rather than an empty object.
  const ctx = makeCtx();

  expect(buildVideoSnapshot(ctx)).toBeNull();
});

test("carries the current Camera Plan and segment focus from the open wizard", () => {
  // The director starts knowing the plan it is about to edit and which segment
  // (if any) the wizard scoped the flight to.
  const ctx = makeCtx();
  ctx.ui.getState().setVideoExport(openWizardState("seg-b"));

  const snapshot = buildVideoSnapshot(ctx);

  expect(snapshot?.plan.mode).toBe("smart");
  expect(snapshot?.plan.targetDurationMs).toBe(20_000);
  expect(snapshot?.segmentId).toBe("seg-b");
});

test("summarizes the active itinerary with its segment and waypoint counts", () => {
  // The director composes a flight over the route, so it needs the route's rough
  // shape (how many segments and waypoints), not the full per-segment geometry.
  const ctx = makeCtx();
  const itinerary = makeItinerary();
  ctx.ui.getState().setActiveItinerary(itinerary);
  ctx.ui.getState().setVideoExport(openWizardState());

  const snapshot = buildVideoSnapshot(ctx);

  expect(snapshot?.itinerary).toMatchObject({
    id: itinerary.id,
    name: itinerary.name,
    segmentCount: itinerary.segments.length,
    waypointCount: itinerary.waypoints.length,
  });
});

test("never summarizes an itinerary other than the one the wizard exports", () => {
  // The wizard is opened from a list row, for an itinerary that need not be the one the editor
  // holds. The editor's itinerary is not the route the director is about to fly, so the run is
  // told the wizard's id and nothing of the editor's name or counts.
  const ctx = makeCtx();
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), id: "itin-open-in-the-editor" });
  ctx.ui.getState().setVideoExport(openWizardState());

  const snapshot = buildVideoSnapshot(ctx);

  expect(snapshot?.itinerary).toEqual({ id: "itin-1" });
  expect(snapshot?.plan.mode).toBe("smart");
});

test("tells a run the id alone when nothing the studio holds describes the wizard's itinerary", () => {
  const { ctx } = cachedCtx();
  ctx.ui.getState().setVideoExport(openWizardState());

  expect(buildVideoSnapshot(ctx)?.itinerary).toEqual({ id: "itin-1" });
  // A studio with no cache at all answers the same.
  const bare = makeCtx();
  bare.ui.getState().setVideoExport(openWizardState());
  expect(buildVideoSnapshot(bare)?.itinerary).toEqual({ id: "itin-1" });
});

test.each([
  ["the published detail the wizard loads", { surface: "published" }],
  ["the draft detail", {}],
] as const)("summarizes a wizard opened from a list row from %s in the cache", (_case, surface) => {
  // No itinerary is open in the editor: the wizard was opened from a row of the listing.
  const { cache, ctx } = cachedCtx();
  cache.seed(
    { id: "itin-1", kind: "itinerary", ...surface },
    { ...makeItinerary(), name: "Haute Route" },
  );
  ctx.ui.getState().setVideoExport(openWizardState());

  expect(buildVideoSnapshot(ctx)?.itinerary).toEqual({
    id: "itin-1",
    name: "Haute Route",
    segmentCount: 2,
    waypointCount: 2,
  });
});

test("reads the published detail ahead of the editor's draft, since it is the route the flight records", () => {
  const { cache, ctx } = cachedCtx();
  const draft = makeItinerary();
  cache.seed(
    { id: "itin-1", kind: "itinerary", surface: "published" },
    { ...draft, name: "Published name", segments: draft.segments.slice(0, 1) },
  );
  ctx.ui.getState().setActiveItinerary({ ...draft, name: "Draft name" });
  ctx.ui.getState().setVideoExport(openWizardState());

  expect(buildVideoSnapshot(ctx)?.itinerary).toMatchObject({
    name: "Published name",
    segmentCount: 1,
  });
});

test("tells the id alone for a cache entry that holds no summary to read", () => {
  // A cache holds what its writer put there. An entry with no name is described by nothing.
  const { cache, ctx } = cachedCtx();
  cache.seed({ id: "itin-1", kind: "itinerary", surface: "published" }, { id: "itin-1" });
  ctx.ui.getState().setVideoExport(openWizardState());

  expect(buildVideoSnapshot(ctx)?.itinerary).toEqual({ id: "itin-1" });
});

test("produces a snapshot that satisfies the snapshot schema boundary", () => {
  // buildVideoSnapshot validates its output with videoSnapshotSchema.parse, so a
  // returned value is already a well-formed snapshot the run context accepts.
  const ctx = makeCtx();
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setVideoExport(openWizardState());

  const snapshot = buildVideoSnapshot(ctx);

  expect(snapshot).not.toBeNull();
  expect(snapshot?.plan.output.resolution).toBe("1080p");
});
