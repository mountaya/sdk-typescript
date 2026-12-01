import { harnessPorts } from "./harnesses.js";
import { builtHarnessConfig } from "./viteHarness.js";

// The built-map harness: a real MountayaMap out of the packages' builds, pre-bundled by the dependency
// optimizer as an application's own development server does. Its own port, as every harness has.
export default builtHarnessConfig("fixtures/built-map", harnessPorts["built-map"], [
  "@mountaya/client",
  "@mountaya/elements",
]);
