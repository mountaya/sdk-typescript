import { harnessPorts } from "./harnesses.js";
import { harnessConfig } from "./viteHarness.js";

// The studio-profile harness: the published elevation-profile parts, laid out by a real browser
// so a crowding decision is taken over measured text. A sibling of the others on its own port.
export default harnessConfig("fixtures/studio-profile", harnessPorts["studio-profile"]);
