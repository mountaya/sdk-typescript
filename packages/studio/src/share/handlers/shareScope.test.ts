import { describe, expect, test } from "vite-plus/test";

import { makeApiCtx, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { fakeStudioCache } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioScopeSeam } from "../../viewer/rules/scope.js";
import { requireShareableScope } from "./shareScope.js";

/**
 * Whose resource a share link may be minted for. A link belongs to an organization, so a
 * personal itinerary or collection is refused, and a resource the session knows nothing of is
 * left to the server.
 */

/** A host that files personal resources under an organization of its own, `org-personal`. */
const hostScope: StudioScopeSeam = {
  isPersonalScope: (id) => id === null || id === undefined || id === "org-personal",
};

/** A context over an empty cache, with the cache beside it for a case to seed. */
const shareContext = (scope?: StudioScopeSeam) => {
  const cache = fakeStudioCache();
  const ctx: StudioToolContext = { ...makeApiCtx(["authenticated", "editor"], cache), scope };

  return { cache, ctx };
};

describe("requireShareableScope, for an itinerary", () => {
  test("allows the open itinerary of an organization", () => {
    const { ctx } = shareContext();
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: "org-1" });

    expect(requireShareableScope(ctx, { id: "itin-1", kind: "itinerary" })).toBeNull();
  });

  test("refuses the open itinerary that names no organization, and says it is personal", () => {
    const { ctx } = shareContext();
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });

    expect(requireShareableScope(ctx, { id: "itin-1", kind: "itinerary" })).toEqual({
      code: "forbidden",
      error: "this itinerary is personal: share links belong to organizations",
      ok: false,
    });
  });

  test("refuses an itinerary filed under the organization a host calls personal", () => {
    const { ctx } = shareContext(hostScope);
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: "org-personal" });

    expect(requireShareableScope(ctx, { id: "itin-1", kind: "itinerary" })).toMatchObject({
      code: "forbidden",
      ok: false,
    });
    // With no seam to say so, the same id is an organization like any other.
    const { ctx: unscoped } = shareContext();
    unscoped.ui
      .getState()
      .setActiveItinerary({ ...makeItinerary(), organization_id: "org-personal" });

    expect(requireShareableScope(unscoped, { id: "itin-1", kind: "itinerary" })).toBeNull();
  });

  test("reads an itinerary that is not the open one off its cached draft", () => {
    const { cache, ctx } = shareContext();
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: "org-1" });
    cache.seed(
      { id: "itin-2", kind: "itinerary", surface: "draft" },
      { ...makeItinerary(), id: "itin-2", organization_id: null },
    );

    expect(requireShareableScope(ctx, { id: "itin-2", kind: "itinerary" })).toMatchObject({
      code: "forbidden",
    });
    expect(requireShareableScope(ctx, { id: "itin-1", kind: "itinerary" })).toBeNull();
  });

  test("allows an itinerary the session holds no record of: an unknown owner is no refusal", () => {
    const { ctx } = shareContext(hostScope);

    expect(requireShareableScope(ctx, { id: "itin-9", kind: "itinerary" })).toBeNull();
  });
});

describe("requireShareableScope, for a collection", () => {
  test("answers from the collection's own cached record, never from the open itinerary", () => {
    const { cache, ctx } = shareContext();
    // The open itinerary is personal and the collection is an organization's, then the reverse.
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });
    cache.seed({ id: "col-1", kind: "collection" }, { id: "col-1", organization_id: "org-1" });

    expect(requireShareableScope(ctx, { id: "col-1", kind: "collection" })).toBeNull();

    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: "org-1" });
    cache.seed({ id: "col-2", kind: "collection" }, { id: "col-2", organization_id: null });

    expect(requireShareableScope(ctx, { id: "col-2", kind: "collection" })).toEqual({
      code: "forbidden",
      error: "this collection is personal: share links belong to organizations",
      ok: false,
    });
  });

  test("an id is read under its own kind: an itinerary's record answers for no collection", () => {
    const { ctx } = shareContext();
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });

    // The open itinerary is personal, and a collection that shares its id is unknown.
    expect(requireShareableScope(ctx, { id: "itin-1", kind: "collection" })).toBeNull();
  });

  test("allows a collection the cache holds no record of", () => {
    const { ctx } = shareContext(hostScope);

    expect(requireShareableScope(ctx, { id: "col-9", kind: "collection" })).toBeNull();
  });

  test("allows a collection with no persistence seam to read it from", () => {
    const { ctx } = shareContext();
    const unbound: StudioToolContext = { ...ctx, api: undefined };

    expect(requireShareableScope(unbound, { id: "col-1", kind: "collection" })).toBeNull();
  });

  test("refuses a collection filed under the organization a host calls personal", () => {
    const { cache, ctx } = shareContext(hostScope);
    cache.seed(
      { id: "col-1", kind: "collection" },
      { id: "col-1", organization_id: "org-personal" },
    );

    expect(requireShareableScope(ctx, { id: "col-1", kind: "collection" })).toMatchObject({
      code: "forbidden",
    });
  });
});
