import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import clientManifest from "../../../../client/package.json" with { type: "json" };
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { createTransformRequest } from "./transformRequest.js";

const TILE = "https://tiles.mountaya.com/v1/itineraries/12/2093/1425";
const THIRD_PARTY = "https://demotiles.maplibre.org/tiles/12/2093/1425.pbf";

/**
 * The header every request the transform claims names the SDK in, beside whatever credential
 * it attaches: the version `@mountaya/client` is published at, which every `@mountaya/*` package
 * shares.
 */
const sdkHeader = { "X-Mountaya-Client": `mountaya-typescript/${clientManifest.version}` };

/** What a call throws, or `undefined` when it returns. */
const caught = (call: () => unknown): unknown => {
  try {
    call();
  } catch (error) {
    return error;
  }

  return undefined;
};

describe("createTransformRequest", () => {
  it("attaches the publishable key to a Mountaya tile request", () => {
    const transform = createTransformRequest({ publishableKey: "pk_live_1" });

    expect(transform(TILE).headers).toEqual({ ...sdkHeader, "X-API-Key": "pk_live_1" });
  });

  it("NEVER sends the credential to a third-party origin", () => {
    // The security posture of this whole function. transformRequest runs for every
    // request MapLibre makes, including basemap tiles and fonts from other hosts, so an
    // unconditional header would hand the key to every origin in the style.
    const transform = createTransformRequest({ publishableKey: "pk_live_1" });

    expect(transform(THIRD_PARTY).headers).toBeUndefined();
  });

  it.each([
    ["Style", "https://tiles.mountaya.com/v1/terrains/topo/light/style"],
    ["Source", "https://tiles.mountaya.com/v1/terrains/topo/light/tiles.json"],
    ["Tile", "https://tiles.mountaya.com/v1/terrains/topo/light/12/2093/1425"],
    ["SpriteJSON", "https://tiles.mountaya.com/v1/terrains/topo/light/sprites/sprite.json"],
    ["SpriteImage", "https://tiles.mountaya.com/v1/terrains/topo/light/sprites/sprite@2x.png"],
    [
      "Glyphs",
      "https://tiles.mountaya.com/v1/terrains/topo/light/glyphs/Noto%20Sans%20Regular/0-255",
    ],
    ["Source", "https://tiles.mountaya.com/v1/elevation/tiles.json"],
    ["Tile", "https://tiles.mountaya.com/v1/elevation/12/2093/1425"],
  ])(
    "attaches the credential to the terrain the Tile API proxies, as a %s request",
    (type, url) => {
      // The base maps, their sprites and glyphs and the elevation raster are the Tile API's own
      // addresses, which proxy MapTiler under the overlay tiles' credential rules: whatever
      // MapLibre fetches them as, each carries the key and the session token as a tile does.
      const transform = createTransformRequest({
        publishableKey: "pk_live_1",
        sessionToken: "sess_1",
      });

      expect(transform(url, type).headers).toEqual({
        ...sdkHeader,
        "X-API-Key": "pk_live_1",
        "X-Session-Token": "sess_1",
      });
    },
  );

  it("NEVER sends the credential to MapTiler, whose addresses a style no longer carries", () => {
    const transform = createTransformRequest({ publishableKey: "pk_live_1" });

    for (const [url, type] of [
      ["https://api.maptiler.com/maps/outdoor-v2/style.json", "Style"],
      ["https://api.maptiler.com/fonts/Noto%20Sans%20Regular/0-255.pbf", "Glyphs"],
    ] as const) {
      expect(transform(url, type).headers, url).toBeUndefined();
    }
  });

  it("leaves relative URLs alone", () => {
    // Sprites and glyphs are routinely same-origin and relative. Treating an unparseable
    // URL as Mountaya would leak the key to the application's own host by accident.
    const transform = createTransformRequest({ publishableKey: "pk_live_1" });

    expect(transform("/sprites/basemap.png").headers).toBeUndefined();
  });

  it("sends the session token ALONGSIDE the key", () => {
    const transform = createTransformRequest({
      publishableKey: "pk_live_1",
      sessionToken: "sess_1",
    });

    expect(transform(TILE).headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
      "X-Session-Token": "sess_1",
    });
  });

  it("sends a share token INSTEAD of the key, never both", () => {
    // Sending both is a 401 from the API.
    const transform = createTransformRequest({
      publishableKey: "pk_live_1",
      shareToken: "share_1",
    });

    expect(transform(TILE).headers).toEqual({ ...sdkHeader, "X-Share-Token": "share_1" });
  });

  it("honours a custom origin, for a local stack or a proxy", () => {
    const transform = createTransformRequest({
      origins: ["http://localhost:8083"],
      publishableKey: "pk_live_1",
    });

    expect(transform("http://localhost:8083/v1/zones/1/2/3").headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
    // And the default host is not trusted once overridden.
    expect(transform(TILE).headers).toBeUndefined();
  });

  it("chains an application's own transform, whose statement stands on a request bound elsewhere", () => {
    const transform = createTransformRequest({
      next: (url) => ({ credentials: "include", headers: { "X-Trace": "1" }, url }),
      publishableKey: "pk_live_1",
    });

    expect(transform(TILE).headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
      "X-Trace": "1",
    });
    expect(transform(THIRD_PARTY)).toEqual({
      credentials: "include",
      headers: { "X-Trace": "1" },
      url: THIRD_PARTY,
    });
  });

  it("reads the claim against the address the chained transform answers, never the one it was handed", () => {
    const away = createTransformRequest({
      next: () => ({ url: THIRD_PARTY }),
      publishableKey: "pk_live_1",
    });
    const toward = createTransformRequest({
      next: () => ({ url: TILE }),
      publishableKey: "pk_live_1",
    });

    // A tile request the application sends elsewhere leaves with no credential.
    expect(away(TILE)).toEqual({ url: THIRD_PARTY });
    // And one it sends to the Tile API is claimed there.
    expect(toward(THIRD_PARTY)).toEqual({
      credentials: "omit",
      headers: { ...sdkHeader, "X-API-Key": "pk_live_1" },
      url: TILE,
    });
  });

  it("names the SDK alone with no credential, and leaves a request it does not claim as it is", () => {
    const transform = createTransformRequest();

    // The page's cookies stay off the claimed request all the same: nobody's request is nobody's.
    expect(transform(TILE)).toEqual({ credentials: "omit", headers: sdkHeader, url: TILE });
    expect(transform(THIRD_PARTY)).toEqual({ url: THIRD_PARTY });
  });
});

describe("createTransformRequest, the SDK a request names", () => {
  it("names it on every request it claims, under every credential and under none", () => {
    for (const credential of [
      {},
      { publishableKey: "pk_live_1" },
      { publishableKey: "pk_live_1", sessionToken: "sess_1" },
      { shareToken: "share_1" },
      { cookie: true },
      { cookie: true, shareToken: "share_1" },
    ]) {
      const transform = createTransformRequest(credential);

      expect(transform(TILE).headers?.["X-Mountaya-Client"]).toBe(sdkHeader["X-Mountaya-Client"]);
    }
  });

  it("names it on no request it does not claim, as it attaches no credential there", () => {
    const transform = createTransformRequest({ language: "fr", publishableKey: "pk_live_1" });

    expect(transform(THIRD_PARTY)).toEqual({ url: THIRD_PARTY });
    expect(transform("https://api.maptiler.com/maps/outdoor-v2/style.json", "Style")).toEqual({
      url: "https://api.maptiler.com/maps/outdoor-v2/style.json",
    });
  });

  it("names it under the scoped credential and under the default one alike", () => {
    const transform = createTransformRequest({
      publishableKey: "pk_viewer",
      scoped: { credential: { shareToken: "share_1" }, pathPrefix: "/v1/itineraries/abc" },
    });

    expect(transform("https://tiles.mountaya.com/v1/itineraries/abc/1/2/3").headers).toEqual({
      ...sdkHeader,
      "X-Share-Token": "share_1",
    });
    expect(transform(TILE).headers).toEqual({ ...sdkHeader, "X-API-Key": "pk_viewer" });
  });

  it("yields to the same header a chained transform set, in any case, as it does a credential", () => {
    const transform = createTransformRequest({
      next: (url) => ({ headers: { "x-mountaya-client": "my-app/1.0" }, url }),
      publishableKey: "pk_live_1",
    });

    expect(transform(TILE).headers).toEqual({
      "X-API-Key": "pk_live_1",
      "x-mountaya-client": "my-app/1.0",
    });
  });
});

describe("createTransformRequest, cookie sessions", () => {
  it("sends the browser session to Mountaya and to nobody else", () => {
    const transform = createTransformRequest({ cookie: true });

    expect(transform(TILE).credentials).toBe("include");
    expect(transform(THIRD_PARTY).credentials).toBeUndefined();
  });

  it("rides alongside a share token rather than replacing it", () => {
    // The token authorizes the shared resource; the cookie is what lets the API
    // resolve the signed-in viewer's own access, so a viewer whose organization's agreement
    // includes an analysis gets it on a shared itinerary. Dropping either changes what the
    // visitor is served.
    const transform = createTransformRequest({ cookie: true, shareToken: "share_1" });

    const result = transform(TILE);
    expect(result.headers).toEqual({ ...sdkHeader, "X-Share-Token": "share_1" });
    expect(result.credentials).toBe("include");
  });
});

describe("createTransformRequest, language", () => {
  it("states the application's language on Mountaya requests only", () => {
    const transform = createTransformRequest({ language: "fr", publishableKey: "pk_live_1" });

    expect(transform(TILE).headers).toEqual({
      ...sdkHeader,
      "Accept-Language": "fr",
      "X-API-Key": "pk_live_1",
    });
    expect(transform(THIRD_PARTY).headers).toBeUndefined();
  });

  it("yields to a header the chained transform already set", () => {
    const transform = createTransformRequest({
      language: "fr",
      next: (url) => ({ headers: { "Accept-Language": "de" }, url }),
    });

    expect(transform(TILE).headers?.["Accept-Language"]).toBe("de");
  });

  it("yields to a header the chained transform set in another case, as one header", () => {
    const transform = createTransformRequest({
      language: "fr",
      next: (url) => ({ headers: { "accept-language": "de", "x-api-key": "theirs" }, url }),
      publishableKey: "pk_live_1",
    });

    const { headers } = transform(TILE);

    // Read as fetch reads them: two keys that differ by case alone are joined into one value.
    const sent = new Headers(headers);
    expect(sent.get("accept-language")).toBe("de");
    expect(sent.get("x-api-key")).toBe("theirs");
    expect(headers).toEqual({ ...sdkHeader, "accept-language": "de", "x-api-key": "theirs" });
  });
});

describe("createTransformRequest, base URLs", () => {
  const PROXY = "https://example.test/tiles";

  it("claims a tile API mounted under a path, which an origin cannot express", () => {
    const transform = createTransformRequest({
      baseUrls: [PROXY],
      publishableKey: "pk_live_1",
    });

    expect(transform(`${PROXY}/v1/itineraries/12/2093/1425`).headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
  });

  it("narrows rather than widens: a sibling path on the same host is not claimed", () => {
    // The whole point of a prefix over an origin. If `origins` kept defaulting alongside
    // it, a key scoped to one mount would also reach everything else the host serves.
    const transform = createTransformRequest({
      baseUrls: [PROXY],
      publishableKey: "pk_live_1",
    });

    expect(transform("https://example.test/private/report").headers).toBeUndefined();
    expect(transform(TILE).headers).toBeUndefined();
  });

  it("tolerates a trailing slash on the configured base", () => {
    const transform = createTransformRequest({
      baseUrls: [`${PROXY}/`],
      publishableKey: "pk_live_1",
    });

    expect(transform(`${PROXY}/v1/zones/1/2/3`).headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
  });
});

describe("createTransformRequest, a scoped credential", () => {
  const scoped = {
    credential: { cookie: true, shareToken: "share_1" },
    pathPrefix: "/v1/itineraries/abc",
  };

  it("sends the scoped credential to its own resource and the default to the rest", () => {
    // One map paints one resource under a credential of its own, beside overlays the default
    // credential reads: the prefix decides which of the two a request is sent under.
    const transform = createTransformRequest({ cookie: true, scoped: scoped });

    const shared = transform("https://tiles.mountaya.com/v1/itineraries/abc/12/2093/1425");
    expect(shared.headers).toEqual({ ...sdkHeader, "X-Share-Token": "share_1" });

    // The default credential is the cookie alone, which no header carries.
    const overlay = transform("https://tiles.mountaya.com/v1/overlays/wind/12/2093/1425");
    expect(overlay.headers).toEqual(sdkHeader);
    expect(overlay.credentials).toBe("include");
  });

  it("resolves the path prefix under whichever base claimed the request", () => {
    const transform = createTransformRequest({
      baseUrls: ["https://example.test/tiles"],
      cookie: true,
      scoped: scoped,
    });

    expect(transform("https://example.test/tiles/v1/itineraries/abc/12/2093/1425").headers).toEqual(
      { ...sdkHeader, "X-Share-Token": "share_1" },
    );
    expect(
      transform("https://example.test/tiles/v1/itineraries/other/12/2093/1425").headers,
    ).toEqual(sdkHeader);
  });

  it("leaves a third-party request alone even when it matches the prefix", () => {
    const transform = createTransformRequest({ scoped: scoped, shareToken: "share_1" });

    expect(transform("https://evil.test/v1/itineraries/abc/1/2/3")).toEqual({
      url: "https://evil.test/v1/itineraries/abc/1/2/3",
    });
  });
});

describe("createTransformRequest, a session token held as a function", () => {
  it("calls it on every request it claims, so a rotation reaches the next tile", () => {
    // One transform for the map's life: the token is read when MapLibre asks, never copied
    // when the transform is built.
    let current = "sess_1";
    const transform = createTransformRequest({
      publishableKey: "pk_live_1",
      sessionToken: () => current,
    });

    expect(transform(TILE).headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
      "X-Session-Token": "sess_1",
    });

    current = "sess_2";

    expect(transform(TILE).headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
      "X-Session-Token": "sess_2",
    });
  });

  it("never calls it for a request it does not claim, nor while building the transform", () => {
    const sessionToken = vi.fn(() => "sess_1");
    const transform = createTransformRequest({ publishableKey: "pk_live_1", sessionToken });

    transform(THIRD_PARTY);
    transform("/sprites/basemap.png");

    expect(sessionToken).not.toHaveBeenCalled();
  });

  it("sends the key alone while it answers undefined", () => {
    // Before the first mint lands. The key still reaches the tiles it authorizes on its own.
    const transform = createTransformRequest({
      publishableKey: "pk_live_1",
      sessionToken: () => undefined,
    });

    expect(transform(TILE).headers).toEqual({ ...sdkHeader, "X-API-Key": "pk_live_1" });
  });

  it("never calls it beside a share token, which replaces the key it would accompany", () => {
    const sessionToken = vi.fn(() => "sess_1");
    const transform = createTransformRequest({
      publishableKey: "pk_live_1",
      sessionToken,
      shareToken: "share_1",
    });

    expect(transform(TILE).headers).toEqual({ ...sdkHeader, "X-Share-Token": "share_1" });
    expect(sessionToken).not.toHaveBeenCalled();
  });

  it("reads the scoped credential's function per request as well", () => {
    let current = "sess_1";
    const transform = createTransformRequest({
      publishableKey: "pk_viewer",
      scoped: {
        credential: { publishableKey: "pk_owner", sessionToken: () => current },
        pathPrefix: "/v1/itineraries/abc",
      },
    });
    const shared = "https://tiles.mountaya.com/v1/itineraries/abc/12/2093/1425";

    expect(transform(shared).headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_owner",
      "X-Session-Token": "sess_1",
    });

    current = "sess_2";

    expect(transform(shared).headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_owner",
      "X-Session-Token": "sess_2",
    });
  });
});

describe("createTransformRequest, what an entry claims", () => {
  /** The headers a transform over one `baseUrls` entry attaches to a URL, if any. */
  const headersUnder = (base: string, url: string): Record<string, string> | undefined =>
    createTransformRequest({ baseUrls: [base], publishableKey: "pk_live_1" })(url).headers;

  it.each([
    ["a host whose name starts with the base's", "https://example.test.evil.net/a.png"],
    ["a host the base stands before as a username", "https://example.test@evil.net/a.png"],
    ["a host that continues the base's last label", "https://example.testing/a.png"],
  ])("sends nothing to %s", (_label, url) => {
    expect(headersUnder("https://example.test", url)).toBeUndefined();
    // The trailing slash is what a consumer writes to say where the origin ends.
    expect(headersUnder("https://example.test/", url)).toBeUndefined();
  });

  it("sends nothing to a port that starts with the base's", () => {
    expect(headersUnder("http://localhost:80", "http://localhost:8080/a.png")).toBeUndefined();
  });

  it("claims a path under the base at a segment boundary, and no sibling that shares its characters", () => {
    const base = "https://example.test/tiles";

    expect(headersUnder(base, "https://example.test/tiles-private/x")).toBeUndefined();
    expect(headersUnder(base, "https://example.test/tilesets/x")).toBeUndefined();
    expect(headersUnder(base, "https://example.test/tiles")).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
    expect(headersUnder(base, "https://example.test/tiles?v=2")).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
    expect(headersUnder(base, "https://example.test/tiles/v1/zones/1/2/3")).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
  });

  it("reads a request's path as the browser sends it, dot segments resolved", () => {
    const base = "https://example.test/tiles";

    expect(headersUnder(base, "https://example.test/tiles/../private/x")).toBeUndefined();
    expect(headersUnder(base, "https://example.test/tiles/%2e%2e/private/x")).toBeUndefined();
    expect(headersUnder(base, "https://example.test/tiles/v1/../v2/x")).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
  });

  it("compares the origin as the parser reads it: the scheme's case, the host's and a default port are nothing", () => {
    expect(headersUnder("HTTPS://Example.TEST:443", "https://example.test/a.png")).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
    expect(headersUnder("https://example.test", "http://example.test/a.png")).toBeUndefined();
  });

  it("claims no host for a base that names none, where no page says which origin is its own", () => {
    // A base of "" or "/" is the page's own origin. It is every URL's first characters too.
    expect(headersUnder("", THIRD_PARTY)).toBeUndefined();
    expect(headersUnder("/", THIRD_PARTY)).toBeUndefined();
    expect(headersUnder("/tiles", "https://example.test/tiles/x")).toBeUndefined();
  });

  it("holds a scoped prefix to a segment boundary", () => {
    const transform = createTransformRequest({
      publishableKey: "pk_viewer",
      scoped: { credential: { shareToken: "share_1" }, pathPrefix: "/v1/itineraries/abc" },
    });

    expect(transform("https://tiles.mountaya.com/v1/itineraries/abcdef/1/2/3").headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_viewer",
    });
    expect(transform("https://tiles.mountaya.com/v1/itineraries/abc/1/2/3").headers).toEqual({
      ...sdkHeader,
      "X-Share-Token": "share_1",
    });
  });

  it("reads a scoped prefix written with its trailing slash as the directory it names", () => {
    const transform = createTransformRequest({
      publishableKey: "pk_viewer",
      scoped: { credential: { shareToken: "share_1" }, pathPrefix: "/v1/itineraries/" },
    });

    expect(transform("https://tiles.mountaya.com/v1/itineraries/abc/1/2/3").headers).toEqual({
      ...sdkHeader,
      "X-Share-Token": "share_1",
    });
    expect(transform("https://tiles.mountaya.com/v1/itineraries-archive/abc").headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_viewer",
    });
  });
});

describe("createTransformRequest, an origin as its caller writes it", () => {
  /** The headers a transform over one `origins` entry attaches to a URL, if any. */
  const headersFor = (origin: string, url: string): Record<string, string> | undefined =>
    createTransformRequest({ origins: [origin], publishableKey: "pk_live_1" })(url).headers;

  it("claims a tile request under an origin written with its trailing slash", () => {
    expect(headersFor("http://localhost:8080/", "http://localhost:8080/v1/zones/1/2/3")).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
  });

  it("claims a tile request under an entry that carries a path, and nothing beside that path", () => {
    const gateway = "https://gateway.example.test/tiles";

    expect(headersFor(gateway, "https://gateway.example.test/tiles/v1/zones/1/2/3")).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
    expect(headersFor(gateway, "https://gateway.example.test/tiles-private/x")).toBeUndefined();
    expect(headersFor(gateway, "https://gateway.example.test/account")).toBeUndefined();
  });

  it("claims no look-alike host", () => {
    expect(
      headersFor("https://example.test", "https://example.test.evil.net/a.png"),
    ).toBeUndefined();
  });

  describe("on a page", () => {
    beforeEach(() => {
      vi.stubGlobal("location", { href: "https://app.example.test/studio/trip?tab=map" });
    });

    it("reads a path as one on the page's own origin", () => {
      expect(headersFor("/tiles", "https://app.example.test/tiles/v1/zones/1/2/3")).toEqual({
        ...sdkHeader,
        "X-API-Key": "pk_live_1",
      });
      expect(headersFor("/tiles", "/tiles/v1/zones/1/2/3")).toEqual({
        ...sdkHeader,
        "X-API-Key": "pk_live_1",
      });
      expect(headersFor("/tiles", "/tiles-private/x")).toBeUndefined();
      expect(headersFor("/tiles", "https://other.example.test/tiles/x")).toBeUndefined();
    });

    it('reads "" as the page\'s own origin, whole', () => {
      expect(headersFor("", "https://app.example.test/v1/zones/1/2/3")).toEqual({
        ...sdkHeader,
        "X-API-Key": "pk_live_1",
      });
      expect(headersFor("", THIRD_PARTY)).toBeUndefined();
    });

    it("reads a relative request as the page resolves it", () => {
      const origin = "https://app.example.test";

      expect(headersFor(origin, "/v1/zones/1/2/3")).toEqual({
        ...sdkHeader,
        "X-API-Key": "pk_live_1",
      });
      expect(headersFor(origin, "sprites/basemap.png")).toEqual({
        ...sdkHeader,
        "X-API-Key": "pk_live_1",
      });
      // Two slashes open another host, on the page's scheme.
      expect(headersFor(origin, "//evil.example.test/v1/zones/1/2/3")).toBeUndefined();
      expect(headersFor(origin, "/\\evil.example.test/v1/zones/1/2/3")).toBeUndefined();
    });

    it("sends a relative request it claims to the absolute URL the claim was read against", () => {
      const transform = createTransformRequest({
        origins: ["https://app.example.test"],
        publishableKey: "pk_live_1",
      });

      // Whoever fetches it, a worker with an address of its own included, reaches that address.
      expect(transform("/v1/zones/1/2/3?v=2")).toEqual({
        credentials: "omit",
        headers: { ...sdkHeader, "X-API-Key": "pk_live_1" },
        url: "https://app.example.test/v1/zones/1/2/3?v=2",
      });
      expect(transform("sprites/basemap.png").url).toBe(
        "https://app.example.test/studio/sprites/basemap.png",
      );
    });

    it("reads a request that names the page's scheme and no host as the browser does, a path on the page's host", () => {
      // `https:/host/path` parses alone as a host. On an `https` page it is a path.
      const transform = createTransformRequest({ publishableKey: "pk_live_1" });

      expect(transform("https:/tiles.mountaya.com/v1/zones/1/2/3")).toEqual({
        url: "https:/tiles.mountaya.com/v1/zones/1/2/3",
      });
      expect(transform("https:tiles.mountaya.com/v1/zones/1/2/3").headers).toBeUndefined();
      // An entry for the page's own origin claims it, at the address it resolves to.
      expect(
        createTransformRequest({ origins: [""], publishableKey: "pk_live_1" })(
          "https:/v1/zones/1/2/3",
        ),
      ).toEqual({
        credentials: "omit",
        headers: { ...sdkHeader, "X-API-Key": "pk_live_1" },
        url: "https://app.example.test/v1/zones/1/2/3",
      });
    });

    it("leaves a relative request it does not claim as it was written", () => {
      const transform = createTransformRequest({ publishableKey: "pk_live_1" });

      expect(transform("/sprites/basemap.png")).toEqual({ url: "/sprites/basemap.png" });
    });

    describe("whose base element names another host", () => {
      beforeEach(() => {
        vi.stubGlobal("document", { baseURI: "https://cdn.example.test/assets/" });
      });

      it("sends no credential with a relative request, which leaves for the base's host", () => {
        // The page's own origin is the origin of its address: a base element does not move it.
        expect(headersFor("/tiles", "/tiles/v1/zones/1/2/3")).toBeUndefined();
        expect(headersFor("", "/tiles/v1/zones/1/2/3")).toBeUndefined();
        expect(headersFor("https://app.example.test", "sprites/basemap.png")).toBeUndefined();
      });

      it("still reads a path and an absolute request on the page's own origin as that origin", () => {
        expect(headersFor("/tiles", "https://app.example.test/tiles/v1/zones/1/2/3")).toEqual({
          ...sdkHeader,
          "X-API-Key": "pk_live_1",
        });
        expect(
          headersFor("/tiles", "https://cdn.example.test/tiles/v1/zones/1/2/3"),
        ).toBeUndefined();
      });

      it("claims a relative request under an entry that names the base's host, at the address it resolves to", () => {
        const transform = createTransformRequest({
          baseUrls: ["https://cdn.example.test/assets"],
          publishableKey: "pk_live_1",
        });

        expect(transform("sprites/basemap.png")).toEqual({
          credentials: "omit",
          headers: { ...sdkHeader, "X-API-Key": "pk_live_1" },
          url: "https://cdn.example.test/assets/sprites/basemap.png",
        });
        // A path from the root leaves the entry's mount, on the base's host too.
        expect(transform("/tiles/v1/zones/1/2/3")).toEqual({ url: "/tiles/v1/zones/1/2/3" });
      });
    });

    it("resolves a relative request against a base element on the page's own origin", () => {
      vi.stubGlobal("document", { baseURI: "https://app.example.test/app/" });
      const transform = createTransformRequest({ baseUrls: ["/app"], publishableKey: "pk_live_1" });

      expect(transform("sprites/basemap.png")).toEqual({
        credentials: "omit",
        headers: { ...sdkHeader, "X-API-Key": "pk_live_1" },
        url: "https://app.example.test/app/sprites/basemap.png",
      });
    });
  });

  it("reads a path against a relative request where no page says which origin is its own", () => {
    expect(headersFor("/tiles", "/tiles/v1/zones/1/2/3")).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
    });
    expect(headersFor("", "/v1/zones/1/2/3")).toEqual({ ...sdkHeader, "X-API-Key": "pk_live_1" });
    // Another host, whatever scheme a page would give it.
    expect(headersFor("", "//evil.example.test/v1/zones/1/2/3")).toBeUndefined();
    expect(headersFor("", "/\\evil.example.test/v1/zones/1/2/3")).toBeUndefined();
  });

  it("leaves a relative request it claims as written where no page resolves it", () => {
    const transform = createTransformRequest({ origins: ["/tiles"], publishableKey: "pk_live_1" });

    expect(transform("/tiles/v1/zones/1/2/3").url).toBe("/tiles/v1/zones/1/2/3");
  });

  describe("in a document whose address names no origin", () => {
    it.each([
      ["a frame at about:srcdoc, which resolves against its parent", "about:srcdoc"],
      ["a frame at about:blank", "about:blank"],
    ])('claims nothing for a path or "" in %s', (_label, href) => {
      vi.stubGlobal("location", { href });
      vi.stubGlobal("document", { baseURI: "https://parent.example.test/embed/" });

      // No origin is the document's own to name, and the request leaves for its parent's base.
      expect(headersFor("", "/v1/zones/1/2/3")).toBeUndefined();
      expect(headersFor("/tiles", "/tiles/v1/zones/1/2/3")).toBeUndefined();
      expect(
        headersFor("/tiles", "https://parent.example.test/tiles/v1/zones/1/2/3"),
      ).toBeUndefined();
    });

    it("claims a relative request under an entry that names the host it resolves to", () => {
      vi.stubGlobal("location", { href: "about:srcdoc" });
      vi.stubGlobal("document", { baseURI: "https://parent.example.test/embed/" });
      const transform = createTransformRequest({
        origins: ["https://parent.example.test"],
        publishableKey: "pk_live_1",
      });

      expect(transform("/v1/zones/1/2/3")).toEqual({
        credentials: "omit",
        headers: { ...sdkHeader, "X-API-Key": "pk_live_1" },
        url: "https://parent.example.test/v1/zones/1/2/3",
      });
    });

    it("claims no relative request in a document under file:, which nothing fetches over http", () => {
      vi.stubGlobal("location", { href: "file:///Users/someone/map.html" });
      vi.stubGlobal("document", { baseURI: "file:///Users/someone/map.html" });

      expect(headersFor("", "/v1/zones/1/2/3")).toBeUndefined();
      expect(headersFor("https://tiles.example.test", "/v1/zones/1/2/3")).toBeUndefined();
      // An absolute request is read as it always is.
      expect(headersFor("https://tiles.example.test", "https://tiles.example.test/1")).toEqual({
        ...sdkHeader,
        "X-API-Key": "pk_live_1",
      });
    });
  });

  it.each([
    ["a bare host", "tiles.example.test"],
    ["another scheme", "ftp://tiles.example.test"],
    ["a username before the host", "https://user@tiles.example.test"],
    ["no string", 8080],
  ])("refuses an entry that is %s, by the option's name", (_label, entry) => {
    // Asserted as a string: a JavaScript caller hands in what the option's type rules out.
    const build = (): unknown =>
      createTransformRequest({ origins: [entry as string], publishableKey: "pk_live_1" });

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(/createTransformRequest: origins\[0\]/);
  });

  it("names a refused `baseUrls` entry by its own option", () => {
    expect(() => createTransformRequest({ baseUrls: ["https://ok.test", "nowhere"] })).toThrow(
      /createTransformRequest: baseUrls\[1\]/,
    );
  });
});

describe("createTransformRequest, the page's cookies", () => {
  const OWN_ORIGIN = "https://app.example.test";
  const OWN_TILE = `${OWN_ORIGIN}/v1/zones/1/2/3`;

  it.each([
    ["a publishable key", { publishableKey: "pk_live_1" }],
    ["a key and its session token", { publishableKey: "pk_live_1", sessionToken: "sess_1" }],
    ["a share token", { shareToken: "share_1" }],
  ])(
    "stay off a request claimed under %s, the page's own origin included",
    (_label, credential) => {
      const transform = createTransformRequest({ ...credential, origins: [OWN_ORIGIN] });

      expect(transform(OWN_TILE).credentials).toBe("omit");
      expect(transform(TILE).credentials).toBeUndefined();
    },
  );

  it("stay off a request claimed under no credential at all", () => {
    // What a map built over a secret key's client sends: nobody's request, the visitor's included.
    expect(createTransformRequest({ language: "fr", origins: [OWN_ORIGIN] })(OWN_TILE)).toEqual({
      credentials: "omit",
      headers: { ...sdkHeader, "Accept-Language": "fr" },
      url: OWN_TILE,
    });
  });

  it("ride a request claimed under the cookie flag, and no other", () => {
    const transform = createTransformRequest({ cookie: true, origins: [OWN_ORIGIN] });

    expect(transform(OWN_TILE).credentials).toBe("include");
    expect(transform(THIRD_PARTY).credentials).toBeUndefined();
  });

  it("follow the scoped credential on the requests it takes", () => {
    const transform = createTransformRequest({
      cookie: true,
      origins: [OWN_ORIGIN],
      scoped: { credential: { shareToken: "share_1" }, pathPrefix: "/v1/itineraries/abc" },
    });

    expect(transform(`${OWN_ORIGIN}/v1/itineraries/abc/1/2/3`).credentials).toBe("omit");
    expect(transform(OWN_TILE).credentials).toBe("include");
  });

  it.each([
    ["a publishable key", "same-origin", { publishableKey: "pk_live_1" }],
    ["a publishable key", "include", { publishableKey: "pk_live_1" }],
    ["a share token", "include", { shareToken: "share_1" }],
    ["no credential at all", "include", {}],
  ] as const)(
    "stay off a request claimed under %s, whatever a chained transform stated (%s)",
    (_label, stated, credential) => {
      // The session a cookie carries outranks a key, so no transform chained here sends one
      // beside a credential that asks for none: the cookie flag is the one way to send it.
      const transform = createTransformRequest({
        ...credential,
        next: (url) => ({ credentials: stated, url }),
        origins: [OWN_ORIGIN],
      });

      expect(transform(OWN_TILE).credentials).toBe("omit");
      // What the chained transform stated stands on a request the transform does not claim.
      expect(transform(THIRD_PARTY).credentials).toBe(stated);
    },
  );

  it("ride a request claimed under the cookie flag, whatever a chained transform stated", () => {
    const transform = createTransformRequest({
      cookie: true,
      next: (url) => ({ credentials: "same-origin", url }),
      origins: [OWN_ORIGIN],
    });

    expect(transform(OWN_TILE).credentials).toBe("include");
  });
});

describe("createTransformRequest, a request the renderer would load through an image element", () => {
  // MapLibre loads a raster tile through an image element when the map is built with
  // `refreshExpiredTiles: false` and the request states no header beyond `accept`. An image
  // element reads no `credentials: "omit"`, and sends the page's cookies to the page's own
  // origin. The header naming the SDK is one beyond `accept` on every request the transform
  // claims, and keeps the request on `fetch`, where the member is read.
  const OWN_ORIGIN = "https://app.example.test";
  const OWN_TILE = `${OWN_ORIGIN}/tiles/1/2/3.png`;

  describe("on a page", () => {
    beforeEach(() => {
      vi.stubGlobal("location", { href: `${OWN_ORIGIN}/studio` });
    });

    it("states a header on a request of the page's own origin claimed under no credential", () => {
      const transform = createTransformRequest({ origins: [OWN_ORIGIN] });

      expect(transform(OWN_TILE)).toEqual({
        credentials: "omit",
        headers: sdkHeader,
        url: OWN_TILE,
      });
      expect(transform("/tiles/1/2/3.png")).toEqual({
        credentials: "omit",
        headers: sdkHeader,
        url: OWN_TILE,
      });
    });

    it("states it beside an accept header a chained transform set, which the renderer does not count", () => {
      const transform = createTransformRequest({
        next: (url) => ({ headers: { accept: "image/png" }, url }),
        origins: [OWN_ORIGIN],
      });

      expect(transform(OWN_TILE).headers).toEqual({ ...sdkHeader, accept: "image/png" });
    });

    it("states the same header beside a key, a token, a language or a chained transform's own", () => {
      expect(
        createTransformRequest({ origins: [OWN_ORIGIN], publishableKey: "pk_live_1" })(OWN_TILE)
          .headers,
      ).toEqual({ ...sdkHeader, "X-API-Key": "pk_live_1" });
      expect(
        createTransformRequest({ origins: [OWN_ORIGIN], shareToken: "share_1" })(OWN_TILE).headers,
      ).toEqual({ ...sdkHeader, "X-Share-Token": "share_1" });
      expect(
        createTransformRequest({ language: "fr", origins: [OWN_ORIGIN] })(OWN_TILE).headers,
      ).toEqual({ ...sdkHeader, "Accept-Language": "fr" });
      expect(
        createTransformRequest({
          next: (url) => ({ headers: { "X-Trace": "1" }, url }),
          origins: [OWN_ORIGIN],
        })(OWN_TILE).headers,
      ).toEqual({ ...sdkHeader, "X-Trace": "1" });
    });

    it("states it under the cookie flag and toward another origin as well", () => {
      // The SDK is named on every request the transform claims, whatever rides beside it.
      expect(createTransformRequest({ cookie: true, origins: [OWN_ORIGIN] })(OWN_TILE)).toEqual({
        credentials: "include",
        headers: sdkHeader,
        url: OWN_TILE,
      });
      expect(createTransformRequest({ origins: ["https://tiles.mountaya.com"] })(TILE)).toEqual({
        credentials: "omit",
        headers: sdkHeader,
        url: TILE,
      });
    });

    it("adds nothing to a request it does not claim", () => {
      expect(createTransformRequest({ origins: ["https://tiles.mountaya.com"] })(OWN_TILE)).toEqual(
        { url: OWN_TILE },
      );
    });
  });

  it("states it where there is no page as well", () => {
    expect(createTransformRequest({ origins: [OWN_ORIGIN] })(OWN_TILE)).toEqual({
      credentials: "omit",
      headers: sdkHeader,
      url: OWN_TILE,
    });
  });
});

describe("createTransformRequest, a session token function that fails", () => {
  it("refuses a function that throws by the option's name, with what it threw as the cause", () => {
    const fault = new Error("the token store is closed");
    const transform = createTransformRequest({
      publishableKey: "pk_live_1",
      sessionToken: () => {
        throw fault;
      },
    });

    const refusal = caught(() => transform(TILE));

    expect(refusal).toBeInstanceOf(MountayaElementsError);
    expect(refusal).toMatchObject({
      cause: fault,
      message: expect.stringMatching(
        /^createTransformRequest: sessionToken threw .*the token store is closed/,
      ),
    });
    // A request the transform does not claim never reads the function, so it never fails.
    expect(transform(THIRD_PARTY)).toEqual({ url: THIRD_PARTY });
  });

  /** An error whose message throws when it is read. */
  const unreadableError = (): Error => {
    const fault = new Error("closed");
    Object.defineProperty(fault, "message", {
      get: (): string => {
        throw new TypeError("the message is not readable");
      },
    });

    return fault;
  };

  // Each value is built inside its case: a runner that printed one would convert it.
  it.each([
    [
      "an object with no string conversion",
      (): unknown => Object.create(null),
      /threw a value of type object,/,
    ],
    [
      "an object whose string conversion throws",
      (): unknown => ({
        toString: (): string => {
          throw new TypeError("no words for this");
        },
      }),
      /threw a value of type object,/,
    ],
    ["an error whose message cannot be read", unreadableError, /threw a value of type object,/],
    ["a string", (): unknown => "closed", /threw the string "closed",/],
    ["nothing", (): unknown => undefined, /threw a value of type undefined,/],
  ])(
    "refuses a function that throws %s, and never converts what it threw",
    (_label, make, words) => {
      const thrown = make();
      const transform = createTransformRequest({
        publishableKey: "pk_live_1",
        sessionToken: () => {
          throw thrown;
        },
      });

      const refusal = caught(() => transform(TILE));

      expect(refusal).toBeInstanceOf(MountayaElementsError);
      expect(refusal instanceof MountayaElementsError && refusal.cause).toBe(thrown);
      expect(refusal instanceof MountayaElementsError && refusal.message).toMatch(
        /^createTransformRequest: sessionToken threw /,
      );
      expect(refusal instanceof MountayaElementsError && refusal.message).toMatch(words);
    },
  );

  it("refuses the scoped credential's function the same way, on the requests it takes", () => {
    const fault = new Error("closed");
    const transform = createTransformRequest({
      publishableKey: "pk_viewer",
      scoped: {
        credential: {
          publishableKey: "pk_owner",
          sessionToken: () => {
            throw fault;
          },
        },
        pathPrefix: "/v1/itineraries/abc",
      },
    });

    expect(
      caught(() => transform("https://tiles.mountaya.com/v1/itineraries/abc/1/2/3")),
    ).toMatchObject({ cause: fault, name: "MountayaElementsError" });
    expect(transform(TILE).headers).toEqual({ ...sdkHeader, "X-API-Key": "pk_viewer" });
  });

  /** A session token function as a JavaScript caller writes it: nothing checks its answer. */
  const answering =
    (answer: unknown): (() => string | undefined) =>
    () =>
      answer as string | undefined;

  it.each([
    ["null", null],
    ["a number", 42],
    ["a promise", Promise.resolve("sess_1")],
  ])("refuses an answer that is %s, which no header carries", (_label, answer) => {
    const transform = createTransformRequest({
      publishableKey: "pk_live_1",
      sessionToken: answering(answer),
    });

    expect(() => transform(TILE)).toThrow(MountayaElementsError);
    expect(() => transform(TILE)).toThrow(/^createTransformRequest: sessionToken answered/);
  });
});

describe("createTransformRequest, an entry or a request it refuses to read as a claim", () => {
  it.each([
    ["names a host", "//evil.example.test/v1/itineraries"],
    ["is an absolute URL", "https://evil.example.test/v1/itineraries"],
  ])("refuses a scoped prefix that %s, by the option's name", (_label, pathPrefix) => {
    const build = (): unknown =>
      createTransformRequest({ scoped: { credential: { shareToken: "share_1" }, pathPrefix } });

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(/^createTransformRequest: scoped\.pathPrefix/);
  });

  it("refuses a scoped prefix that is no string, as a JavaScript caller can write one", () => {
    // Applied unchecked, as a caller the compiler does not hold writes it.
    const build = (): unknown =>
      Reflect.apply(createTransformRequest, undefined, [
        { scoped: { credential: { shareToken: "share_1" }, pathPrefix: 42 } },
      ]);

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(/^createTransformRequest: scoped\.pathPrefix/);
  });

  it.each([["//evil.example.test/tiles"], ["/\\evil.example.test/tiles"]])(
    "refuses the path entry %j, which names another host",
    (entry) => {
      expect(() => createTransformRequest({ baseUrls: [entry] })).toThrow(
        /^createTransformRequest: baseUrls\[0\]/,
      );
    },
  );

  it("never quotes an entry that holds an @, before which a password may stand", () => {
    const build = (): unknown =>
      createTransformRequest({ baseUrls: ["https://user:hunter2@tiles.example.test"] });

    expect(build).toThrow(/^createTransformRequest: baseUrls\[0\] holds an "@"/);
    expect(build).not.toThrow(/hunter2/);
  });

  it("refuses an entry that carries a password and no username", () => {
    expect(() =>
      createTransformRequest({ baseUrls: ["https://:hunter2@tiles.example.test"] }),
    ).toThrow(MountayaElementsError);
  });

  it("claims no blob: or data: request on a page, whose origin an entry would otherwise match", () => {
    vi.stubGlobal("location", { href: "https://app.example.test/studio" });
    const transform = createTransformRequest({ origins: [""], publishableKey: "pk_live_1" });

    expect(transform("blob:https://app.example.test/0b0e").headers).toBeUndefined();
    expect(transform("data:image/png;base64,AAAA").headers).toBeUndefined();
  });

  it("claims no blob: request where there is no page", () => {
    const transform = createTransformRequest({ publishableKey: "pk_live_1" });

    expect(transform("blob:https://tiles.mountaya.com/0b0e")).toEqual({
      url: "blob:https://tiles.mountaya.com/0b0e",
    });
  });
});

describe("createTransformRequest, a credential it cannot send", () => {
  it.each([
    [
      "a secret key in the publishable key's place",
      { publishableKey: "sk_live_1" },
      /publishableKey is a secret key, which must never reach a browser/,
    ],
    [
      "a publishable key under another prefix",
      { publishableKey: "pt_live_1" },
      /publishableKey must start with "pk_"/,
    ],
    ["an empty publishable key", { publishableKey: "" }, /publishableKey is an empty string/],
    [
      "a publishable key of whitespace alone",
      { publishableKey: "  " },
      /publishableKey is whitespace alone/,
    ],
    [
      "a key holding a line break",
      { publishableKey: "pk_live\n1" },
      /publishableKey holds a character no request header carries/,
    ],
    [
      "a key past Latin-1",
      { publishableKey: "pk_live_…" },
      /publishableKey holds a character no request header carries/,
    ],
    [
      "a key holding a letter of Latin-1",
      { publishableKey: "pk_live_é1" },
      /publishableKey holds a character no request header carries/,
    ],
    [
      "a session token closing on a line break",
      { publishableKey: "pk_live_1", sessionToken: "sess_live_1\n" },
      /sessionToken holds a character no request header carries/,
    ],
    [
      "a key holding a tab",
      { publishableKey: "pk_live\t1" },
      /publishableKey holds a character no request header carries/,
    ],
    [
      "a session token under another prefix",
      { publishableKey: "pk_live_1", sessionToken: "tok_1" },
      /sessionToken must start with "sess_"/,
    ],
    [
      "a share token under another prefix",
      { shareToken: "tok_1" },
      /shareToken must start with "share_"/,
    ],
  ])(
    "refuses %s before any request, naming it and never quoting it",
    (_label, credential, reason) => {
      // A map's requests never pass through the client, so the client's local checks are held
      // here: a secret key in the publishable key's place would ride every tile the page draws.
      const refusal = caught(() => createTransformRequest(credential));

      expect(refusal).toBeInstanceOf(MountayaElementsError);
      expect(String(refusal)).toMatch(reason);
      expect(String(refusal)).not.toContain("live_1");
    },
  );

  it("refuses the scoped credential by its own path", () => {
    const refusal = caught(() =>
      createTransformRequest({
        publishableKey: "pk_live_1",
        scoped: { credential: { publishableKey: "sk_live_2" }, pathPrefix: "/v1/itineraries/a" },
      }),
    );

    expect(String(refusal)).toMatch(/scoped\.credential\.publishableKey is a secret key/);
  });

  it("refuses a language no header carries, and an empty one", () => {
    expect(String(caught(() => createTransformRequest({ language: "f\nr" })))).toMatch(
      /language holds a character no request header carries/,
    );
    expect(String(caught(() => createTransformRequest({ language: "" })))).toMatch(
      /language is an empty string/,
    );
  });

  it("holds a session token a function answers to the same checks, at the request it is read for", () => {
    const token = { current: "sess_1" };
    const transform = createTransformRequest({
      publishableKey: "pk_live_1",
      sessionToken: () => token.current,
    });

    expect(transform(TILE).headers).toEqual({
      ...sdkHeader,
      "X-API-Key": "pk_live_1",
      "X-Session-Token": "sess_1",
    });

    token.current = "sk_live_1";
    expect(String(caught(() => transform(TILE)))).toMatch(
      /the sessionToken a claimed request read must start with "sess_"/,
    );

    token.current = "";
    expect(String(caught(() => transform(TILE)))).toMatch(
      /the sessionToken a claimed request read is an empty string/,
    );
  });

  it("accepts every credential the client accepts, a key with a space at its end among them", () => {
    // A space is printable ASCII, and a runtime sends the value without the spaces at its ends.
    // A line break at the end is no space: it is refused with the rest above.
    expect(() => createTransformRequest({ publishableKey: "pk_live_1 " })).not.toThrow();
    expect(() => createTransformRequest({ cookie: true, shareToken: "share_1" })).not.toThrow();
    expect(() => createTransformRequest({})).not.toThrow();
  });
});
