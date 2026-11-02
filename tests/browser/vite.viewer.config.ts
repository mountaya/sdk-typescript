import { harnessPorts } from "./harnesses.js";
import { harnessConfig } from "./viteHarness.js";

// The studio-viewer harness: the assembled read-only studio, mounted the way a share page or an
// iframe mounts it, over a real map and an in-page API. A sibling of the others on its own port.
export default harnessConfig("fixtures/studio-viewer", harnessPorts["studio-viewer"]);
