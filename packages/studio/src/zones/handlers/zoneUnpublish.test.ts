import type { Polygon } from "geojson";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { Zone } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { makeApiCtx } from "../../../test/itineraryTestHelpers.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// The unpublish verb calls the hookless REST fn at module load, so stub just that one.
const restSpies = vi.hoisted(() => ({ unpublishZone: vi.fn() }));

vi.mock("./restZones.js", async () => {
  const actual = await vi.importActual<typeof import("./restZones.js")>("./restZones.js");

  return { ...actual, unpublishZone: restSpies.unpublishZone };
});

const polygon: Polygon = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

/** publishedZone is the zone the panel is bound to: published. */
const publishedZone = (): Zone => ({
  created_at: new Date("2026-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  end_at: null,
  etag: '"d5"',
  geojson: {
    geometry: polygon as Zone["geojson"]["geometry"],
    properties: {},
    type: "Feature",
  },
  has_unpublished_changes: false,
  id: "zone-1",
  is_private: false,
  level: "warning",
  mode: "polygon",
  name: "Col closure",
  organization_id: "org-1",
  published_at: new Date("2026-10-25T10:00:00Z"),
  revision: 4,
  source: null,
  start_at: null,
  status: "published",
  updated_at: new Date("2026-01-01T00:00:00Z"),
});

/** withdrawn is the zone the stubbed endpoint answers with: back on draft. */
const withdrawn = (): Zone => ({
  ...publishedZone(),
  etag: '"d6"',
  published_at: null,
  status: "draft",
});

/**
 * editorCtx builds a ctx with the zone bound and the confirm gate APPROVING: the bus refuses a
 * `requiresConfirmation` verb outright when no gate is supplied. Its viewer holds no
 * entitlement, which withdrawal does not ask for.
 */
const editorCtx = (cache: StudioCache = fakeStudioCache()): StudioToolContext => {
  const ctx = makeApiCtx(["editor"], cache);
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveZone(publishedZone());

  return ctx;
};

beforeEach(() => {
  restSpies.unpublishZone.mockReset();
});

test("studio.zone.unpublish withdraws the publication and mirrors the draft back", async () => {
  restSpies.unpublishZone.mockResolvedValue(withdrawn());
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);

  const result = await bus.dispatch(ctx, "studio.zone.unpublish", { zoneId: "zone-1" });

  expect(result).toEqual({ ok: true, summary: "Unpublished zone zone-1." });
  expect(restSpies.unpublishZone).toHaveBeenCalledWith(fakeStudioClient(), "zone-1");
  expect(ctx.ui.getState().activeZone?.status).toBe("draft");
  expect(cache.written).toEqual([
    { key: { id: "zone-1", kind: "zone" }, value: expect.objectContaining({ status: "draft" }) },
  ]);
  // The moves its itinerary twin makes: the listings and the published entry, and nothing else.
  expect(cache.invalidated).toEqual([
    { kind: "zones" },
    { id: "zone-1", kind: "zone", surface: "published" },
  ]);
});

test("studio.zone.unpublish asks first, with the copy a delete's prompt carries", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx();
  const confirm = vi.fn(async () => false);
  ctx.confirm = confirm;

  const result = await bus.dispatch(ctx, "studio.zone.unpublish", { zoneId: "zone-1" });

  // Withdrawal blanks every collection embed and share link showing the zone, none of which the
  // studio shows, so a dismissal stops the request.
  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(restSpies.unpublishZone).not.toHaveBeenCalled();
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      acknowledge: expect.objectContaining({
        acknowledgeLabel: "confirm.unpublishZoneAcknowledge",
      }),
      confirmLabel: "confirm.unpublish",
      descriptionLabel: "confirm.unpublishZone.body",
      name: "studio.zone.unpublish",
      titleLabel: "confirm.unpublishZone.title",
    }),
  );
});

test("studio.zone.unpublish is allowed while a collaborator holds the zone and an edit is open", async () => {
  restSpies.unpublishZone.mockResolvedValue(withdrawn());
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.ui.getState().collabSetLock({ id: "zone-1", kind: "zones" }, "zone", "zone-1", "peer-1");
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: polygon,
    zoneId: "zone-1",
  });

  const result = await bus.dispatch(ctx, "studio.zone.unpublish", { zoneId: "zone-1" });

  // Withdrawal freezes nothing, so neither a lock nor an open edit is a reason to keep a
  // publication live: the asymmetry with publish, pinned.
  expect(result.ok).toBe(true);
  expect(restSpies.unpublishZone).toHaveBeenCalledTimes(1);
});

test("studio.zone.unpublish refuses a context with no persistence seam before it asks", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx();
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;
  ctx.api = undefined;

  const result = await bus.dispatch(ctx, "studio.zone.unpublish", { zoneId: "zone-1" });

  expect(result).toMatchObject({ code: "no-api", ok: false });
  expect(confirm).not.toHaveBeenCalled();
});
