import { beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaForbiddenError } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { memoryStudioPersistence, restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { readShareLink } from "./shareLink.js";

const disableCollection = vi.hoisted(() => vi.fn(async () => undefined));
const fetchCollection = vi.hoisted(() =>
  vi.fn(async (): Promise<{ share_token: string } | null> => ({ share_token: "share_collection" })),
);
const fetchItinerary = vi.hoisted(() =>
  vi.fn(async (): Promise<{ share_token: string } | null> => ({ share_token: "share_itinerary" })),
);
const disableItinerary = vi.hoisted(() => vi.fn(async () => undefined));
const mintCollection = vi.hoisted(() => vi.fn(async () => ({ share_token: "share_collection" })));
const mintItinerary = vi.hoisted(() => vi.fn(async () => ({ share_token: "share_itinerary" })));
const rotateCollection = vi.hoisted(() => vi.fn(async () => ({ share_token: "share_rotated" })));
const rotateItinerary = vi.hoisted(() => vi.fn(async () => ({ share_token: "share_rotated" })));

// SPREAD mocks, not bare ones: register.ts pulls in the whole studio tool set, so every other
// REST import has to keep resolving or the bus cannot even be built. Only the eight share-link
// endpoints are replaced, and they sit in two modules because a share link is read and written
// per RESOURCE: the collection half and the itinerary half are the same read and the same three
// verbs over different endpoints.
vi.mock("../../collections/handlers/restCollections.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../collections/handlers/collections.js")>()),
  disableCollectionShareLink: disableCollection,
  fetchCollectionShareLink: fetchCollection,
  mintCollectionShareLink: mintCollection,
  rotateCollectionShareLink: rotateCollection,
}));

vi.mock("../../itinerary/handlers/restItineraries.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../itinerary/handlers/restItineraries.js")>()),
  disableItineraryShareLink: disableItinerary,
  fetchItineraryShareLink: fetchItinerary,
  mintItineraryShareLink: mintItinerary,
  rotateItineraryShareLink: rotateItinerary,
}));

/**
 * cache is an inert persistence seam. The share tools invalidate NOTHING (the token is not
 * server state the app caches), so the recorder here doubles as the assertion that they never
 * reach for it.
 */
const cache = fakeStudioCache();

/**
 * makeCtx assembles a tool context over fresh stores, holding both capabilities the
 * three tools span and approving every confirm. A caller narrows either to exercise a
 * gate.
 */
const makeCtx = (overrides: Partial<StudioToolContext> = {}): StudioToolContext => ({
  api: {
    cache,
    client: fakeStudioClient(),
    persistence: restStudioPersistence(fakeStudioClient()),
  },
  capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
  confirm: async () => true,
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  videoMap: null,
  viewer: fakeViewer(),
  ...overrides,
});

/** makeBus wires a fresh bus with the full studio tool set registered. */
const makeBus = () => {
  const bus = studioToolBus();

  return bus;
};

beforeEach(() => {
  vi.clearAllMocks();
});

test("studio.shareLink.mint routes each kind to its own endpoint and answers the token", async () => {
  const bus = makeBus();
  const ctx = makeCtx();

  const collection = await bus.dispatch(ctx, "studio.shareLink.mint", {
    id: "col-1",
    kind: "collection",
  });
  const itinerary = await bus.dispatch(ctx, "studio.shareLink.mint", {
    id: "itin-1",
    kind: "itinerary",
  });

  // The kind is what picks the path. Getting this wrong would mint the wrong
  // resource's credential, which is why one record indexes it rather than a branch.
  expect(mintCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-1");
  expect(mintItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1");
  expect(collection).toEqual({
    data: { shareToken: "share_collection" },
    ok: true,
    summary: "Minted the share link for collection col-1.",
  });
  expect(itinerary.ok ? itinerary.data : null).toEqual({ shareToken: "share_itinerary" });

  // Nothing is invalidated: no cached resource holds the token.
  expect(cache.invalidated).toEqual([]);
});

test("studio.shareLink.rotate and .disable route each kind to its own endpoint", async () => {
  const bus = makeBus();
  const ctx = makeCtx();

  const rotated = await bus.dispatch(ctx, "studio.shareLink.rotate", {
    id: "col-1",
    kind: "collection",
  });
  await bus.dispatch(ctx, "studio.shareLink.disable", { id: "itin-1", kind: "itinerary" });

  expect(rotateCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-1");
  expect(rotateItinerary).not.toHaveBeenCalled();
  expect(disableItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1");
  expect(disableCollection).not.toHaveBeenCalled();

  expect(rotated.ok ? rotated.data : null).toEqual({ shareToken: "share_rotated" });
});

test.each([
  ["studio.shareLink.mint", "itinerary", mintItinerary],
  ["studio.shareLink.mint", "collection", mintCollection],
  ["studio.shareLink.rotate", "itinerary", rotateItinerary],
  ["studio.shareLink.rotate", "collection", rotateCollection],
] as const)("%s refuses an answer that holds no token (%s)", async (name, kind, endpoint) => {
  // The REST fetchers refuse an empty token themselves. A host's own persistence seam is held by
  // its type alone, so the verb that answers the token is where an empty one stops.
  endpoint.mockResolvedValueOnce({ share_token: "" });

  const result = await makeBus().dispatch(makeCtx(), name, { id: "res-1", kind });

  expect(result.ok).toBe(false);
  expect(result.ok ? null : result.code).toBe("internal");
  expect(result.ok ? null : result.error).toMatch(/holds no share token/);
});

test("a 403 from the backend classifies as forbidden and carries the server's sentence", async () => {
  // The gate split the grant draws: a viewer may mint but not rotate, so the API
  // answers 403 on the rotate. The api layer throws it structured, which is the whole
  // reason the code survives the trip: a plain Error would land as "internal" and the
  // surface would say "something went wrong" instead of naming the refusal.
  rotateCollection.mockRejectedValueOnce(
    new MountayaForbiddenError("postCollectionShareRotate: 403", 403, [
      { message: "You cannot manage this collection's link." },
    ]),
  );

  const result = await makeBus().dispatch(makeCtx(), "studio.shareLink.rotate", {
    id: "col-1",
    kind: "collection",
  });

  expect(result.ok).toBe(false);
  expect(result.ok ? null : result.code).toBe("forbidden");
  expect(result.ok ? null : result.detail).toBe("You cannot manage this collection's link.");
});

test("a missing api seam fails structurally rather than throwing", async () => {
  const result = await makeBus().dispatch(makeCtx({ api: undefined }), "studio.shareLink.mint", {
    id: "col-1",
    kind: "collection",
  });

  expect(result.ok).toBe(false);
  expect(result.ok ? null : result.error).toBe("mint share link: no persistence seam");
  expect(mintCollection).not.toHaveBeenCalled();
});

test("a denied confirm refuses the rotate and the disable without calling anything", async () => {
  const bus = makeBus();
  const ctx = makeCtx({ confirm: async () => false });

  const rotate = await bus.dispatch(ctx, "studio.shareLink.rotate", {
    id: "col-1",
    kind: "collection",
  });
  const disable = await bus.dispatch(ctx, "studio.shareLink.disable", {
    id: "col-1",
    kind: "collection",
  });

  expect(rotate.ok ? null : rotate.code).toBe("confirmation-denied");
  expect(disable.ok ? null : disable.code).toBe("confirmation-denied");
  // The refusal writes NOTHING: a cancelled reset must leave the live link standing.
  expect(rotateCollection).not.toHaveBeenCalled();
  expect(disableCollection).not.toHaveBeenCalled();
});

test("a share-surface ctx may not rotate or disable a link", async () => {
  const bus = makeBus();
  // The read-only share/embed surface holds neither "authenticated" nor "editor", so
  // both management verbs stop at the capability gate before any handler runs.
  const ctx = makeCtx({ capabilities: new Set<StudioCapability>(["embedding", "share"]) });

  const rotate = await bus.dispatch(ctx, "studio.shareLink.rotate", {
    id: "itin-1",
    kind: "itinerary",
  });
  const disable = await bus.dispatch(ctx, "studio.shareLink.disable", {
    id: "itin-1",
    kind: "itinerary",
  });

  expect(rotate.ok ? null : rotate.code).toBe("capability-denied");
  expect(disable.ok ? null : disable.code).toBe("capability-denied");
  expect(rotateItinerary).not.toHaveBeenCalled();
  expect(disableItinerary).not.toHaveBeenCalled();
});

test("an authenticated viewer is denied the mint as well as the rotate", async () => {
  const bus = makeBus();
  // All three verbs declare "editor": the server gates minting on the same edit role it
  // gates rotating and disabling on, because handing a link out and breaking every URL
  // already sent both act on people outside the organization. A viewer holding only
  // "authenticated" meets none of the three.
  const ctx = makeCtx({ capabilities: new Set<StudioCapability>(["authenticated"]) });

  const mint = await bus.dispatch(ctx, "studio.shareLink.mint", {
    id: "col-1",
    kind: "collection",
  });
  const rotate = await bus.dispatch(ctx, "studio.shareLink.rotate", {
    id: "col-1",
    kind: "collection",
  });

  expect(mint.ok ? null : mint.code).toBe("capability-denied");
  expect(rotate.ok ? null : rotate.code).toBe("capability-denied");
});

test("an input missing its kind is rejected at the Zod boundary", async () => {
  const result = await makeBus().dispatchUnsafe(makeCtx(), "studio.shareLink.mint", {
    id: "col-1",
  });

  expect(result.ok).toBe(false);
  expect(result.ok ? null : result.code).toBe("invalid-input");
  expect(mintCollection).not.toHaveBeenCalled();
});

/**
 * scopedCtx is a context whose session already holds both resources a share link can name: the
 * itinerary `itin-1` open on screen and the collection `col-1` in the cache, each owned by the
 * organization given, `null` being a PERSONAL resource, owned by none. A cache of its own, so a
 * seeded record never leaks into the tests above.
 */
const scopedCtx = (organizationId: string | null): StudioToolContext => {
  const scoped = fakeStudioCache();
  scoped.seed(
    { id: "col-1", kind: "collection" },
    { id: "col-1", name: "Weekend rides", organization_id: organizationId },
  );

  const ctx = makeCtx({
    api: {
      cache: scoped,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
  });
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: organizationId });

  return ctx;
};

test.each([
  ["itinerary", mintItinerary],
  ["collection", mintCollection],
] as const)(
  "a personal %s is refused its mint locally, with the reason",
  async (kind, endpoint) => {
    // A share link belongs to an organization, and the API answers a personal resource's mint
    // with a 403. The studio knows the fact already, so it states it instead of sending a request
    // it knows will be refused, which is the answer the co-pilot meets too.
    const id = kind === "itinerary" ? "itin-1" : "col-1";

    const result = await makeBus().dispatch(scopedCtx(null), "studio.shareLink.mint", { id, kind });

    expect(result.ok ? null : result.code).toBe("forbidden");
    expect(result.ok ? null : result.error).toBe(
      `this ${kind} is personal: share links belong to organizations`,
    );
    expect(endpoint).not.toHaveBeenCalled();
  },
);

test.each([
  ["itinerary", rotateItinerary],
  ["collection", rotateCollection],
] as const)("a personal %s is refused its rotate as well", async (kind, endpoint) => {
  // Rotating mints a fresh link, so leaving it open would make it the way around the mint's
  // gate. The API refuses it on the same fact.
  const id = kind === "itinerary" ? "itin-1" : "col-1";

  const result = await makeBus().dispatch(scopedCtx(null), "studio.shareLink.rotate", { id, kind });

  expect(result.ok ? null : result.code).toBe("forbidden");
  expect(endpoint).not.toHaveBeenCalled();
});

test("a personal resource may still disable its link, which is how a stored one is cleared", async () => {
  const bus = makeBus();
  const ctx = scopedCtx(null);

  const collection = await bus.dispatch(ctx, "studio.shareLink.disable", {
    id: "col-1",
    kind: "collection",
  });
  const itinerary = await bus.dispatch(ctx, "studio.shareLink.disable", {
    id: "itin-1",
    kind: "itinerary",
  });

  expect(collection.ok).toBe(true);
  expect(itinerary.ok).toBe(true);
  expect(disableCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-1");
  expect(disableItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1");
});

test("an organization's resources mint and rotate as they always have", async () => {
  const bus = makeBus();
  const ctx = scopedCtx("org-1");

  const collection = await bus.dispatch(ctx, "studio.shareLink.mint", {
    id: "col-1",
    kind: "collection",
  });
  const itinerary = await bus.dispatch(ctx, "studio.shareLink.rotate", {
    id: "itin-1",
    kind: "itinerary",
  });

  expect(collection.ok).toBe(true);
  expect(itinerary.ok).toBe(true);
  expect(mintCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-1");
  expect(rotateItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1");
});

test("a collection answers for itself, never for the itinerary open beside it", async () => {
  // The open itinerary is personal and the collection is one the session has never read. A
  // gate that fell back on whatever was on screen would refuse a colleague's folder, and an
  // unknown organization is not a refusal: the API decides.
  const ctx = makeCtx();
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });

  const result = await makeBus().dispatch(ctx, "studio.shareLink.mint", {
    id: "col-unknown",
    kind: "collection",
  });

  expect(result.ok).toBe(true);
  expect(mintCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-unknown");
});

test("readShareLink reads each kind through its own endpoint, answers the token, and writes nothing", async () => {
  const ctx = makeCtx();

  const collection = await readShareLink(ctx, { id: "col-1", kind: "collection" });
  const itinerary = await readShareLink(ctx, { id: "itin-1", kind: "itinerary" });

  // A collection's link is read through the client and an itinerary's through the persistence
  // seam, as their writes are.
  expect(fetchCollection).toHaveBeenCalledWith(fakeStudioClient(), "col-1");
  expect(fetchItinerary).toHaveBeenCalledWith(fakeStudioClient(), "itin-1");
  expect(collection).toEqual({ ok: true, token: "share_collection" });
  expect(itinerary).toEqual({ ok: true, token: "share_itinerary" });

  // A read sets nothing, invalidates nothing and confirms nothing.
  for (const write of [mintCollection, mintItinerary, rotateCollection, rotateItinerary]) {
    expect(write).not.toHaveBeenCalled();
  }
  expect(disableCollection).not.toHaveBeenCalled();
  expect(disableItinerary).not.toHaveBeenCalled();
  expect(cache.invalidated).toEqual([]);
});

test("readShareLink answers null for a resource with no link set", async () => {
  fetchCollection.mockResolvedValueOnce(null);

  expect(await readShareLink(makeCtx(), { id: "col-1", kind: "collection" })).toEqual({
    ok: true,
    token: null,
  });
});

test("readShareLink answers a 403 as forbidden with the server's sentence, never as a throw", async () => {
  // Reading a link takes the grant creating one takes, so a viewer whose role reads only meets
  // the API's own refusal.
  fetchItinerary.mockRejectedValueOnce(
    new MountayaForbiddenError("getItineraryShareLink: 403", 403, [
      { message: "You cannot manage this itinerary's link." },
    ]),
  );

  const result = await readShareLink(makeCtx(), { id: "itin-1", kind: "itinerary" });

  expect(result).toMatchObject({
    code: "forbidden",
    detail: "You cannot manage this itinerary's link.",
    ok: false,
  });
});

test("readShareLink answers an empty token as the refusal a read gives for a link that holds none", async () => {
  // A host's own persistence seam is held by its type alone, where `""` is a string.
  fetchItinerary.mockResolvedValueOnce({ share_token: "" });

  expect(await readShareLink(makeCtx(), { id: "itin-1", kind: "itinerary" })).toEqual({
    code: "internal",
    error:
      "read share link: the answer holds no share token, so there is no link to show. Read it again.",
    ok: false,
  });
});

test("readShareLink answers no-api for a context with no api, and for a local session", async () => {
  const bare = await readShareLink(makeCtx({ api: undefined }), {
    id: "col-1",
    kind: "collection",
  });
  const local = await readShareLink(
    makeCtx({
      api: { cache, client: fakeStudioClient(), persistence: memoryStudioPersistence() },
    }),
    { id: "itin-1", kind: "itinerary" },
  );

  expect(bare).toEqual({
    code: "no-api",
    error: "read share link: no persistence seam",
    ok: false,
  });
  // A local session holds no link, and refuses the read in its own words.
  expect(local).toMatchObject({
    code: "no-api",
    error: "Reading a share link is not available in a local studio session",
    ok: false,
  });
  expect(fetchCollection).not.toHaveBeenCalled();
  expect(fetchItinerary).not.toHaveBeenCalled();
});
