import { harnessPorts } from "./harnesses.js";
import { harnessConfig } from "./viteHarness.js";

// The base-map switch harness: a real MountayaMap whose every request the spec answers, so a
// style document lands when a case says so. Its own port, so it contends with no other harness.
export default harnessConfig("fixtures/map-swap", harnessPorts["map-swap"]);
