import { describe, expect, it } from "vite-plus/test";

import { SENT_CREDENTIALS_KEPT } from "../../auth/rules/sentCredential.js";
import { createTransformRequest } from "../../auth/rules/transformRequest.js";
import { SentCredentialsEngine } from "./sentCredentials.js";

const TILE = "https://tiles.mountaya.com/v1/zones/12/2130/1462";
const STYLE = "https://tiles.mountaya.com/v1/styles/outdoors.json";

/**
 * engineOver builds the engine over a transform whose session token is read from `token` at each
 * request, as the map's own transform reads its client's, and answers it with the setter that
 * replaces the token.
 */
const engineOver = (first?: string) => {
  let token = first;
  const engine = new SentCredentialsEngine(
    createTransformRequest({ publishableKey: "pk_live_1", sessionToken: () => token }),
  );

  return {
    engine,
    replaceToken: (next: string | undefined) => {
      token = next;
    },
  };
};

/** tile answers the address of a tile of its own for each index. */
const tile = (index: number): string => `https://tiles.mountaya.com/v1/zones/12/${index}/0`;

describe("the credential each claimed request left with", () => {
  it("answers each request as the map's own transform answered it", () => {
    const claim = createTransformRequest({ publishableKey: "pk_live_1" });
    const { transform } = new SentCredentialsEngine(claim);

    expect(transform(TILE, "Tile")).toEqual(claim(TILE, "Tile"));
  });

  it("holds a request that left with a token since replaced as superseded", () => {
    const { engine, replaceToken } = engineOver("sess_1");
    engine.transform(STYLE, "Style");

    expect(engine.isSuperseded(STYLE)).toBe(false);

    replaceToken("sess_2");

    expect(engine.isSuperseded(STYLE)).toBe(true);
    // The address MapLibre asked for, which a style is asked for again by.
    expect(engine.askedFor(STYLE)).toBe(STYLE);
  });

  it("holds a request that left under the key alone, before the first token, as superseded", () => {
    const { engine, replaceToken } = engineOver(undefined);
    engine.transform(TILE, "Tile");
    replaceToken("sess_1");

    expect(engine.isSuperseded(TILE)).toBe(true);
  });

  it("answers for the latest request to an address", () => {
    // The tile asked for again under the token sent now answers for the address from then on.
    const { engine, replaceToken } = engineOver("sess_1");
    engine.transform(TILE, "Tile");
    replaceToken("sess_2");
    engine.transform(TILE, "Tile");

    expect(engine.isSuperseded(TILE)).toBe(false);
  });

  it("keeps nothing of a request it does not claim, nor of one that carries no key and no token", () => {
    const { engine, replaceToken } = engineOver("sess_1");
    const elsewhere = "https://demotiles.maplibre.org/tiles/12/2093/1425.pbf";
    engine.transform(elsewhere, "Tile");
    replaceToken("sess_2");

    expect(engine.isSuperseded(elsewhere)).toBe(false);
    expect(engine.askedFor(elsewhere)).toBeUndefined();

    // A cookie rides the request, and the page cannot read it.
    const cookie = new SentCredentialsEngine(createTransformRequest({ cookie: true }));
    cookie.transform(TILE, "Tile");

    expect(cookie.isSuperseded(TILE)).toBe(false);
    expect(cookie.askedFor(TILE)).toBeUndefined();
  });

  it("holds no request as superseded while the credential sent now cannot be read", () => {
    let fails = false;
    const engine = new SentCredentialsEngine(
      createTransformRequest({
        publishableKey: "pk_live_1",
        sessionToken: () => {
          if (fails) {
            throw new Error("no session");
          }

          return "sess_1";
        },
      }),
    );
    engine.transform(TILE, "Tile");
    fails = true;

    expect(engine.isSuperseded(TILE)).toBe(false);
  });

  it("keeps the newest requests, dropping the oldest past what it keeps", () => {
    const { engine, replaceToken } = engineOver("sess_1");
    for (let index = 0; index <= SENT_CREDENTIALS_KEPT; index += 1) {
      engine.transform(tile(index), "Tile");
    }
    replaceToken("sess_2");

    // The first request is dropped, so nothing tells it apart; the second and the last are kept.
    expect(engine.isSuperseded(tile(0))).toBe(false);
    expect(engine.askedFor(tile(0))).toBeUndefined();
    expect(engine.isSuperseded(tile(1))).toBe(true);
    expect(engine.isSuperseded(tile(SENT_CREDENTIALS_KEPT))).toBe(true);
  });

  it("keeps a request asked for again as the newest", () => {
    const { engine, replaceToken } = engineOver("sess_1");
    for (let index = 0; index < SENT_CREDENTIALS_KEPT; index += 1) {
      engine.transform(tile(index), "Tile");
    }
    // The oldest asked for again, then one more: the one dropped is the second oldest.
    engine.transform(tile(0), "Tile");
    engine.transform(tile(SENT_CREDENTIALS_KEPT), "Tile");
    replaceToken("sess_2");

    expect(engine.isSuperseded(tile(0))).toBe(true);
    expect(engine.isSuperseded(tile(1))).toBe(false);
  });
});
