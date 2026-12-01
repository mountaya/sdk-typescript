import { describe, expect, it } from "vite-plus/test";

import clientManifest from "../../../../client/package.json" with { type: "json" };
import manifest from "../../../package.json" with { type: "json" };
import { CLIENT_HEADER_VALUE } from "./clientHeader.js";

describe("what a claimed request names the SDK as", () => {
  it("is the SDK's name and the version @mountaya/client is published at", () => {
    // Read from this package's own manifest, since the client is a type-only peer here: the
    // release train publishes both at one version, so the two answers are one.
    expect(CLIENT_HEADER_VALUE).toBe(`mountaya-typescript/${clientManifest.version}`);
    expect(CLIENT_HEADER_VALUE).toBe(`mountaya-typescript/${manifest.version}`);
  });
});
