import { describe, expect, test } from "vite-plus/test";

import type { RestSchema } from "@mountaya/client";

import { MountayaElementsNotFoundError } from "../../errors/rules/errors.js";
import { requireOverlay } from "./overlayLookup.js";

/** An overlay named by its slug alone, which is all the lookup reads of it. */
const named = (slug: string) => ({ slug }) as unknown as RestSchema.Overlay;

const layers = {
  overlays: [
    { children: [named("slope"), named("aspect")], slug: "conditions" },
    { children: [named("hillshade")], slug: "enrichment" },
  ],
} as unknown as Pick<RestSchema.Layers, "overlays">;

describe("requireOverlay", () => {
  test("answers the manifest's own entry for an overlay of the kind asked for", () => {
    expect(requireOverlay(layers, "aspect", "classic")).toEqual(named("aspect"));
    expect(requireOverlay(layers, "hillshade", "enrichment")).toEqual(named("hillshade"));
  });

  test.each([
    [
      "a slug the manifest does not hold",
      "typo",
      "classic",
      'No classic overlay named "typo". Available: slope, aspect.',
    ],
    [
      "an enrichment asked for as a classic overlay",
      "hillshade",
      "classic",
      'No classic overlay named "hillshade": it is an enrichment, which addEnrichment draws. Available: slope, aspect.',
    ],
    [
      "a classic overlay asked for as an enrichment",
      "slope",
      "enrichment",
      'No enrichment named "slope": it is a classic overlay, which setOverlay draws. Available: hillshade.',
    ],
  ] as const)(
    "refuses %s, naming the overlays of the kind asked for",
    (_what, slug, kind, message) => {
      const read = () => requireOverlay(layers, slug, kind);

      expect(read).toThrow(MountayaElementsNotFoundError);
      expect(read).toThrow(message);
    },
  );
});
