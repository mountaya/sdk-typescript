import { describe, expect, it } from "vite-plus/test";

import packageJson from "../package.json" with { type: "json" };

/**
 * What this package's manifest says that no rule can derive.
 *
 * The packaging rules every published package here keeps (condition order, the `.d.cts` twin, the
 * scoped source condition, `files`, `typesVersions`, the dependency pinning policy, the Node floor)
 * are asserted for all of them at once in `scripts/check/packaging/packaging.test.mjs`, from each
 * manifest on disk. A rule vendored into a file like this one in every package fails the day a
 * package ships without its copy.
 *
 * What is left here is the exception, and `scripts/check/packaging/packaging.test.mjs` fails if a
 * rule it owns grows back in this file.
 */

describe("@mountaya/client-react packaging", () => {
  it("publishes the root and the directive-free ./query entry, and nothing beside them", () => {
    // The shared suite derives its `typesVersions` rule from whatever subpaths a manifest
    // declares, so it would follow this package into another entry without comment. That is
    // right for a rule and wrong for this package: the React bindings are one surface (a
    // provider, a session, the hooks over them), and a subpath dividing that surface is a design
    // decision rather than a packaging detail.
    //
    // `./query` divides nothing. It publishes the key builders and read options the root
    // republishes, with no React behind them, because the root is marked `"use client"` and a
    // Server Component cannot call a function a client module exports: it receives a reference
    // instead. That boundary is a runtime's, and only an entry point can draw one.
    //
    // Pinned so the next entry is a decision taken deliberately. Whoever adds it edits this
    // line, and the shared suite then requires the `typesVersions` key a legacy resolver needs.
    expect(Object.keys(packageJson.exports)).toEqual([".", "./query", "./package.json"]);
  });
});
