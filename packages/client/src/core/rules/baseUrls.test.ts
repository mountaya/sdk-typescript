import { describe, expect, it } from "vite-plus/test";

import { defaultBaseUrls } from "./transport.js";

/**
 * The default hosts, as far as this repository can check them on its own.
 *
 * `tiles` and `rest` are each the `servers` entry of their own public bundle, and `data` has none
 * to read because the Data API is reached through a per-environment URL. All three comparisons
 * against those bundles live in `scripts/check/contract/contract-checkout.test.mjs`, outside the
 * task graph.
 *
 * **Here they would be unreliable.** A package suite's cache key is built from the package's
 * own inputs and the root files `ROOT_INPUTS` names; a checkout beside the repository is
 * neither, so editing `../schemas/openapi/api.yaml` and re-running `npm test` would replay a
 * cache hit and report that the default still matched: a correct comparison on the wrong
 * schedule.
 *
 * What this suite holds is the shape of the object itself, which is a property of this package.
 */
describe("defaultBaseUrls", () => {
  it("names one host per surface and no others", () => {
    // The surfaces are a closed set and the object is a `Record` over it, so a surface added
    // without a default is a type error. What this catches is the other direction: a leftover
    // key for a surface that is gone, which types fine and sends calls nowhere.
    expect(Object.keys(defaultBaseUrls).sort()).toStrictEqual(["data", "rest", "tiles"]);
  });

  it("gives every surface an absolute https origin with no trailing slash", () => {
    // A path or a trailing slash here becomes a double slash in every URL the transport builds,
    // and a double slash is a 404 on some routers and a redirect on others, which is to say it
    // fails differently per surface, in a way no single test downstream would catch.
    for (const [surface, url] of Object.entries(defaultBaseUrls)) {
      expect(url, surface).toMatch(/^https:\/\/[^/]+$/);
    }
  });
});
