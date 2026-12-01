import { describe, expect, it } from "vite-plus/test";

import { isSameCredential, sentCredentialOf } from "./sentCredential.js";
import { createTransformRequest } from "./transformRequest.js";

const TILE = "https://tiles.mountaya.com/v1/itineraries/12/2093/1425";
const THIRD_PARTY = "https://demotiles.maplibre.org/tiles/12/2093/1425.pbf";

describe("the credential a request left with", () => {
  it("is what the transform attached, header by header", () => {
    // Read off what the transform answers, so a header it names otherwise is a credential this
    // reads nothing of, and the case fails.
    expect(sentCredentialOf(createTransformRequest({ publishableKey: "pk_live_1" })(TILE))).toEqual(
      { publishableKey: "pk_live_1", sessionToken: undefined, shareToken: undefined },
    );
    expect(
      sentCredentialOf(
        createTransformRequest({ publishableKey: "pk_live_1", sessionToken: () => "sess_1" })(TILE),
      ),
    ).toEqual({ publishableKey: "pk_live_1", sessionToken: "sess_1", shareToken: undefined });
    expect(
      sentCredentialOf(createTransformRequest({ cookie: true, shareToken: "share_1" })(TILE)),
    ).toEqual({ publishableKey: undefined, sessionToken: undefined, shareToken: "share_1" });
  });

  it("is none for a request that carries no key and no token", () => {
    // Bound elsewhere, the request carries nothing of the credential; under the cookie alone, it
    // carries one no header holds, which the page cannot read.
    expect(
      sentCredentialOf(createTransformRequest({ publishableKey: "pk_live_1" })(THIRD_PARTY)),
    ).toBe(undefined);
    expect(sentCredentialOf(createTransformRequest({ cookie: true })(TILE))).toBe(undefined);
    expect(sentCredentialOf({ url: TILE })).toBe(undefined);
  });

  it("reads a header's name without regard to case", () => {
    expect(
      sentCredentialOf({
        headers: { "x-api-key": "pk_live_1", "X-SESSION-TOKEN": "sess_1" },
        url: TILE,
      }),
    ).toEqual({ publishableKey: "pk_live_1", sessionToken: "sess_1", shareToken: undefined });
  });

  it("is the same as another only where every header carried the same value or was left off", () => {
    const keyAlone = {
      publishableKey: "pk_live_1",
      sessionToken: undefined,
      shareToken: undefined,
    };
    const first = { ...keyAlone, sessionToken: "sess_1" };

    expect(isSameCredential(first, { ...keyAlone, sessionToken: "sess_1" })).toBe(true);
    // A token replaced, and a token minted after the request left under the key alone.
    expect(isSameCredential(first, { ...keyAlone, sessionToken: "sess_2" })).toBe(false);
    expect(isSameCredential(keyAlone, first)).toBe(false);
    expect(
      isSameCredential(keyAlone, {
        publishableKey: undefined,
        sessionToken: undefined,
        shareToken: "share_1",
      }),
    ).toBe(false);
  });
});
