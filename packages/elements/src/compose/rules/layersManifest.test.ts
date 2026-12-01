import { expect, test } from "vite-plus/test";

import { LAYERS_MANIFEST_PATH, layersManifestAddress } from "./layersManifest.js";

test("the manifest's address is the Tile API's with the manifest's path joined on", () => {
  expect(LAYERS_MANIFEST_PATH).toBe("/v1/tile-layers");
  expect(layersManifestAddress("https://tiles.test")).toBe("https://tiles.test/v1/tile-layers");
  // No slash doubled, however many the address ends with.
  expect(layersManifestAddress("https://tiles.test//")).toBe("https://tiles.test/v1/tile-layers");
  expect(layersManifestAddress("/tiles")).toBe("/tiles/v1/tile-layers");
});
