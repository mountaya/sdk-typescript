import { harnessPorts } from "./harnesses.js";
import { harnessConfig } from "./viteHarness.js";

// The studio-edit harness: the same client, driving its segment-edit surface against the real
// terra-draw runtime. A sibling of the map harness on a distinct port.
export default harnessConfig("fixtures/studio-edit", harnessPorts["studio-edit"]);
