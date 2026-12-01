import { describe, expect, test } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { overlayToolContracts } from "./overlay.js";

/** A context with no map, which every case here is refused before reaching. */
const makeCtx = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

describe("the instant an overlay is read at", () => {
  test("the two sample verbs refuse one at the boundary, before any seam is asked", async () => {
    const bus = studioToolBus();
    const ctx = makeCtx();

    await expect(
      bus.dispatch(ctx, "studio.overlay.sampleAt", {
        lngLat: [6.86, 45.83],
        overlay: "temperature",
        timestamp: "tomorrow",
      }),
    ).resolves.toMatchObject({ code: "invalid-input", ok: false });
    await expect(
      bus.dispatch(ctx, "studio.overlay.sampleAlongSegment", {
        overlay: "temperature",
        segmentId: "seg-a",
        timestamp: "tomorrow",
      }),
    ).resolves.toMatchObject({ code: "invalid-input", ok: false });
    expect(ctx.ui.getState().overlayTimestamp).toBeNull();
  });
});

describe("what a model reads of the overlay verbs", () => {
  test.each(Object.entries(overlayToolContracts))(
    "the description of %s holds no em dash",
    (_name, contract) => {
      expect(contract.description).not.toContain("\u2014");
    },
  );
});

describe("the point an overlay is sampled at", () => {
  const at = overlayToolContracts["studio.overlay.sampleAt"].input;

  test("is a position on the globe, written longitude first, its edges included", () => {
    expect(at.safeParse({ lngLat: [6.86, 45.83], overlay: "temperature" }).success).toBe(true);
    expect(at.safeParse({ lngLat: [180, 90], overlay: "temperature" }).success).toBe(true);
    expect(at.safeParse({ lngLat: [-180, -90], overlay: "temperature" }).success).toBe(true);
  });

  test("is refused past 180 of longitude or 90 of latitude, on either side", () => {
    for (const lngLat of [
      [180.1, 0],
      [-180.1, 0],
      [0, 90.1],
      [0, -90.1],
      // A pair transposed from a place east of 90 degrees.
      [35.68, 139.69],
    ]) {
      expect(at.safeParse({ lngLat, overlay: "temperature" }).success, String(lngLat)).toBe(false);
    }
  });

  test("is refused as anything but a pair of numbers", () => {
    expect(at.safeParse({ lngLat: [6.86], overlay: "temperature" }).success).toBe(false);
    expect(at.safeParse({ lngLat: [6.86, 45.83, 1200], overlay: "temperature" }).success).toBe(
      false,
    );
    expect(
      at.safeParse({ lngLat: { lat: 45.83, lng: 6.86 }, overlay: "temperature" }).success,
    ).toBe(false);
  });
});

describe("how many points an overlay is sampled at along a segment", () => {
  const along = overlayToolContracts["studio.overlay.sampleAlongSegment"].input;
  const asked = { overlay: "temperature", segmentId: "seg-a" };

  test("is a whole number from two to fifty, or left to the verb", () => {
    expect(along.safeParse(asked).success).toBe(true);
    expect(along.safeParse({ ...asked, samples: 2 }).success).toBe(true);
    expect(along.safeParse({ ...asked, samples: 50 }).success).toBe(true);
  });

  test("is refused at one, at fifty-one, and as a number that is not whole", () => {
    expect(along.safeParse({ ...asked, samples: 1 }).success).toBe(false);
    expect(along.safeParse({ ...asked, samples: 51 }).success).toBe(false);
    expect(along.safeParse({ ...asked, samples: 2.5 }).success).toBe(false);
    expect(along.safeParse({ ...asked, samples: "12" }).success).toBe(false);
  });
});

describe("the overlay a verb names", () => {
  test("is refused as an empty slug on every verb that takes one", () => {
    const refused = [
      overlayToolContracts["studio.overlay.set"].input.safeParse({ overlay: "" }),
      overlayToolContracts["studio.overlay.category.set"].input.safeParse({ slug: "" }),
      overlayToolContracts["studio.overlay.enrichment.set"].input.safeParse({
        enabled: true,
        overlay: "",
      }),
      overlayToolContracts["studio.overlay.sampleAt"].input.safeParse({
        lngLat: [6.86, 45.83],
        overlay: "",
      }),
      overlayToolContracts["studio.overlay.sampleAlongSegment"].input.safeParse({
        overlay: "",
        segmentId: "seg-a",
      }),
    ];

    expect(refused.map((parsed) => parsed.success)).toEqual(refused.map(() => false));
    // The control: the table names a parse for every verb of the overlay contracts.
    expect(refused).toHaveLength(Object.keys(overlayToolContracts).length);
  });

  test("is cleared with a null where a verb switches one off, and never where it reads one", () => {
    expect(
      overlayToolContracts["studio.overlay.set"].input.safeParse({ overlay: null }).success,
    ).toBe(true);
    expect(
      overlayToolContracts["studio.overlay.category.set"].input.safeParse({ slug: null }).success,
    ).toBe(true);
    expect(
      overlayToolContracts["studio.overlay.sampleAt"].input.safeParse({
        lngLat: [6.86, 45.83],
        overlay: null,
      }).success,
    ).toBe(false);
    expect(
      overlayToolContracts["studio.overlay.enrichment.set"].input.safeParse({
        enabled: false,
        overlay: null,
      }).success,
    ).toBe(false);
  });
});

describe("the instant a sample verb takes", () => {
  const at = overlayToolContracts["studio.overlay.sampleAt"].input;
  const asked = { lngLat: [6.86, 45.83], overlay: "temperature" };

  test("is an RFC 3339 timestamp with a Z or an offset, and nothing looser", () => {
    expect(at.safeParse({ ...asked, timestamp: "2026-01-10T06:00:00Z" }).success).toBe(true);
    expect(at.safeParse({ ...asked, timestamp: "2026-01-10T06:00:00+01:00" }).success).toBe(true);
    expect(at.safeParse({ ...asked, timestamp: "2026-01-10T06:00:00" }).success).toBe(false);
    expect(at.safeParse({ ...asked, timestamp: "2026-01-10" }).success).toBe(false);
    expect(at.safeParse({ ...asked, timestamp: 1_768_024_800 }).success).toBe(false);
  });
});

describe("what a gated overlay verb says of a viewer it refuses", () => {
  // The scope's answer withholds an overlay for one of two reasons, the organization's agreement
  // and, under a publishable key, its safety rules, so a description that named the agreement
  // alone would send a licensee whose allowlist admits no overlay to the wrong cause.
  test.each([
    "studio.overlay.enrichment.set",
    "studio.overlay.sampleAlongSegment",
    "studio.overlay.sampleAt",
    "studio.overlay.set",
  ] as const)("%s names both causes of an `upgrade-required`", (name) => {
    const { description } = overlayToolContracts[name];

    expect(description).toContain("`upgrade-required`");
    expect(description).toContain(
      "follows the organization's agreement and, under a publishable key, its safety rules (the overlay allowlist)",
    );
    expect(description).not.toContain("whose agreement includes Map Studio");
  });
});

describe("what a sample verb says of an overlay the map has not drawn", () => {
  test.each(["studio.overlay.sampleAt", "studio.overlay.sampleAlongSegment"] as const)(
    "%s names the refusal and what to do about it",
    (name) => {
      expect(overlayToolContracts[name].description).toContain(
        "Returns `no-map` when the map has not drawn the overlay yet: ask again.",
      );
    },
  );
});
