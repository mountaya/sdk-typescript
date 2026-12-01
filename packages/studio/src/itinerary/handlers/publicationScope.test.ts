import { beforeEach, expect, test, vi } from "vite-plus/test";

import { makeApiCtx, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioScopeSeam } from "../../viewer/rules/scope.js";

// publicationScope.test.ts covers the local gate on the verbs that produce PUBLISHED OUTPUT. Every
// one of them is a UX and AGENT-CONTAINMENT gate and not the security boundary: the server
// refuses the same acts on the same fact, and these tests do not pretend otherwise. What they
// pin is that the studio stops OFFERING and stops DISPATCHING what it knows will be refused,
// which matters most for the co-pilot, since the agent dispatches through this same bus and a
// gate that lived only in the menu would be bypassed by every agent turn.

const PERSONAL_ORG_ID = "personal";

/** The token a stubbed share answers with, in the documented `share_` shape. */
const SHARE_TOKEN = "share_0123456789abcdef0123456789abcdef";

// A verb the gate lets through goes on to the real REST adapter over the fake client, and so to
// `fetch`. It is answered the way the API answers it, in the `OkResponse` envelope: a publish
// with the itinerary, a share with its token. No request leaves the machine.
beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) =>
      Response.json({
        data: String(input).endsWith("/publish") ? makeItinerary() : { share_token: SHARE_TOKEN },
      }),
    ),
  );
});

/** The host's scope seam, calling one id personal and every other id a real organization. */
const personalScope: StudioScopeSeam = {
  isPersonalScope: (id) => id === null || id === undefined || id === PERSONAL_ORG_ID,
};

/**
 * scopedCtx wires a ctx whose OPEN itinerary belongs to the given organization, which is the
 * first of the two places the gate looks. `null` is an itinerary owned by no organization.
 */
const scopedCtx = (organizationId: string | null): StudioToolContext => {
  // `video-export` is held throughout, so a video case reaching a refusal has reached the SCOPE
  // gate rather than the entitlement gate above it. The one test that is about the ordering
  // withholds it deliberately.
  const viewer = fakeViewer();
  viewer.setEntitlements("video-export");

  const ctx = makeApiCtx(["authenticated", "editor", "embedding"], fakeStudioCache(), { viewer });
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: organizationId });
  ctx.scope = personalScope;

  return ctx;
};

test.each([
  ["studio.itinerary.publish", { itineraryId: "itin-1" }],
  ["studio.itinerary.export", { format: "gpx", itineraryId: "itin-1", segmentId: null }],
  ["studio.share.open", { id: "itin-1", kind: "itinerary" }],
  ["studio.shareLink.mint", { id: "itin-1", kind: "itinerary" }],
  ["studio.video.open", { itineraryId: "itin-1", segmentId: null }],
] as const)("%s refuses a personal itinerary as forbidden", async (name, input) => {
  const bus = studioToolBus();
  const ctx = scopedCtx(PERSONAL_ORG_ID);

  const result = await bus.dispatch(ctx, name as never, input as never);

  expect(result.ok).toBe(false);
  // `forbidden` rather than a code of its own: a 403 already maps here, so the local pre-gate
  // and the remote refusal speak one vocabulary and a surface needs no second recognizer.
  // `upgrade-required` would be a lie: nothing is missing from the agreement, only an
  // organization to create.
  expect(result.ok === false && result.code).toBe("forbidden");
});

test.each([
  ["studio.itinerary.publish", { itineraryId: "itin-1" }],
  ["studio.itinerary.export", { format: "gpx", itineraryId: "itin-1", segmentId: null }],
  ["studio.share.open", { id: "itin-1", kind: "itinerary" }],
  ["studio.shareLink.mint", { id: "itin-1", kind: "itinerary" }],
  ["studio.video.open", { itineraryId: "itin-1", segmentId: null }],
] as const)("%s refuses an itinerary owned by no organization", async (name, input) => {
  // `null` is how the API spells a personal itinerary. It is an answer, not a gap in what the
  // session knows, so the gate refuses it rather than letting it through as unknown.
  const result = await studioToolBus().dispatch(scopedCtx(null), name as never, input as never);

  expect(result.ok === false && result.code).toBe("forbidden");
});

test("an itinerary owned by no organization is personal whatever the seam says of null", async () => {
  // A host predicate that only knows its own root id would otherwise wave through exactly the
  // resources this gate exists for.
  const ctx = scopedCtx(null);
  ctx.scope = { isPersonalScope: () => false };

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.publish", {
    itineraryId: "itin-1",
  });

  expect(result.ok === false && result.code).toBe("forbidden");
});

test("the share tools give the share-link reason, not the publishing one", async () => {
  const bus = studioToolBus();
  const ctx = scopedCtx(null);

  const open = await bus.dispatch(ctx, "studio.share.open", { id: "itin-1", kind: "itinerary" });
  const publish = await bus.dispatch(ctx, "studio.itinerary.publish", { itineraryId: "itin-1" });

  expect(open.ok ? null : open.error).toBe(
    "this itinerary is personal: share links belong to organizations",
  );
  expect(publish.ok ? null : publish.error).toBe(
    "this itinerary is personal: only an organization's itineraries can be published",
  );
  // The modal never opened.
  expect(ctx.ui.getState().share).toBeNull();
});

test("the refusals of the export and the video wizard for a personal itinerary name their own act", async () => {
  const bus = studioToolBus();
  const ctx = scopedCtx(null);

  const exported = await bus.dispatch(ctx, "studio.itinerary.export", {
    format: "gpx",
    itineraryId: "itin-1",
    segmentId: null,
  });
  const recorded = await bus.dispatch(ctx, "studio.video.open", {
    itineraryId: "itin-1",
    segmentId: null,
  });

  expect(exported).toEqual({
    code: "forbidden",
    error: "this itinerary is personal: only an organization's itineraries can be exported",
    ok: false,
  });
  // The video wizard records the itinerary, and its refusal names that act.
  expect(recorded.ok ? null : recorded.error).toBe(
    "this itinerary is personal: only an organization's itineraries can be recorded",
  );
});

test.each([
  ["studio.itinerary.publish", { itineraryId: "itin-1" }],
  ["studio.share.open", { id: "itin-1", kind: "itinerary" }],
] as const)("%s passes for an organization's itinerary", async (name, input) => {
  const bus = studioToolBus();
  const ctx = scopedCtx("org-1");

  const result = await bus.dispatch(ctx, name as never, input as never);

  // The control that stops every refusal above from passing on a gate that refuses everyone.
  // What happens past the gate is the API's to decide and another suite's to test, so the
  // assertion pins only what must not happen: a scope refusal.
  expect(result.ok === false && result.code).not.toBe("forbidden");
});

test("the video gate runs AFTER the entitlement gate", async () => {
  const bus = studioToolBus();
  const ctx = scopedCtx(PERSONAL_ORG_ID);
  // The reader holds no video export at all, which is the case this test is about.
  (ctx.viewer as ReturnType<typeof fakeViewer>).setEntitlements();

  const result = await bus.dispatch(ctx, "studio.video.open", {
    itineraryId: "itin-1",
    segmentId: null,
  });

  // The fixture's viewer holds no `video-export`, so the entitlement refusal is the one that
  // applies to this reader whatever itinerary they named. Answering the scope first would tell
  // someone who cannot export video at all that their itinerary was the problem.
  expect(result.ok).toBe(false);
  expect(result.ok === false && result.code).not.toBe("forbidden");
});

test("an unknown organization ALLOWS, because a cache miss is not a refusal", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.scope = personalScope;
  // No active itinerary and nothing in the draft cache: the session has simply never opened
  // this one. The seam WOULD call an absent id personal (`isPersonalScope(undefined)` is true),
  // which is exactly the reading that must not reach the gate, or a legitimate publish would
  // break for a reason that has nothing to do with scope.

  const result = await bus.dispatch(ctx, "studio.share.open", {
    id: "itin-unknown",
    kind: "itinerary",
  });

  expect(result.ok).toBe(true);
});

test("the draft cache answers for an itinerary that is not the open one", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.scope = personalScope;
  // A different itinerary is open, so the store cannot answer and the cache must. This is the
  // sidenav row's shape, and the agent's: a verb named against an id the reader is not looking
  // at.
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), id: "itin-other" });
  cache.seed(
    { id: "itin-1", kind: "itinerary", surface: "draft" },
    { ...makeItinerary(), organization_id: PERSONAL_ORG_ID },
  );

  const result = await bus.dispatch(ctx, "studio.share.open", { id: "itin-1", kind: "itinerary" });

  expect(result.ok).toBe(false);
  expect(result.ok === false && result.code).toBe("forbidden");
});

test("a cached draft naming no organization answers personal, not unknown", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.scope = personalScope;
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), id: "itin-other" });
  cache.seed(
    { id: "itin-1", kind: "itinerary", surface: "draft" },
    { ...makeItinerary(), organization_id: null },
  );

  const result = await bus.dispatch(ctx, "studio.share.open", { id: "itin-1", kind: "itinerary" });

  expect(result.ok === false && result.code).toBe("forbidden");
});

test("with no scope seam, only an itinerary owned by no organization is personal", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: PERSONAL_ORG_ID });
  // ctx.scope deliberately unset.

  const named = await bus.dispatch(ctx, "studio.share.open", { id: "itin-1", kind: "itinerary" });

  // The defined absence: with no host binding only an ABSENT organization is personal, so a
  // real id, whatever it spells, is a real organization. This is what keeps a consumer who
  // never wired the seam from meeting a gate they have no way to satisfy, and it is why the
  // default is permissive rather than closed.
  expect(named.ok).toBe(true);

  // A record naming none is the API's own answer, and it needs no seam to be heard.
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });
  const personal = await bus.dispatch(ctx, "studio.share.open", {
    id: "itin-1",
    kind: "itinerary",
  });

  expect(personal.ok === false && personal.code).toBe("forbidden");
});

test("a collection's share link answers to the collection, never to the open itinerary", async () => {
  const bus = studioToolBus();
  // The open itinerary IS personal, which is the trap: a gate that read the active itinerary
  // without checking the target's kind would refuse a collection because of whatever happened
  // to be on screen. A collection answers through its own record, and this one the session
  // has never read, so its organization is unknown and the API decides.
  const ctx = scopedCtx(PERSONAL_ORG_ID);

  const result = await bus.dispatch(ctx, "studio.shareLink.mint", {
    id: "coll-1",
    kind: "collection",
  });

  expect(result.ok === false && result.code).not.toBe("forbidden");
});
