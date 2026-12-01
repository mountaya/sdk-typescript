import { describe, expect, test } from "vite-plus/test";

import type { RestSchema } from "@mountaya/client";

import { ENRICHMENT_CATEGORY_SLUG } from "./enrichment.js";
import { findOverlay } from "./overlays.js";

/** An overlay of the manifest, with the members the lookup reads and nothing a case asks of. */
const overlay = (slug: string): RestSchema.Overlay => ({ slug }) as RestSchema.Overlay;

/** A manifest of one classic category and the enrichment category, each holding `slugs`. */
const manifest = (
  classic: readonly string[],
  enrichment: readonly string[],
): Pick<RestSchema.Layers, "overlays"> => ({
  overlays: [
    { children: classic.map(overlay), slug: "weather" } as RestSchema.CategoryOverlays,
    {
      children: enrichment.map(overlay),
      slug: ENRICHMENT_CATEGORY_SLUG,
    } as RestSchema.CategoryOverlays,
  ],
});

describe("findOverlay", () => {
  const layers = manifest(["rain", "snow"], ["hillshade", "pois"]);

  test("answers the manifest's own entry for a slug, of either kind when none is named", () => {
    expect(findOverlay(layers, "snow")).toBe(layers.overlays[0]?.children[1]);
    expect(findOverlay(layers, "hillshade")).toBe(layers.overlays[1]?.children[0]);
  });

  test("answers an overlay of the kind it is asked for, and null for one of the other kind", () => {
    expect(findOverlay(layers, "rain", "classic")?.slug).toBe("rain");
    expect(findOverlay(layers, "pois", "enrichment")?.slug).toBe("pois");
    expect(findOverlay(layers, "rain", "enrichment")).toBeNull();
    expect(findOverlay(layers, "pois", "classic")).toBeNull();
  });

  test("answers null for a slug the manifest does not hold, and for an empty one", () => {
    expect(findOverlay(layers, "fog")).toBeNull();
    expect(findOverlay(layers, "")).toBeNull();
  });

  test("answers the first entry in the manifest's order where two categories hold one slug", () => {
    const twice = manifest(["shared"], ["shared"]);

    expect(findOverlay(twice, "shared")).toBe(twice.overlays[0]?.children[0]);
    expect(findOverlay(twice, "shared", "enrichment")).toBe(twice.overlays[1]?.children[0]);
  });
});
