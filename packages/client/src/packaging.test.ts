import { describe, expect, it } from "vite-plus/test";

import packageJson from "../package.json" with { type: "json" };

/**
 * What this package's manifest says that no rule can derive.
 *
 * The packaging rules every published package here keeps (condition order, the `.d.cts` twin, the
 * scoped source condition, `files`, `typesVersions`, the dependency pinning policy, the Node floor)
 * are asserted for all of them at once in `scripts/check/packaging/packaging.test.mjs`, from each
 * manifest on disk. A rule vendored into a file like this one in every package fails the way a
 * vendored rule does: a package ships without its copy.
 *
 * What is here is the exception, and `scripts/check/packaging/packaging.test.mjs` fails if a rule
 * it owns grows back in this file.
 */

describe("@mountaya/client packaging", () => {
  it("declares no peer at all, so there is no range to get wrong", () => {
    // The shared suite bounds every peer below the next major, because `>=0.1.0` accepts a
    // future 2.0.0 and npm resolves the breaking major as satisfying it. This package has no
    // peers to bound: it is the root of the family, and the only package here that could
    // truthfully say so.
    //
    // Asserting the absence rather than letting the shared loop iterate nothing is what makes
    // adding one a decision: this fails, and whoever adds it writes the bounded range
    // deliberately. A loop over an empty object reports a gate where there is none.
    expect("peerDependencies" in packageJson).toBe(false);
  });
});
