import { harnessPorts } from "./harnesses.js";
import { harnessConfig } from "./viteHarness.js";

// The studio-map harness: the production MapLibreClient over an inline-GeoJSON, inline-style
// scene with no tile network. Its own port so a map run and an edit run never contend.
export default harnessConfig("fixtures/studio-map", harnessPorts["studio-map"]);
