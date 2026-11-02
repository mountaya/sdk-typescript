import { harnessPorts } from "./harnesses.js";
import { harnessConfig } from "./viteHarness.js";

// The studio-video harness: a map built with preserveDrawingBuffer, driving the published frame
// capture against a real GL back buffer. A sibling of the map and edit harnesses on its own port.
export default harnessConfig("fixtures/studio-video", harnessPorts["studio-video"]);
