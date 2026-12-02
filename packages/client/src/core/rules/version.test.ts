import { describe, expect, it } from "vite-plus/test";

import { SCHEMA_VERSION } from "./version.gen.js";

/**
 * The contract tag this client claims to speak, checked as far as this repository can see.
 *
 * The package's own semver moves for its own reasons (a bug fix, a new hook) and says
 * nothing about which version of `mountaya/schemas` the generated surfaces came from.
 * SCHEMA_VERSION is the answer to "against which contract".
 *
 * It is generated into version.gen.ts by the same script that writes the schema files, and read
 * from the contract repository's own VERSION. A hand-written constant beside generated code is
 * the shape that goes stale: a regeneration against a newer tag changes every schema file and
 * leaves that one alone, and nothing about the result fails to compile.
 *
 * **The comparison against that VERSION file is not here, and that is the point.** Here it would be
 * a gate reporting on a neighbour it had not looked at: a package suite runs under `npm test`,
 * whose cache key is built from the package's own inputs and the root files `ROOT_INPUTS` names. A
 * checkout beside the repository is neither, so updating it and re-running `npm test` would replay
 * a cache hit and print a pass. It lives in `scripts/check/contract/contract-checkout.test.mjs`,
 * outside the task graph entirely, beside the conformance suite that reads the same checkout.
 *
 * What is here is what this repository can answer on its own.
 */
describe("SCHEMA_VERSION", () => {
  it("is spelled as a tag, the way the schemas repository writes it", () => {
    // Runs everywhere, including where the comparison in the root suite cannot: a bare "0.1.0"
    // would still match a tag by eye and never match one by string, and a generator that
    // dropped the prefix would produce a constant that reads right in every file that shows it.
    expect(SCHEMA_VERSION).toMatch(/^v\d+\.\d+\.\d+$/);
  });
});
