import { beforeEach, expect, test, vi } from "vitest";

import { MountayaConflictError } from "@mountaya/client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { hostWriteScope, LAPSED_ORGANIZATION_ID } from "../../../test/editorTestHelpers.js";
import {
  createdItinerary,
  makeApi,
  makeCtx,
  previewFixture,
  trackFile,
} from "../../../test/importTestHelpers.js";
import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { catalogFixture } from "../../../test/suggestTestHelpers.js";
import { studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";

// confirm binds the import adapter at module load, so stub just those fns
// while keeping the real resources the confirm handler
// invalidates/seeds against. vi.hoisted lifts the spies above the hoisted mock
// factory.
const importSpies = vi.hoisted(() => ({
  addItineraryToCollection: vi.fn(async () => undefined),
  confirmItineraryImport: vi.fn(),
  previewItineraryImport: vi.fn(),
}));

vi.mock("../../collections/handlers/restCollections.js", async () => {
  const actual = await vi.importActual<typeof import("../../collections/handlers/collections.js")>(
    "../../collections/handlers/restCollections.js",
  );

  return { ...actual, addItineraryToCollection: importSpies.addItineraryToCollection };
});

vi.mock("./restItineraryImport.js", async () => {
  const actual = await vi.importActual<typeof import("./itineraryImport.js")>(
    "./restItineraryImport.js",
  );

  return {
    ...actual,
    confirmItineraryImport: importSpies.confirmItineraryImport,
    previewItineraryImport: importSpies.previewItineraryImport,
  };
});

beforeEach(() => {
  importSpies.previewItineraryImport.mockReset();
  importSpies.confirmItineraryImport.mockReset();
  importSpies.addItineraryToCollection.mockReset();
  importSpies.addItineraryToCollection.mockResolvedValue(undefined);
});

test("studio.itinerary.import.setName leaves the preview untouched", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  await bus.dispatch(ctx, "studio.itinerary.import.open", {});
  ctx.ui.getState().setImportPreview(previewFixture());

  await bus.dispatch(ctx, "studio.itinerary.import.setName", { name: "Mont Blanc loop" });

  expect(ctx.ui.getState().importSession?.name).toBe("Mont Blanc loop");
  // The name does not change what the preview resolves, so it survives.
  expect(ctx.ui.getState().importSession?.preview).not.toBeNull();
});

test("studio.itinerary.import.setOrganization writes the session and leaves the preview untouched", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setOrganization", {
    organizationId: "org-7",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().importSession?.organizationId).toBe("org-7");
  // The owner does not change what the preview resolves, so the draft survives.
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
});

test("studio.itinerary.import.setCollections writes the session and seeds empty on open", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  // The shell opens with no collections chosen.
  expect(ctx.ui.getState().importSession?.collectionIds).toEqual([]);
  ctx.ui.getState().setImportPreview(previewFixture());

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setCollections", {
    collectionIds: ["col-a", "col-b"],
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().importSession?.collectionIds).toEqual(["col-a", "col-b"]);
  // The collections do not change what the preview resolves, so it survives.
  expect(ctx.ui.getState().importSession?.preview).not.toBeNull();
});

test("studio.itinerary.import.setActivity re-previews from the retained source under the new activity, keeping the upload", async () => {
  // Changing the activity must re-route every segment under the new ORS profile,
  // so it re-runs the preview against the retained file with the NEW activity
  // rather than just recording it. The re-preview rides ctx.bus.
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  ctx.bus = bus;
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  // Land a first preview from a file, then edit the name so the test can prove the
  // name survives the activity change.
  const file = trackFile();
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", { file, provider: "gpx" });
  ctx.ui.getState().setImportName("Annecy loop");
  importSpies.previewItineraryImport.mockClear();

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setActivity", {
    activityId: "hiking-and-trail",
  });

  expect(result.ok).toBe(true);
  // The slug is RESOLVED to its catalog id before anything stores or routes on
  // it: the wire field is activity_id, so storing the slug verbatim would fail
  // later, in a different tool, with "not in the catalog".
  expect(ctx.ui.getState().importSession?.activityId).toBe("act-hike");
  // The preview re-ran against the retained file with the NEW activity.
  expect(importSpies.previewItineraryImport).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ activityId: "act-hike", file }),
  );
  // The draft is reshaped, not erased; the name + file survive.
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
  expect(ctx.ui.getState().importSession?.name).toBe("Annecy loop");
  expect(ctx.ui.getState().importSession?.file).toBe(file);
});

test("studio.itinerary.import.setActivity records the activity without previewing when nothing was submitted yet", async () => {
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  ctx.bus = bus;
  await bus.dispatch(ctx, "studio.itinerary.import.open", {});

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setActivity", {
    activityId: "hiking-and-trail",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().importSession?.activityId).toBe("act-hike");
  // No source was submitted, so there is nothing to re-preview.
  expect(importSpies.previewItineraryImport).not.toHaveBeenCalled();
});

test("studio.itinerary.import.setActivity clearing to null records without previewing even with a retained source", async () => {
  // A null activity has no routing profile, so clearing it just records the choice: it must not
  // preview again even though a source is retained.
  importSpies.previewItineraryImport.mockResolvedValue(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  ctx.bus = bus;
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  importSpies.previewItineraryImport.mockClear();

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setActivity", {
    activityId: null,
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().importSession?.activityId).toBeNull();
  // Null activity → nothing to route under, so no re-preview.
  expect(importSpies.previewItineraryImport).not.toHaveBeenCalled();
});

test("studio.itinerary.import.confirm mirrors the create flow on success", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  importSpies.confirmItineraryImport.mockResolvedValueOnce(createdItinerary());
  const bus = studioToolBus();
  const { api, cache } = makeApi();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ api, map, url });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(result.ok).toBe(true);
  // Activates the created itinerary + clears the selection.
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-imported");
  expect(ctx.ui.getState().selection).toBeNull();
  // An import confirm arms no edit of the itinerary it created.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  // Invalidates every itinerary listing + seeds the detail cache.
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
  expect(cache.written).toEqual([
    {
      key: { id: "itin-imported", kind: "itinerary" },
      value: expect.objectContaining({ id: "itin-imported" }),
    },
  ]);
  // Tears down the import surface + map preview.
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  // Navigates to open the imported itinerary, clearing `creating` (the write
  // seam merges with the current search to preserve map state; no ?importing param).
  expect(url.written).toContainEqual({ creating: undefined, itinerary_id: "itin-imported" });
});

test("studio.itinerary.import.confirm of an itinerary the API made and nothing names closes the session, saved", async () => {
  // The POST's answer could not be given again and named no Location: the itinerary exists, so
  // the session closes as on any commit and is never confirmed again, which would import it twice.
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  importSpies.confirmItineraryImport.mockResolvedValueOnce(null);
  const bus = studioToolBus();
  const { api, cache } = makeApi();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ api, map, url });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");
  await bus.dispatch(ctx, "studio.itinerary.import.setCollections", { collectionIds: ["col-a"] });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(result).toMatchObject({
    data: { failedCollectionIds: ["col-a"], itineraryId: "" },
    ok: true,
  });
  expect(importSpies.confirmItineraryImport).toHaveBeenCalledTimes(1);
  expect(importSpies.addItineraryToCollection).not.toHaveBeenCalled();
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  // Nothing takes the editor or the url, since nothing names the itinerary.
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(url.written).not.toContainEqual(
    expect.objectContaining({ itinerary_id: expect.anything() }),
  );
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
  expect(cache.written).toEqual([]);
  expect(map.setItineraryPreview).toHaveBeenCalledWith(null);
  expect(map.refreshItineraryTiles).toHaveBeenCalled();
});

test("studio.itinerary.import.confirm attaches the session's collections best-effort after the create", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  importSpies.confirmItineraryImport.mockResolvedValueOnce(createdItinerary());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");
  await bus.dispatch(ctx, "studio.itinerary.import.setCollections", {
    collectionIds: ["col-a", "col-b"],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  // The created itinerary is attached to each chosen collection; the result stays
  // ok:true and reports no failed attachments.
  expect(result).toMatchObject({ data: { failedCollectionIds: [] }, ok: true });
  expect(importSpies.addItineraryToCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-a", [
    "itin-imported",
  ]);
  expect(importSpies.addItineraryToCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-b", [
    "itin-imported",
  ]);
});

test("studio.itinerary.import.confirm stays ok:true when a collection attach fails", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  importSpies.confirmItineraryImport.mockResolvedValueOnce(createdItinerary());
  // The attach rejects: a failed attach must not fail the import, only surface in
  // the result data.
  importSpies.addItineraryToCollection.mockRejectedValueOnce(new Error("collection 403"));
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");
  await bus.dispatch(ctx, "studio.itinerary.import.setCollections", { collectionIds: ["col-x"] });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(result).toMatchObject({ data: { failedCollectionIds: ["col-x"] }, ok: true });
  // The import still tears down and opens the itinerary despite the attach failure.
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-imported");
});

test("studio.itinerary.import.confirm answers a name-conflict 409 as a conflict, in the API's own sentence", async () => {
  // A name collision makes the confirm endpoint reject with a 409, raised by the
  // transport as a MountayaConflictError. The handler's catch tags the structured
  // failure with the classified `conflict` code (and leaves the import status in
  // error so the surface can re-prompt) rather than letting the throw escape. The
  // session shows the envelope's sentence, as the preview step does, and the technical
  // line stays on `error` for analytics and the agent.
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  importSpies.confirmItineraryImport.mockRejectedValueOnce(
    new MountayaConflictError("postItineraryImport: 409", 409, [
      { message: "an itinerary with this name already exists" },
    ]),
  );
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(result).toMatchObject({
    code: "conflict",
    detail: "an itinerary with this name already exists",
    error: "postItineraryImport: 409",
    ok: false,
  });
  expect(ctx.ui.getState().importSession?.status).toEqual({
    kind: "error",
    message: "an itinerary with this name already exists",
  });
});

test("studio.itinerary.import.confirm narrates a thrown value that is no Error", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  // A value with no prototype: `String` of it throws, and so does a template literal.
  importSpies.confirmItineraryImport.mockRejectedValueOnce(Object.create(null));
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(result).toMatchObject({
    code: "internal",
    error: "a value that cannot be printed",
    ok: false,
  });
  expect(ctx.ui.getState().importSession?.status).toEqual({
    kind: "error",
    message: "a value that cannot be printed",
  });
});

test("studio.itinerary.import.confirm forwards the session's organization_id to the confirm params", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  importSpies.confirmItineraryImport.mockResolvedValueOnce(createdItinerary());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");
  await bus.dispatch(ctx, "studio.itinerary.import.setOrganization", { organizationId: "org-7" });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(result.ok).toBe(true);
  expect(importSpies.confirmItineraryImport).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ organization_id: "org-7" }),
  );
});

test("studio.itinerary.import.setOrganization refuses an organization whose agreement does not include Map Studio, and keeps the owner the session names", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = { ...makeCtx({ api }), scope: hostWriteScope };
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.setOrganization", { organizationId: "org-7" });

  const result = await bus.dispatch(ctx, "studio.itinerary.import.setOrganization", {
    organizationId: LAPSED_ORGANIZATION_ID,
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(ctx.ui.getState().importSession?.organizationId).toBe("org-7");
});

test("studio.itinerary.import.confirm refuses an owner whose agreement does not include Map Studio before the session is marked", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");
  await bus.dispatch(ctx, "studio.itinerary.import.setOrganization", {
    organizationId: LAPSED_ORGANIZATION_ID,
  });
  // The owner stopped taking an itinerary after the session named it.
  const scoped = { ...ctx, scope: hostWriteScope };
  const before = scoped.ui.getState();

  const result = await bus.dispatch(scoped, "studio.itinerary.import.confirm", {});

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(importSpies.confirmItineraryImport).not.toHaveBeenCalled();
  expect(scoped.ui.getState()).toBe(before);
});

test("studio.itinerary.import.confirm omits organization_id when the session has no owner", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  importSpies.confirmItineraryImport.mockResolvedValueOnce(createdItinerary());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  // No owner chosen (the organization-less default): the confirm params drop the field so
  // the API defaults to the caller's own organization.
  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(result.ok).toBe(true);
  const params = importSpies.confirmItineraryImport.mock.calls[0]?.[1];
  expect(params).not.toHaveProperty("organization_id");
});

test("studio.itinerary.import.confirm refuses with no api seam, no draft, or an invalid name", async () => {
  const bus = studioToolBus();

  // No api seam.
  const noApi = makeCtx({ api: undefined });
  await bus.dispatch(noApi, "studio.itinerary.import.open", {});
  expect((await bus.dispatch(noApi, "studio.itinerary.import.confirm", {})).ok).toBe(false);

  // No draft (a session was opened but never previewed).
  const { api } = makeApi();
  const noDraft = makeCtx({ api });
  await bus.dispatch(noDraft, "studio.itinerary.import.open", {});
  expect((await bus.dispatch(noDraft, "studio.itinerary.import.confirm", {})).ok).toBe(false);

  // A draft + activity but a too-short name.
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const { api: api2 } = makeApi();
  const badName = makeCtx({ api: api2 });
  await bus.dispatch(badName, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(badName, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  badName.ui.getState().setImportName("x");
  const result = await bus.dispatch(badName, "studio.itinerary.import.confirm", {});
  expect(result.ok).toBe(false);
  expect(importSpies.confirmItineraryImport).not.toHaveBeenCalled();
});

test("studio.itinerary.import.confirm refuses a draft whose point of interest lost its name", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  // The preview's "Hut" is a point of interest, which is never unnamed.
  const draft = ctx.ui.getState().importSession?.draft;
  expect(draft).toBeDefined();
  if (draft) {
    ctx.ui.getState().setImportDraft({
      ...draft,
      waypoints: draft.waypoints.map((waypoint) => ({ ...waypoint, name: " " })),
    });
  }

  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  // The studio refuses before the API would, and the draft stays open to be fixed.
  expect(result.ok ? null : result.code).toBe("invalid-input");
  expect(importSpies.confirmItineraryImport).not.toHaveBeenCalled();
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
});

test("studio.itinerary.import.confirm sends an unnamed point without a name", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce({
    ...previewFixture(),
    waypoints: [
      { geojson: { coordinates: [5, 5], type: "Point" }, icon: "droplet", mode: "point" },
    ],
  });
  importSpies.confirmItineraryImport.mockResolvedValueOnce(createdItinerary());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  // A point may be unnamed, so the confirm goes through, and the point keeps its icon.
  expect(result.ok).toBe(true);
  // What the spy was handed is read as it arrived, and its waypoints are held as a whole list.
  const params: unknown = importSpies.confirmItineraryImport.mock.calls[0]?.[1];
  expect(params).toHaveProperty("waypoints", [
    { geojson: { coordinates: [5, 5], type: "Point" }, icon: "droplet", mode: "point" },
  ]);
});

test("studio.itinerary.waypoint.create over a staged import joins the draft, unsaved, and the confirm sends it", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  importSpies.confirmItineraryImport.mockResolvedValueOnce(createdItinerary());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  const created = await bus.dispatch(ctx, "studio.itinerary.waypoint.create", {
    color: "#2196f3",
    icon: "droplet",
    itineraryId: "itin-1",
    lngLat: [6.5, 45.5],
    mode: "point",
    name: "Spring",
  });

  expect(created).toMatchObject({ ok: true });
  expect(ctx.ui.getState().importSession?.draft?.waypoints.at(-1)).toMatchObject({
    geojson: { coordinates: [6.5, 45.5], type: "Point" },
    icon: "droplet",
    mode: "point",
    name: "Spring",
  });

  expect(await bus.dispatch(ctx, "studio.itinerary.import.confirm", {})).toMatchObject({
    ok: true,
  });
  const params: unknown = importSpies.confirmItineraryImport.mock.calls[0]?.[1];
  expect(params).toHaveProperty(
    "waypoints",
    expect.arrayContaining([
      expect.objectContaining({
        geojson: { coordinates: [6.5, 45.5], type: "Point" },
        name: "Spring",
      }),
    ]),
  );
});

test("a waypoint created over a staged import takes one id from the ids seam, and carries it", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  let minted = 0;
  const ctx = {
    ...makeCtx({ api }),
    ids: {
      next: () => {
        minted += 1;

        return `wp-${minted}`;
      },
    },
  };
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  const before = minted;

  await bus.dispatch(ctx, "studio.itinerary.waypoint.create", {
    color: "#2196f3",
    icon: "droplet",
    itineraryId: "itin-1",
    lngLat: [6.5, 45.5],
    mode: "point",
    name: "Spring",
  });

  expect(minted - before).toBe(1);
  expect(ctx.ui.getState().importSession?.draft?.waypoints.at(-1)?.id).toBe(`wp-${minted}`);
});

test("studio.itinerary.import.confirm marks the session error when the request throws", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  importSpies.confirmItineraryImport.mockRejectedValueOnce(new Error("import confirm: 409"));
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  const result = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().importSession?.status).toEqual({
    kind: "error",
    message: "import confirm: 409",
  });
});

test("the import staging setters answer no-session with no import open", async () => {
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });

  for (const [name, input] of [
    ["studio.itinerary.import.setActivity", { activityId: null }],
    ["studio.itinerary.import.setName", { name: "Tour" }],
    ["studio.itinerary.import.setOrganization", { organizationId: null }],
    ["studio.itinerary.import.setPrivate", { isPrivate: false }],
    ["studio.itinerary.import.setCollections", { collectionIds: [] }],
  ] as const) {
    const result = await bus.dispatchUnsafe(ctx, name, input);

    expect(result, name).toMatchObject({ code: "no-session", ok: false });
    expect(result.ok ? "" : result.error, name).toContain("studio.itinerary.import.open");
  }
});

test("studio.itinerary.import.confirm names an invalid name and a missing activity as invalid input", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });

  ctx.ui.getState().setImportName("x");
  expect(await bus.dispatch(ctx, "studio.itinerary.import.confirm", {})).toMatchObject({
    code: "invalid-input",
    ok: false,
  });

  ctx.ui.getState().setImportName("Imported loop");
  const draft = ctx.ui.getState().importSession?.draft;
  ctx.ui.getState().setImportDraft(draft ? { ...draft, activityId: null } : null);
  ctx.ui.getState().setImportActivity(null);
  expect(await bus.dispatch(ctx, "studio.itinerary.import.confirm", {})).toMatchObject({
    code: "invalid-input",
    ok: false,
  });
  expect(importSpies.confirmItineraryImport).not.toHaveBeenCalled();
});

test("a second studio.itinerary.import.confirm while the first is out is refused and sends nothing", async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  let settle: (itinerary: ReturnType<typeof createdItinerary>) => void = () => undefined;
  importSpies.confirmItineraryImport.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        settle = resolve;
      }),
  );
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  const first = bus.dispatch(ctx, "studio.itinerary.import.confirm", {});
  await vi.waitFor(() => expect(importSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));

  const second = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(second).toMatchObject({ code: "conflict", ok: false });
  expect(importSpies.confirmItineraryImport).toHaveBeenCalledTimes(1);
  // The refusal leaves the first confirm's progress on the session.
  expect(ctx.ui.getState().importSession?.status).toEqual({ kind: "confirming" });

  settle(createdItinerary());
  expect((await first).ok).toBe(true);
});

/**
 * stagedImportOver stages the preview fixture's draft over `itin-1`, open in the editor, and
 * names it, so a confirm has everything it asks for and the create answers `itin-imported`.
 */
const stagedImportOver = async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  importSpies.confirmItineraryImport.mockResolvedValueOnce(createdItinerary());
  const bus = studioToolBus();
  const { api } = makeApi();
  const ctx = makeCtx({ api });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  return { bus, ctx };
};

test("a way off the import surface ends its session, so no draft is left behind to confirm", async () => {
  const { bus, ctx } = await stagedImportOver();
  // The reader opens the create surface over the staged import, which ends the import, and
  // goes back to their itinerary.
  await bus.dispatch(ctx, "studio.itinerary.createOpen", {});
  await bus.dispatch(ctx, "studio.sidenav.back", {});

  const refused = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(refused).toMatchObject({ code: "no-session", ok: false });
  expect(importSpies.confirmItineraryImport).not.toHaveBeenCalled();
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("studio.itinerary.import.confirm ends the edit armed on the draft's own segment with the draft it closes", async () => {
  const { bus, ctx } = await stagedImportOver();
  const begin = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });
  expect(begin.ok).toBe(true);

  const confirmed = await bus.dispatch(ctx, "studio.itinerary.import.confirm", {});

  expect(confirmed.ok).toBe(true);
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-imported");
  // Left armed, the engine would stand on a segment of a draft that is closed.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

/**
 * stagedImportHeld stages the preview fixture's draft over `itin-1` as stagedImportOver does, and
 * answers the create with a promise the case lands by hand, so the case acts while it is out.
 */
const stagedImportHeld = async () => {
  importSpies.previewItineraryImport.mockResolvedValueOnce(previewFixture());
  let land: (itinerary: ReturnType<typeof createdItinerary>) => void = () => undefined;
  importSpies.confirmItineraryImport.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        land = resolve;
      }),
  );
  const bus = studioToolBus();
  const { api } = makeApi();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ api, url });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  await bus.dispatch(ctx, "studio.itinerary.import.open", { provider: "gpx" });
  await bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
    file: trackFile(),
    provider: "gpx",
  });
  ctx.ui.getState().setImportName("Imported loop");

  return { bus, ctx, land: () => land(createdItinerary()), url };
};

test("a begin while studio.itinerary.import.confirm is out is refused with edit-in-progress, and the created itinerary takes the editor", async () => {
  const { bus, ctx, land, url } = await stagedImportHeld();
  const confirming = bus.dispatch(ctx, "studio.itinerary.import.confirm", {});
  await vi.waitFor(() => expect(importSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));

  // The create is out: the editor is held for the itinerary it makes.
  const begin = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1c7ed6",
    mode: "linestring",
    segmentId: "0",
  });
  expect(begin).toEqual({ code: "edit-in-progress", error: "edit-in-progress: create", ok: false });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  url.written.length = 0;

  land();
  const confirmed = await confirming;

  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-imported");
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(url.written).toEqual([{ creating: undefined, itinerary_id: "itin-imported" }]);
  expect(confirmed).toEqual({
    data: { failedCollectionIds: [], itineraryId: "itin-imported" },
    ok: true,
    summary: "Imported itinerary itin-imported and opened it in the editor.",
  });
});

test.each([
  { input: {}, name: "studio.itinerary.import.discard" },
  { input: {}, name: "studio.itinerary.import.clearDraft" },
  { input: { provider: "kml" }, name: "studio.itinerary.import.setProvider" },
  { input: {}, name: "studio.sidenav.back" },
  { input: {}, name: "studio.itinerary.createOpen" },
] as const)(
  "$name answered yes once studio.itinerary.import.confirm went out while it asked answers conflict, and the created itinerary takes the editor",
  async ({ input, name }) => {
    const { bus, ctx, land } = await stagedImportHeld();
    let answer: (approved: boolean) => void = () => undefined;
    const confirm = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    const asking = { ...ctx, confirm };
    const dropping = bus.dispatch(asking, name, input);
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    // The reader creates from the draft while the question stands, then agrees to drop it.
    const confirming = bus.dispatch(ctx, "studio.itinerary.import.confirm", {});
    await vi.waitFor(() => expect(importSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));
    answer(true);

    expect(await dropping).toMatchObject({ code: "conflict", ok: false });
    expect(ctx.ui.getState().importSession?.provider).toBe("gpx");
    expect(ctx.ui.getState().importSession?.draft).not.toBeNull();

    land();

    expect(await confirming).toMatchObject({ data: { itineraryId: "itin-imported" }, ok: true });
    expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-imported");
    expect(ctx.ui.getState().importSession).toBeNull();
  },
);

test("while studio.itinerary.import.confirm is out its session is held: a back, a discard, a step back, a provider, a preview and an open of another surface answer conflict", async () => {
  const { bus, ctx, land } = await stagedImportHeld();
  const confirm = vi.fn(async () => true);
  const held = { ...ctx, confirm };
  const confirming = bus.dispatch(held, "studio.itinerary.import.confirm", {});
  await vi.waitFor(() => expect(importSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));
  const conflict = { code: "conflict", ok: false };

  expect(await bus.dispatch(held, "studio.sidenav.back", {})).toMatchObject(conflict);
  expect(await bus.dispatch(held, "studio.itinerary.import.discard", {})).toMatchObject(conflict);
  expect(await bus.dispatch(held, "studio.itinerary.import.clearDraft", {})).toMatchObject(
    conflict,
  );
  expect(
    await bus.dispatch(held, "studio.itinerary.import.setProvider", { provider: "kml" }),
  ).toMatchObject(conflict);
  expect(
    await bus.dispatch(held, "studio.itinerary.import.submitPreview", {
      file: trackFile("track-2.gpx"),
      provider: "gpx",
    }),
  ).toMatchObject(conflict);
  expect(await bus.dispatch(held, "studio.itinerary.createOpen", {})).toMatchObject(conflict);
  expect(await bus.dispatch(held, "studio.itinerary.suggestOpen", {})).toMatchObject(conflict);
  // Nothing was asked: the session is held before any prompt.
  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().openContent).toBe("import");

  land();
  const confirmed = await confirming;

  // The session the confirm was sent for stood, so the created itinerary takes the editor.
  expect(confirmed).toEqual({
    data: { failedCollectionIds: [], itineraryId: "itin-imported" },
    ok: true,
    summary: "Imported itinerary itin-imported and opened it in the editor.",
  });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-imported");
  expect(ctx.ui.getState().importSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("while studio.itinerary.import.confirm is out a write to the draft it sent answers conflict and the draft and the session stand as sent", async () => {
  const { bus, ctx, land } = await stagedImportHeld();
  const confirming = bus.dispatch(ctx, "studio.itinerary.import.confirm", {});
  await vi.waitFor(() => expect(importSpies.confirmItineraryImport).toHaveBeenCalledTimes(1));
  const sent = ctx.ui.getState().importSession;
  const segmentId = sent?.draft?.segments[0]?.id ?? "";
  const waypointId = sent?.draft?.waypoints[0]?.id ?? "";
  const conflict = { code: "conflict", ok: false };

  const writes = [
    bus.dispatch(ctx, "studio.itinerary.waypoint.create", {
      color: "#2196f3",
      icon: "droplet",
      itineraryId: "itin-1",
      lngLat: [6.5, 45.5],
      mode: "point",
      name: "Lost",
    }),
    bus.dispatch(ctx, "studio.itinerary.segment.rename", {
      itineraryId: "itin-1",
      name: "Ridge",
      segmentId,
    }),
    bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
      itineraryId: "itin-1",
      name: "Refuge",
      waypointId,
    }),
    bus.dispatch(ctx, "studio.itinerary.import.toggleMode", { segmentId }),
    bus.dispatch(ctx, "studio.itinerary.import.setSegmentModes", {
      modes: [{ mode: "linestring", segmentId }],
    }),
    bus.dispatch(ctx, "studio.itinerary.import.setName", { name: "Renamed loop" }),
  ];

  for (const write of await Promise.all(writes)) {
    expect(write).toMatchObject(conflict);
  }
  expect(ctx.ui.getState().importSession).toBe(sent);

  land();

  expect(await confirming).toMatchObject({ data: { itineraryId: "itin-imported" }, ok: true });
  expect(ctx.ui.getState().importSession).toBeNull();
});
