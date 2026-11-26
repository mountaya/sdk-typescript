import { getEventListeners } from "node:events";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { inspect } from "node:util";

import { fc, test } from "@fast-check/vitest";
import ts from "@typescript/typescript6";
import { afterEach, describe, expect, it, vi } from "vitest";

import packageJson from "../../../package.json" with { type: "json" };
import { Mountaya as BrowserMountaya } from "../../browser.js";
import { Mountaya } from "../../index.js";
import {
  getActivities,
  getItineraries,
  getItinerary,
  getLayers,
  getOrganizationAiProviderConfig,
  getOrganizationMembers,
  patchItinerary,
  patchOrganizationAiProviderConfig,
  postItineraryWaypoint,
  postOrganizationLookup,
  postSession,
} from "../../rest/operations.gen.js";
import { getItinerarySpecification } from "../../tiles/operations.gen.js";
import type { Credential } from "./auth.js";
import {
  MountayaApiError,
  MountayaAuthenticationError,
  MountayaConfigurationError,
  MountayaConflictError,
  MountayaConnectionError,
  MountayaError,
  MountayaForbiddenError,
  MountayaIdempotencyKeyInUseError,
  MountayaIdempotentAnswerUnavailableError,
  MountayaNotFoundError,
  MountayaPreconditionFailedError,
  MountayaRateLimitError,
  MountayaServerError,
} from "./errors.js";
import { secretDigest } from "./redaction.js";
import {
  type ClientOptions,
  filenameFromContentDisposition,
  MountayaTransport,
  type RequestArgs,
  type ResponseReport,
} from "./transport.js";

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/**
 * onAnyPage stands a page at an `https` origin for the test, which a path or an empty base names a
 * place against: where no page names one, a client built with such a base is refused.
 */
const onAnyPage = (): void => {
  vi.stubGlobal("location", { href: "https://app.example.com/" });
};

describe("MountayaTransport fetch resolution", () => {
  it("resolves globalThis.fetch at CALL time, not at construction", async () => {
    // Capturing it in the constructor freezes whatever was installed at that moment, so
    // a client built during module evaluation never sees a fetch patched afterwards.
    // That is how MSW, request instrumentation and test stubs all work, and a long-lived
    // client would silently keep calling the original.
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
    });

    const later = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", later);

    await transport.request({
      idempotent: true,
      method: "GET",
      operationId: "getActivities",
      path: "/v1/activities",
      surface: "rest",
    });

    expect(later).toHaveBeenCalledTimes(1);
  });

  it("sends credentials: include for a cookie credential", async () => {
    const spy = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          headers: { "content-type": "application/json" },
        }),
    );

    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true },
      fetch: spy,
    });

    await transport.request({
      idempotent: true,
      method: "GET",
      operationId: "getActivities",
      path: "/v1/activities",
      surface: "rest",
    });

    expect(spy.mock.calls[0]?.[1]?.credentials).toBe("include");
  });

  // A relative base is the page's own origin, the one place a browser attaches the page's cookies
  // to a request that asks for `same-origin`. `omit` is the mode that sends none at any origin.
  const relativeBases = ["", "/api"];
  const cookielessCredentials: ReadonlyArray<{
    readonly credential: ClientOptions["credential"];
    readonly kind: string;
  }> = [
    { credential: { publishableKey: "pk_1" }, kind: "a publishable key" },
    {
      credential: { publishableKey: "pk_1", sessionToken: "sess_1" },
      kind: "a publishable key with a session token",
    },
    { credential: { shareToken: "share_0123456789abcdef" }, kind: "a share token alone" },
  ];

  it.each(
    relativeBases.flatMap((base) => cookielessCredentials.map((entry) => ({ ...entry, base }))),
  )("omits the page's cookies over the base '$base' for $kind", async ({ base, credential }) => {
    onAnyPage();
    const spy = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          headers: { "content-type": "application/json" },
        }),
    );

    const transport = new MountayaTransport({
      baseUrls: { rest: base, tiles: base },
      credential,
      fetch: spy,
    });

    // An operation a share link reaches, so every credential above can make it.
    await transport.request({
      acceptsShareToken: true,
      idempotent: true,
      method: "GET",
      operationId: "getItinerary",
      path: "/v1/itineraries/it_1",
      surface: "rest",
    });
    await transport.requestBinary({
      acceptsShareToken: true,
      idempotent: true,
      method: "GET",
      operationId: "getItineraryTile",
      path: "/v1/itineraries/it_1/0/0/0.mvt",
      surface: "tiles",
    });

    expect(spy.mock.calls.map(([, init]) => init?.credentials)).toEqual(["omit", "omit"]);
    expect(transport.applyAuth({}, "GET", { acceptsShareToken: true }).credentials).toBe("omit");
    expect(transport.streamSeam.applyAuth({}, "GET", { acceptsShareToken: true }).credentials).toBe(
      "omit",
    );
  });

  it("asks for the page's cookies over a relative base only where the credential does", async () => {
    onAnyPage();
    const spy = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          headers: { "content-type": "application/json" },
        }),
    );

    for (const credential of [
      { cookie: true },
      { cookie: true, shareToken: "share_0123456789abcdef" },
    ] satisfies ClientOptions["credential"][]) {
      const transport = new MountayaTransport({
        baseUrls: { rest: "/api" },
        credential,
        fetch: spy,
      });

      await transport.request({
        acceptsShareToken: true,
        idempotent: true,
        method: "GET",
        operationId: "getItinerary",
        path: "/v1/itineraries/it_1",
        surface: "rest",
      });

      expect(spy.mock.lastCall?.[1]?.credentials).toBe("include");
    }
  });
});

describe("MountayaTransport URL building", () => {
  const callWithQuery = async (
    baseUrl: string,
    query: Record<string, string | number | boolean | undefined>,
  ) => {
    const spy = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          headers: { "content-type": "application/json" },
        }),
    );

    const transport = new MountayaTransport({
      baseUrls: { rest: baseUrl },
      credential: { cookie: true },
      fetch: spy,
    });

    await transport.request({
      idempotent: true,
      method: "GET",
      operationId: "getActivities",
      path: "/v1/activities",
      query,
      surface: "rest",
    });

    return spy.mock.calls[0]?.[0];
  };

  const call = async (baseUrl: string) => callWithQuery(baseUrl, { limit: 10 });

  it("joins an absolute base URL", async () => {
    expect(await call("https://api.test")).toBe("https://api.test/v1/activities?limit=10");
  });

  it("tolerates a trailing slash on an absolute base URL", async () => {
    expect(await call("https://api.test/")).toBe("https://api.test/v1/activities?limit=10");
  });

  it("keeps an empty base URL same-origin instead of inventing a host", async () => {
    // An application that reaches the API through its own origin has no absolute URL to name.
    // Joining against nothing yields the page's own origin, not a request to some placeholder
    // host; where no page stands, the base names no place and the client is refused as it is
    // built.
    onAnyPage();

    expect(await call("")).toBe("https://app.example.com/v1/activities?limit=10");
  });

  it("keeps a path-only base URL on the page's origin, for a gateway mounted under a prefix", async () => {
    onAnyPage();

    expect(await call("/api")).toBe("https://app.example.com/api/v1/activities?limit=10");
  });

  it("refuses a path-only base where no page stands, rather than handing fetch a path", async () => {
    await expect(call("/api")).rejects.toThrow(
      /^baseUrls\.rest is "\/api", a path read against the page's own origin/,
    );
  });

  describe("on a page", () => {
    // A relative URL handed to `fetch` is resolved against the document's base URL, which a
    // `<base>` element moves: on a page that holds one naming another host, a path in
    // `baseUrls` would send the request there with the client's credential. So the page's own
    // origin is read off `location`, which no element moves, and the request leaves absolute.
    const onPage = (href: string, baseURI = href): void => {
      vi.stubGlobal("location", { href, origin: "unread" });
      vi.stubGlobal("document", { baseURI });
    };

    it.each([
      ["", "https://app.example.com/v1/activities?limit=10"],
      ["/", "https://app.example.com/v1/activities?limit=10"],
      ["/api", "https://app.example.com/api/v1/activities?limit=10"],
    ])(
      "sends a request under the base %j to the page's own origin, whatever a base element names",
      async (baseUrl, sent) => {
        onPage("https://app.example.com/studio/itin_1?tab=map#top", "https://cdn.example.net/x/");

        expect(await call(baseUrl)).toBe(sent);
      },
    );

    it("keeps the page's port, and reads nothing of its path, query or fragment", async () => {
      onPage("http://localhost:5173/a/b/?c=d#e");

      expect(await call("/api")).toBe("http://localhost:5173/api/v1/activities?limit=10");
    });

    it("opens an event stream at the page's own origin too", () => {
      onPage("https://app.example.com/", "https://cdn.example.net/");
      const transport = new MountayaTransport({
        baseUrls: { rest: "/api" },
        credential: { cookie: true },
      });

      expect(transport.streamSeam.url("/v1/itineraries/itin_1/events")).toBe(
        "https://app.example.com/api/v1/itineraries/itin_1/events",
      );
    });

    it("leaves an absolute base URL as it is written", async () => {
      onPage("https://app.example.com/", "https://cdn.example.net/");

      expect(await call("https://api.test")).toBe("https://api.test/v1/activities?limit=10");
    });

    it.each(["about:blank", "file:///Users/ada/index.html", "blob:https://app.example.com/1-2"])(
      "refuses a path as it is built where the page's address, %s, names no origin",
      async (href) => {
        // Such a page has no origin of its own to read the path against, so nothing is invented,
        // and the path names no place.
        onPage(href);

        await expect(call("/api")).rejects.toThrow(MountayaConfigurationError);
      },
    );

    it("refuses a path as it is built where the address is none a parser reads", async () => {
      vi.stubGlobal("location", { href: 42 });

      await expect(call("/api")).rejects.toThrow(MountayaConfigurationError);
    });

    it.each(["not a url", ""])(
      "refuses a path as it is built where the address is the string %j, which no parser reads",
      async (href) => {
        vi.stubGlobal("location", { href });

        await expect(call("/api")).rejects.toThrow(MountayaConfigurationError);
      },
    );
  });

  it("omits an undefined query value and sends an empty one", async () => {
    // The distinction a caller has to know about. `undefined` is the omission; `""` is a
    // value, and several endpoints read `?resource_type=` as a filter matching nothing
    // where the omitted param means unfiltered. A caller forwarding a cleared form field
    // has to fold it back itself: the transport will not guess which of the two was meant.
    expect(await callWithQuery("https://api.test", { after: undefined, limit: 10 })).toBe(
      "https://api.test/v1/activities?limit=10",
    );
    expect(await callWithQuery("https://api.test", { limit: 10, resource_type: "" })).toBe(
      "https://api.test/v1/activities?limit=10&resource_type=",
    );
  });

  it("encodes a query value rather than pasting it into the URL", async () => {
    expect(await callWithQuery("https://api.test", { q: "col de l'Iseran &" })).toBe(
      "https://api.test/v1/activities?q=col+de+l%27Iseran+%26",
    );
  });

  it("sends `false` and `0`, which are values and not omissions", async () => {
    // The loop tests `!== undefined`, not truthiness. A truthiness gate here would silently
    // drop every deliberate `false`: `?include_private=false` is not the same request as
    // one that omits the param and takes the endpoint's default.
    expect(await callWithQuery("https://api.test", { include_private: false, offset: 0 })).toBe(
      "https://api.test/v1/activities?include_private=false&offset=0",
    );
  });
});

describe("MountayaTransport holding a path to the base it is joined onto", () => {
  // On a page, which a path or an empty base names a place against: its own origin.
  const sending = (baseUrl: string) => {
    vi.stubGlobal("location", { href: "https://same-origin.test/" });
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          headers: { "content-type": "application/json" },
        }),
    );
    const transport = new MountayaTransport({
      baseUrls: { rest: baseUrl },
      credential: { publishableKey: "pk_1" },
      fetch: sent,
    });

    return { sent, transport };
  };

  it.each([
    ["three slashes, which the join reads as another host", "///example.org/v1/x"],
    ["an absolute URL", "https://example.org/v1/x"],
    ["a protocol-relative URL behind a backslash", "/\\example.org/v1/x"],
  ])("refuses a path of %s before anything is sent", async (_what, path) => {
    // The join resolves the path as a URL reference, so one of these names another origin, and
    // the request would go there with the client's key in its headers.
    const { sent, transport } = sending("https://api.test");

    const failure = await transport
      .request({ idempotent: true, method: "GET", operationId: "getThing", path, surface: "rest" })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConfigurationError);
    expect((failure as Error).message).toMatch(/^getThing: the path /);
    expect(sent).not.toHaveBeenCalled();
    expect(() => transport.streamSeam.url(path)).toThrow(MountayaConfigurationError);
  });

  it.each([
    ["a dot segment, as an id of two dots makes", "/v1/itineraries/../collab"],
    ["a single dot segment", "/v1/itineraries/./collab"],
    ["a percent-encoded dot segment", "/v1/itineraries/%2E%2e/collab"],
    ["an empty segment, as an empty id makes", "/v1/itineraries//collab"],
    ["an empty last segment, which addresses the collection", "/v1/itineraries/"],
    ["dot segments that climb out of a gateway's prefix", "/../../admin"],
    // The join removes a tab, a line feed and a carriage return wherever they stand, and the
    // spaces and control characters at either end, before it reads a segment.
    ["a dot segment written around a tab, which the join removes", "/v1/itineraries/.\t./members"],
    ["a dot segment written around a line feed", "/v1/a/.\n./x"],
    ["a dot segment behind a tab", "/v1/a/\t../x"],
    ["a dot segment before a carriage return", "/v1/a/..\r/x"],
    ["a percent-encoded dot segment split by a line feed", "/v1/a/%2\ne%2E/x"],
    ["an empty segment a tab stands in", "/v1/itineraries/\t/collab"],
    ["a last dot segment before the space the join drops", "/v1/a/.. "],
    ["a last dot segment before a control character the join drops", "/v1/a/..\u0001"],
  ])(
    "refuses a path holding %s, which addresses another route than the one written",
    async (_what, path) => {
      for (const base of ["https://api.test", "https://gateway.test/api", "/api", ""]) {
        const { sent, transport } = sending(base);

        const failure = await transport
          .request({
            idempotent: true,
            method: "GET",
            operationId: "getThing",
            path,
            surface: "rest",
          })
          .catch((error: unknown) => error);

        expect(failure, base).toBeInstanceOf(MountayaConfigurationError);
        expect((failure as Error).message, base).toMatch(
          /^getThing: the path .+ holds an empty segment or a dot segment/,
        );
        expect(sent, base).not.toHaveBeenCalled();
        expect(() => transport.streamSeam.url(path), base).toThrow(MountayaConfigurationError);
      }
    },
  );

  it("still joins every path an operation writes, a dot inside a segment among them", async () => {
    const { sent, transport } = sending("https://gateway.test/api/");

    for (const path of [
      "/v1/activities",
      "v1/activities",
      "/v1/itineraries/it_1/0/0/0.mvt",
      "/v1/itineraries/..hidden/export",
      "/v1/itineraries/a%2Fb",
    ]) {
      await transport.request({
        idempotent: true,
        method: "GET",
        operationId: "getThing",
        path,
        surface: "rest",
      });
    }

    expect(sent.mock.calls.map(([url]) => url)).toEqual([
      "https://gateway.test/api/v1/activities",
      "https://gateway.test/api/v1/activities",
      "https://gateway.test/api/v1/itineraries/it_1/0/0/0.mvt",
      "https://gateway.test/api/v1/itineraries/..hidden/export",
      "https://gateway.test/api/v1/itineraries/a%2Fb",
    ]);
  });

  it("joins a path under its base as the join reads it, without the whitespace it drops", async () => {
    // A path read from a file with its closing line break is one the API answers. The join drops
    // the break, and the leading slash it then finds is still the path's own: read as written,
    // the path would be sent to the root of the gateway's host, outside its prefix.
    const { sent, transport } = sending("https://gateway.test/api");

    for (const path of ["/v1/activities\n", " /v1/activities", "/v1/acti\tvities"]) {
      await transport.request({
        idempotent: true,
        method: "GET",
        operationId: "getThing",
        path,
        surface: "rest",
      });
    }

    expect(sent.mock.calls.map(([url]) => url)).toEqual([
      "https://gateway.test/api/v1/activities",
      "https://gateway.test/api/v1/activities",
      "https://gateway.test/api/v1/activities",
    ]);
  });

  it("joins a first segment as the segment it is, whatever it opens with or holds", async () => {
    // Handed to the join bare, a first segment that holds a colon reads as a scheme, one behind
    // a backslash as a path from the host's root, and one that opens with a space loses it: each
    // would be refused as leaving the base, or sent to a route the path does not write.
    const { sent, transport } = sending("https://gateway.test/api");

    for (const path of ["/ /a", "/ ../x", "v1:batch/x", "\\v1\\x"]) {
      await transport.request({
        idempotent: true,
        method: "GET",
        operationId: "getThing",
        path,
        surface: "rest",
      });
    }

    expect(sent.mock.calls.map(([url]) => url)).toEqual([
      "https://gateway.test/api/%20/a",
      "https://gateway.test/api/%20../x",
      "https://gateway.test/api/v1:batch/x",
      "https://gateway.test/api/v1/x",
    ]);
  });

  test.prop([
    fc.constantFrom("https://gateway.test/api", "https://api.test", "/api", ""),
    fc.constantFrom("", "/", "/v1/"),
    fc.array(
      fc.constantFrom(
        ".",
        "..",
        "%2e",
        "%2E",
        "%2",
        "e",
        "a",
        "it_1",
        "/",
        "\\",
        "\t",
        "\n",
        "\r",
        " ",
        "\u0001",
        "?",
        "#",
        ":",
      ),
      { maxLength: 8 },
    ),
  ])(
    "sends a path to the route its segments write and refuses every other, whatever the join removes from it",
    async (base, opening, pieces) => {
      // The join is the URL parser's. It drops the spaces and control characters at a path's
      // ends and every tab and line break in it, reads a backslash as a slash, and ends the path
      // at a query or a fragment. The segments are spelled here as that reading leaves them, and
      // the request is held to them: each one sent, under the base, or nothing sent at all.
      const path = `${opening}${pieces.join("")}`;
      const segments = path
        .replace(/^[\0-\x20]+|[\0-\x20]+$/g, "")
        .replace(/[\t\n\r]/g, "")
        .replace(/^[/\\]/, "")
        .replace(/[?#].*$/s, "")
        .split(/[/\\]/);
      const isBase = segments.join("/") === "";
      const reachesItsRoute =
        isBase ||
        segments.every((segment) => segment !== "" && !/^(?:\.|%2e){1,2}$/i.test(segment));
      const { sent, transport } = sending(base);

      const refusal = await transport
        .request({
          idempotent: true,
          method: "GET",
          operationId: "getThing",
          path,
          surface: "rest",
        })
        .then(
          () => undefined,
          (error: unknown) => error,
        );

      if (!reachesItsRoute) {
        expect(refusal).toBeInstanceOf(MountayaConfigurationError);
        expect(sent).not.toHaveBeenCalled();

        return;
      }

      expect(refusal).toBeUndefined();

      // An escape is read back to the character it stands for on both sides, since the parser
      // writes a space and a control character as escapes and leaves a written one as it is.
      const unescaped = (segment: string): string =>
        segment.replace(/%([0-9a-f]{2})/gi, (_escape, hex: string) =>
          String.fromCharCode(Number.parseInt(hex, 16)),
        );
      const origin = "https://same-origin.test";
      const url = new URL(String(sent.mock.calls[0]?.[0]), origin);
      const prefix = base.endsWith("/api") ? "/api/" : "/";

      expect(url.origin).toBe(new URL(base, origin).origin);
      expect(url.pathname.startsWith(prefix)).toBe(true);
      expect(url.pathname.slice(prefix.length).split("/").map(unescaped)).toEqual(
        segments.map(unescaped),
      );
    },
  );
});

describe("MountayaTransport request bodies", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const okJson = () =>
    vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: {} }), {
          headers: { "content-type": "application/json" },
        }),
    );

  const upload = (spy: ReturnType<typeof okJson>, body: unknown) => {
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: spy,
    });

    return transport.request({
      body,
      idempotent: false,
      method: "POST",
      operationId: "postItineraryPreview",
      path: "/v1/itineraries/preview",
      surface: "rest",
    });
  };

  it("sends a FormData body as itself rather than serializing it", async () => {
    // JSON.stringify(new FormData()) is the string "{}": a valid request carrying no
    // file at all. The server answers a parse failure naming the file format, which
    // points at the upload rather than at the client that emptied it.
    const spy = okJson();
    const form = new FormData();
    form.append("provider", "gpx");
    form.append("file", new Blob(["<gpx/>"], { type: "application/gpx+xml" }), "track.gpx");

    await upload(spy, form);

    expect(spy.mock.calls[0]?.[1]?.body).toBe(form);
  });

  it("leaves Content-Type unset on a multipart body so fetch can set the boundary", async () => {
    // A multipart document is unsplittable without its boundary, and the boundary only
    // exists once fetch has derived the header itself. Writing "multipart/form-data"
    // here replaces that header and takes the boundary with it.
    const spy = okJson();
    const form = new FormData();
    form.append("provider", "gpx");

    await upload(spy, form);

    const headers = new Headers(spy.mock.calls[0]?.[1]?.headers);
    expect(headers.get("Content-Type")).toBeNull();
  });

  it("resolves a binary body with the platform's own filename and media type", async () => {
    // An export is downloaded under the name the API chose: the itinerary's name in the
    // viewer's language, with the right extension. Dropping the header would leave
    // every integration inventing a filename from the id it happened to request.
    const spy = vi.fn<typeof fetch>(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          headers: {
            "content-disposition": "attachment; filename*=UTF-8''Travers%C3%A9e.gpx",
            "content-type": "application/gpx+xml",
          },
        }),
    );

    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true },
      fetch: spy,
    });

    const result = await transport.requestBinary({
      accept: "application/gpx+xml",
      idempotent: true,
      method: "GET",
      operationId: "getItineraryExport",
      path: "/v1/itineraries/itin-1/export",
      surface: "rest",
    });

    expect(new Uint8Array(result.bytes)).toEqual(new Uint8Array([1, 2, 3]));
    // The RFC 5987 form is read first, so the accent survives. The plain `filename`
    // fallback beside it is where a non-ASCII name arrives mangled.
    expect(result.filename).toBe("Traversée.gpx");
    expect(result.contentType).toBe("application/gpx+xml");
  });

  it("leaves filename and contentType unset when the response describes neither", async () => {
    // A bare proxy response may answer neither header. Absent is undefined, never an invented
    // default.
    const spy = vi.fn<typeof fetch>(async () => new Response(new Uint8Array([9])));

    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: spy,
    });

    const result = await transport.requestBinary({
      accept: "application/gpx+xml",
      idempotent: true,
      method: "GET",
      operationId: "getItineraryExport",
      path: "/v1/itineraries/itin-1/export",
      surface: "rest",
    });

    expect(result.filename).toBeUndefined();
    expect(result.contentType).toBeUndefined();
  });

  it.each<[string, () => unknown, RegExp]>([
    [
      "holds a cycle",
      () => {
        const body: Record<string, unknown> = { name: "Traversée" };
        body.self = body;

        return body;
      },
      /circular/i,
    ],
    ["holds a BigInt", () => ({ distance: 1n }), /BigInt/],
  ])(
    "refuses a body that %s once, before any attempt, as the caller's own",
    async (_what, build, reason) => {
      // The body is the call's, and no attempt changes it. Serialized inside the retry loop its
      // failure read as a request that failed before a response arrived: a connection error
      // telling the reader to check the network, after a backoff per retry.
      vi.useFakeTimers();

      try {
        const sent = okJson();
        const transport = new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { cookie: true },
          fetch: sent,
        });

        const failure = await transport
          .request({
            body: build(),
            idempotent: true,
            method: "PUT",
            operationId: "putItinerary",
            path: "/v1/itineraries/it_1",
            surface: "rest",
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(MountayaConfigurationError);
        expect(failure).not.toBeInstanceOf(MountayaConnectionError);
        expect((failure as Error).message).toMatch(
          /^putItinerary: the body cannot be sent as JSON \(.+\)\. Pass a body JSON\.stringify accepts/,
        );
        expect((failure as Error).message).toMatch(reason);
        expect((failure as Error).cause).toBeInstanceOf(TypeError);
        // No attempt, and no backoff armed for one.
        expect(sent).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("serializes a body once for a call it repeats", async () => {
    let reads = 0;
    const body = {
      get name() {
        reads += 1;

        return "Traversée";
      },
    };
    let calls = 0;
    const sent = vi.fn<typeof fetch>(async () => {
      calls += 1;

      return calls === 1
        ? new Response(null, { status: 503 })
        : new Response(JSON.stringify({ data: {} }), {
            headers: { "content-type": "application/json" },
          });
    });
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true },
      fetch: sent,
      retry: { baseDelayMs: 0, maxRetries: 1 },
    });

    await transport.request({
      body,
      idempotent: true,
      method: "PUT",
      operationId: "putItinerary",
      path: "/v1/itineraries/it_1",
      surface: "rest",
    });

    expect(sent).toHaveBeenCalledTimes(2);
    expect(sent.mock.calls.map(([, init]) => init?.body)).toEqual([
      '{"name":"Traversée"}',
      '{"name":"Traversée"}',
    ]);
    expect(reads).toBe(1);
  });

  it("sends the body again, under a fresh budget, on the attempt that follows one that timed out", async () => {
    vi.useFakeTimers();

    try {
      let calls = 0;
      const sent = vi.fn<typeof fetch>((_input, init) => {
        calls += 1;

        return calls === 1
          ? new Promise<Response>((_resolve, reject) => {
              const signal = init?.signal;
              signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
            })
          : Promise.resolve(
              new Response(JSON.stringify({ data: {} }), {
                headers: { "content-type": "application/json" },
              }),
            );
      });
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { cookie: true },
        fetch: sent,
        retry: { baseDelayMs: 0, maxRetries: 1 },
        timeoutMs: 1_000,
      });

      const call = transport.request({
        body: { name: "Traversée" },
        idempotent: true,
        method: "PUT",
        operationId: "putItinerary",
        path: "/v1/itineraries/it_1",
        surface: "rest",
      });

      await vi.advanceTimersByTimeAsync(999);
      expect(sent).toHaveBeenCalledTimes(1);

      // The budget runs out, and the backoff that follows it draws from a base of zero.
      await vi.advanceTimersByTimeAsync(1);
      await vi.runOnlyPendingTimersAsync();
      await expect(call).resolves.toEqual({ data: {} });
      expect(sent).toHaveBeenCalledTimes(2);
      expect(sent.mock.calls.map(([, init]) => init?.body)).toEqual([
        '{"name":"Traversée"}',
        '{"name":"Traversée"}',
      ]);
      // The second attempt was sent under a signal of its own, which the first one's timeout
      // had not aborted.
      expect(sent.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(sent.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands the same multipart body to the attempt that follows a 429, which a write repeats too", async () => {
    const form = new FormData();
    form.set("provider", "gpx");
    form.set("file", new Blob(["<gpx/>"], { type: "application/gpx+xml" }), "track.gpx");
    let calls = 0;
    const sent = vi.fn<typeof fetch>(async () => {
      calls += 1;

      return calls === 1
        ? new Response(null, { headers: { "Retry-After": "0" }, status: 429 })
        : new Response(JSON.stringify({ data: {} }), {
            headers: { "content-type": "application/json" },
          });
    });
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: sent,
    });

    await transport.request({
      body: form,
      idempotent: false,
      method: "POST",
      operationId: "postItineraryPreview",
      path: "/v1/itineraries/preview",
      surface: "rest",
    });

    expect(sent).toHaveBeenCalledTimes(2);
    expect(sent.mock.calls[0]?.[1]?.body).toBe(form);
    expect(sent.mock.calls[1]?.[1]?.body).toBe(form);
    // No Content-Type on either attempt: the boundary is the runtime's to write.
    for (const [, init] of sent.mock.calls) {
      expect(new Headers(init?.headers).has("Content-Type")).toBe(false);
    }
  });

  it("still serializes and labels a JSON body", async () => {
    // The encoding is chosen by the body's runtime type and nothing else: the import's confirm,
    // the preview's JSON neighbour, is a plain object and is sent as JSON.
    const spy = okJson();
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: spy,
    });

    await transport.request({
      body: { activity_id: "act-1", name: "Loop" },
      idempotent: false,
      method: "POST",
      operationId: "postItineraryImport",
      path: "/v1/itineraries/import",
      surface: "rest",
    });

    expect(spy.mock.calls[0]?.[1]?.body).toBe('{"activity_id":"act-1","name":"Loop"}');
    expect(new Headers(spy.mock.calls[0]?.[1]?.headers).get("Content-Type")).toBe(
      "application/json",
    );
  });
});

describe("MountayaTransport.mapCredential", () => {
  const transportWith = (
    credential: ConstructorParameters<typeof MountayaTransport>[0]["credential"],
  ) => new MountayaTransport({ baseUrls: { tiles: "https://tiles.test" }, credential });

  it("prints a token by its prefix alone, and reads it whole", () => {
    const projected = transportWith({
      publishableKey: "pk_1",
      sessionToken: "sess_0123456789abcdef",
    }).mapCredential;
    const shared = transportWith({ shareToken: "share_0123456789abcdef" }).mapCredential;

    expect(projected.sessionToken).toBe("sess_0123456789abcdef");
    expect(shared.shareToken).toBe("share_0123456789abcdef");
    for (const printed of [
      JSON.stringify(projected),
      String(projected),
      inspect(projected),
      JSON.stringify(shared),
      inspect(shared),
    ]) {
      expect(printed).not.toContain("0123456789abcdef");
    }
    expect(JSON.parse(JSON.stringify(projected))).toEqual({
      publishableKey: "pk_1",
      sessionToken: "sess_…",
    });
    // A spread reads the members, the token whole among them, as a renderer reads them.
    expect({ ...projected }).toEqual({
      publishableKey: "pk_1",
      sessionToken: "sess_0123456789abcdef",
    });
  });

  it("projects a publishable key, and its session token when there is one", () => {
    expect(transportWith({ publishableKey: "pk_1" }).mapCredential).toEqual({
      publishableKey: "pk_1",
    });
    expect(transportWith({ publishableKey: "pk_1", sessionToken: "sess_1" }).mapCredential).toEqual(
      { publishableKey: "pk_1", sessionToken: "sess_1" },
    );
  });

  it("never projects a secret key, so the mistake yields an unauthenticated map", () => {
    // A secret key mints session tokens and must not reach a browser. Projecting nothing
    // turns the mistake into a map that fails to load rather than a leaked key.
    expect(transportWith({ secretKey: "sk_1" }).mapCredential).toEqual({});
  });

  it("never pairs a cookie with a publishable key", () => {
    // The cookie's broader session would outrank the scoped key, so an embed would see
    // more than its key permits. `wantsCookies` is what encodes that, and this is the
    // assertion that keeps the projection reading it rather than the credential shape.
    expect(transportWith({ publishableKey: "pk_1" }).mapCredential).not.toHaveProperty("cookie");
  });

  it("projects the cookie flag for a cookie credential", () => {
    // Not redundant with the browser's own behaviour: a browser attaches cookies unasked
    // only to a SAME-ORIGIN request, and the Tile API is a separate host. The flag is what
    // becomes `credentials: "include"` on the far side.
    expect(transportWith({ cookie: true }).mapCredential).toEqual({ cookie: true });
  });

  it("projects a share token alongside the cookie the visitor's own session rides on", () => {
    // The token authorizes the shared resource; the cookie is how the API sees WHO is
    // asking. Dropping it serves a signed-in visitor the anonymous projection with nothing
    // failing.
    expect(transportWith({ cookie: true, shareToken: "share_1" }).mapCredential).toEqual({
      cookie: true,
      shareToken: "share_1",
    });
  });

  it("projects a share token alone when the visitor asked for no cookie", () => {
    expect(transportWith({ shareToken: "share_1" }).mapCredential).toEqual({
      shareToken: "share_1",
    });
  });

  it("agrees with the credentials mode the same client sends REST calls with", async () => {
    // One client, one answer. A map and a REST call made by the same transport cannot
    // disagree about whether the session travels, which is what routing both through
    // `wantsCookies` buys.
    for (const credential of [
      { cookie: true },
      { cookie: true, shareToken: "share_1" },
      { shareToken: "share_1" },
      { publishableKey: "pk_1" },
    ] as const) {
      const spy = vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({ data: {} }), {
            headers: { "content-type": "application/json" },
          }),
      );
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential,
        fetch: spy,
      });

      // An operation a share link reaches, so every credential in the list can make it.
      await transport.request({
        acceptsShareToken: true,
        idempotent: true,
        method: "GET",
        operationId: "getItinerary",
        path: "/v1/itineraries/itin_1",
        surface: "rest",
      });

      // Read off the request the transport actually made, rather than the private field
      // that decided it: the observable behaviour is what a map has to match.
      const sentOnRest = spy.mock.calls[0]?.[1]?.credentials === "include";

      expect(transport.mapCredential.cookie === true).toBe(sentOnRest);
    }
  });
});

describe("MountayaTransport.credentialScope", () => {
  const scopeOf = (credential: ConstructorParameters<typeof MountayaTransport>[0]["credential"]) =>
    new MountayaTransport({ baseUrls: { rest: "https://api.test" }, credential }).credentialScope;

  it("separates two share tokens for the same resource", () => {
    // A share link uses its first read as the token's authorization probe. Keying on the
    // KIND alone would let a rotated or foreign token resolve out of the cache entry the
    // previous one seeded, without ever reaching the API.
    expect(scopeOf({ shareToken: "share_1" })).not.toBe(scopeOf({ shareToken: "share_2" }));
  });

  it("separates a share visitor from a signed-in reader of the same resource", () => {
    expect(scopeOf({ shareToken: "share_1" })).not.toBe(scopeOf({ cookie: true }));
  });

  it("separates two publishable keys", () => {
    expect(scopeOf({ publishableKey: "pk_1" })).not.toBe(scopeOf({ publishableKey: "pk_2" }));
  });

  it("keys a token held as a string by the token, and one held as a function by its presence", () => {
    // A string never rotates and names a user the client is not told, so two tokens are two
    // scopes. A function's token rotates on a timer: folding it in would drop every entry each
    // refresh to distinguish a credential from itself.
    expect(scopeOf({ publishableKey: "pk_1", sessionToken: "sess_1" })).not.toBe(
      scopeOf({ publishableKey: "pk_1", sessionToken: "sess_2" }),
    );
    expect(scopeOf({ publishableKey: "pk_1", sessionToken: () => "sess_1" })).toBe(
      scopeOf({ publishableKey: "pk_1", sessionToken: () => "sess_2" }),
    );
  });

  it("names no secret, because a cache key is not a place for one", () => {
    const scope = scopeOf({ secretKey: "sk_live_abcdef" });

    expect(scope).toBe("secret");
    expect(scope).not.toContain("sk_live");
  });

  it("names a share token and a session token by a digest, never by the token itself", () => {
    // A query key is shown by devtools and kept by a persisted cache: it names each token apart,
    // and alike at every read, a server's and a page's included, without holding it.
    const shared = scopeOf({ shareToken: "share_0123456789abcdef" });
    const session = scopeOf({ publishableKey: "pk_1", sessionToken: "sess_0123456789abcdef" });

    expect(shared).not.toContain("0123456789abcdef");
    expect(session).not.toContain("0123456789abcdef");
    expect(shared).toBe(scopeOf({ shareToken: "share_0123456789abcdef" }));
    expect(session).toBe(
      scopeOf({ publishableKey: "pk_1", sessionToken: "sess_0123456789abcdef" }),
    );
  });

  it("is stable for one credential across reads", () => {
    expect(scopeOf({ cookie: true })).toBe(scopeOf({ cookie: true }));
  });

  it("separates two users whose tokens one source holds, and keeps one user's across a rotation", () => {
    // One query cache serves the page across a switch of account. Keyed on the key alone, the
    // second person is served what the first one read, for as long as the entry stays fresh.
    const minted = (token: string, userId: string | null) => ({
      getSnapshot: () => ({ error: undefined, isLoading: false, token, userId }),
      subscribe: () => () => undefined,
    });

    expect(scopeOf({ publishableKey: "pk_1", sessionToken: minted("sess_1", "usr_a") })).not.toBe(
      scopeOf({ publishableKey: "pk_1", sessionToken: minted("sess_1", "usr_b") }),
    );
    expect(scopeOf({ publishableKey: "pk_1", sessionToken: minted("sess_1", "usr_a") })).toBe(
      scopeOf({ publishableKey: "pk_1", sessionToken: minted("sess_2", "usr_a") }),
    );
    // A token naming somebody is another scope than one minted without `user_id`, and than the key
    // alone.
    expect(scopeOf({ publishableKey: "pk_1", sessionToken: minted("sess_1", null) })).not.toBe(
      scopeOf({ publishableKey: "pk_1", sessionToken: minted("sess_1", "usr_a") }),
    );
    expect(scopeOf({ publishableKey: "pk_1", sessionToken: minted("sess_1", null) })).not.toBe(
      scopeOf({ publishableKey: "pk_1" }),
    );
    // And the same person under another key is another scope still.
    expect(scopeOf({ publishableKey: "pk_1", sessionToken: minted("sess_1", "usr_a") })).not.toBe(
      scopeOf({ publishableKey: "pk_2", sessionToken: minted("sess_1", "usr_a") }),
    );
  });

  it("cannot be forged by a key or a token that spells another scope's separator", () => {
    // A header value may hold a space, so every member of a scope is written with none inside
    // it, a key escaped and a token digested, and the space between two members cannot come from
    // inside one.
    expect(scopeOf({ publishableKey: "pk_1", sessionToken: "sess_1" })).not.toBe(
      scopeOf({ publishableKey: "pk_1:session:sess_1" }),
    );
    expect(scopeOf({ publishableKey: "pk_1", sessionToken: "sess_1" })).not.toBe(
      scopeOf({ publishableKey: `pk_1 session:${secretDigest("sess_1")}` }),
    );
    expect(scopeOf({ publishableKey: "pk_1 session" })).not.toBe(
      scopeOf({ publishableKey: "pk_1", sessionToken: () => "sess_1" }),
    );
  });
});

describe("MountayaTransport.applyAuth", () => {
  it("attaches the header ladder each credential asks for", () => {
    // The same four answers `headers()` gives a request it makes itself. The point of the
    // seam is that a stream cannot get a fifth: a host rebuilding this ladder agrees until it
    // does not.
    const share = new MountayaTransport({ credential: { shareToken: "share_0123456789abcdef" } });
    expect(
      new Headers(share.applyAuth({}, "GET", { acceptsShareToken: true }).headers).get(
        "X-Share-Token",
      ),
    ).toBe("share_0123456789abcdef");

    const publishable = new MountayaTransport({
      credential: { publishableKey: "pk_test_key", sessionToken: "sess_token" },
    });
    const headers = new Headers(publishable.applyAuth().headers);
    expect(headers.get("X-API-Key")).toBe("pk_test_key");
    // The session token accompanies the key rather than replacing it: the thing a hand-written
    // ladder is likeliest to get wrong. It names the user, so no header does.
    expect(headers.get("X-Session-Token")).toBe("sess_token");
    expect(headers.get("X-User-Id")).toBeNull();

    const cookie = new MountayaTransport({ credential: { cookie: true } });
    expect(new Headers(cookie.applyAuth().headers).get("X-API-Key")).toBeNull();
  });

  it("sends the client's language as Accept-Language, as every request does", () => {
    // A stream's refusal and the names its events carry come in the client's language too.
    const french = new MountayaTransport({
      credential: { publishableKey: "pk_test_key", sessionToken: "sess_token" },
      language: "fr",
    });
    const opened = new Headers(
      french.applyAuth({ headers: { Accept: "text/event-stream" } }, "GET", {
        requiresSession: true,
      }).headers,
    );
    expect(opened.get("Accept-Language")).toBe("fr");
    expect(opened.get("Accept")).toBe("text/event-stream");
    expect(new Headers(french.streamSeam.applyAuth({}, "GET").headers).get("Accept-Language")).toBe(
      "fr",
    );

    // A client given none asks for no language in particular, rather than leaving the header to
    // what the runtime writes, and a caller's own value for it is the client's to replace.
    const unset = new MountayaTransport({ credential: { publishableKey: "pk_test_key" } });
    expect(new Headers(unset.applyAuth().headers).get("Accept-Language")).toBe("*");
    expect(
      new Headers(unset.applyAuth({ headers: { "Accept-Language": "de" } }).headers).get(
        "Accept-Language",
      ),
    ).toBe("*");
  });

  it("asks for the cookie exactly where the request path does", () => {
    // `wantsCookies` decides it for both, so a stream and a request made by the same client
    // cannot disagree about whether the visitor's own session rides along. What a share view
    // shows a signed-in visitor is read through that session, so a stream that dropped it would
    // serve the anonymous projection silently, and one that added it would let a cookie outrank
    // a scoped key.
    // Asked of an operation a share link reaches, so every credential below can open it.
    const cookieMode = (
      credential: ConstructorParameters<typeof MountayaTransport>[0]["credential"],
    ) =>
      new MountayaTransport({ credential }).applyAuth({}, "GET", { acceptsShareToken: true })
        .credentials;

    expect(cookieMode({ cookie: true })).toBe("include");
    // The share credential OPTS IN rather than defaulting: a bare token authorizes the shared
    // resource and nothing else, and only a visitor who is also signed in asks for their own
    // session to ride alongside.
    expect(cookieMode({ cookie: true, shareToken: "share_0123456789abcdef" })).toBe("include");
    expect(cookieMode({ shareToken: "share_0123456789abcdef" })).toBe("omit");
    expect(cookieMode({ publishableKey: "pk_test_key" })).toBe("omit");
  });

  it("enforces the share-token read-only rule before the request is sent", () => {
    // Locally, naming the actual rule. The server answers a share-token write with a 401, as if
    // no credential had been sent, or a 400 when validation fails first; neither says the
    // token cannot write, which is the wrong thing to debug.
    const share = new MountayaTransport({ credential: { shareToken: "share_0123456789abcdef" } });

    expect(() => share.applyAuth({}, "POST")).toThrow(MountayaConfigurationError);
  });

  it("refuses a share token on a stream, which declares none, before it opens", () => {
    // Read off the declaration: a GET is no answer on its own. Every stream on the contract
    // pairs its reads with a key, so a share link visitor cannot open one.
    const share = new MountayaTransport({ credential: { shareToken: "share_0123456789abcdef" } });

    expect(() =>
      share.streamSeam.applyAuth({}, "GET", {
        actsAsMember: true,
        operationId: "getItineraryEvents",
      }),
    ).toThrow(/getItineraryEvents does not accept a share token/);
  });

  it("refuses a secret key on a stream, which a secret key does not authenticate, before it opens", () => {
    // Sent, the key would be answered with a 401 as if nothing had been sent, which names neither
    // the key nor the stream.
    const secret = new MountayaTransport({ credential: { secretKey: "sk_test_key" } });

    expect(() =>
      secret.streamSeam.applyAuth({}, "GET", {
        actsAsMember: true,
        operationId: "getItineraryEvents",
      }),
    ).toThrow(/getItineraryEvents does not take a secret key/);
  });

  it("refuses a stream that requires a session token for a key that carries none", () => {
    const keyOnly = new MountayaTransport({ credential: { publishableKey: "pk_test_key" } });

    expect(() =>
      keyOnly.streamSeam.applyAuth({}, "GET", { actsAsMember: true, requiresSession: true }),
    ).toThrow(/requires a session token/);

    const withSession = new MountayaTransport({
      credential: { publishableKey: "pk_test_key", sessionToken: "sess_token" },
    });
    const headers = new Headers(
      withSession.streamSeam.applyAuth({}, "GET", { actsAsMember: true, requiresSession: true })
        .headers,
    );
    expect(headers.get("X-Session-Token")).toBe("sess_token");
  });

  it("refuses a stream acting as a member under a source reporting a token minted without user_id, before it opens", () => {
    // Every stream on the contract acts as the member its session token names, and an opener
    // says so through the declaration. The server's answer to the same open is a 401 naming no
    // rule.
    const nobody = new MountayaTransport({
      credential: {
        publishableKey: "pk_test_key",
        sessionToken: {
          getSnapshot: () => ({
            error: undefined,
            isLoading: false,
            token: "sess_1",
            userId: null,
          }),
          subscribe: () => () => undefined,
        },
      },
    });

    expect(() =>
      nobody.streamSeam.applyAuth({}, "GET", { actsAsMember: true, requiresSession: true }),
    ).toThrow(/minted without user_id/);
    // An open that does not act as a member is not refused for want of one.
    expect(() => nobody.applyAuth({}, "GET", { requiresSession: true })).not.toThrow();
  });

  it("reads the declaration and never the method", () => {
    // A POST handed to this seam may be a Data API query, and only a request descriptor can
    // say so: a call stating no declaration is refused nothing a declaration would refuse.
    const keyOnly = new MountayaTransport({ credential: { publishableKey: "pk_test_key" } });

    expect(() => keyOnly.applyAuth({}, "POST")).not.toThrow();
  });

  it("merges into the init it is given rather than replacing it", () => {
    // A stream sets its own Accept and carries its own AbortSignal; a seam that returned a
    // fresh init would drop both, and an SSE request without `text/event-stream` is answered
    // with a JSON body that never ends.
    const controller = new AbortController();
    const init = new MountayaTransport({ credential: { cookie: true } }).applyAuth(
      { headers: { Accept: "text/event-stream" }, method: "POST", signal: controller.signal },
      "POST",
    );

    expect(new Headers(init.headers).get("Accept")).toBe("text/event-stream");
    expect(init.method).toBe("POST");
    expect(init.signal).toBe(controller.signal);
  });
});

describe("MountayaTransport calls that act as a member", () => {
  /** A fetch double answering an empty envelope, recording every call. */
  const recording = () =>
    vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          headers: { "content-type": "application/json" },
        }),
    );

  /** A session source holding a token minted for `userId`, `null` for none. */
  const minted = (userId: string | null | undefined) => ({
    getSnapshot: () => ({ error: undefined, isLoading: false, token: "sess_1", userId }),
    subscribe: () => () => undefined,
  });

  /** What a member's write declares, as its generated operation states it. */
  const memberWrite = {
    actsAsMember: true,
    idempotent: true,
    method: "DELETE",
    operationId: "deleteItinerary",
    path: "/v1/itineraries/itin_1",
    requiresSession: true,
    surface: "rest",
  } as const;

  it("refuses one under a session source reporting a token minted without user_id, read or write, before it is sent", async () => {
    // Read off the declaration, never the method: a read under /v1/me acts as a member as
    // surely as a delete does.
    for (const method of ["GET", "DELETE"]) {
      const sent = recording();
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_1", sessionToken: minted(null) },
        fetch: sent,
      });

      await expect(transport.requestRaw({ ...memberWrite, method })).rejects.toThrow(
        /deleteItinerary acts as the user its session token was minted for/,
      );
      expect(sent, method).not.toHaveBeenCalled();
    }
  });

  it("sends one under a source naming a user, or one that does not say, with no user header", async () => {
    for (const userId of ["usr_1", undefined]) {
      const sent = recording();
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_1", sessionToken: minted(userId) },
        fetch: sent,
      });

      await transport.requestRaw(memberWrite);

      expect(sent).toHaveBeenCalledTimes(1);
      expect(new Headers(sent.mock.calls[0]?.[1]?.headers).get("X-User-Id")).toBeNull();
    }
  });

  it("sends a write that does not act as a member under a token minted without user_id", async () => {
    // `postOrganizationLookup` and the Data API act as nobody: the method says nothing.
    const sent = recording();
    const transport = new MountayaTransport({
      baseUrls: { data: "https://data.test", rest: "https://api.test" },
      credential: { publishableKey: "pk_1", sessionToken: minted(null) },
      fetch: sent,
    });

    await transport.requestRaw({
      body: { query: "{ __typename }" },
      idempotent: true,
      method: "POST",
      operationId: "search",
      path: "/graphql",
      read: true,
      requiresSession: true,
      surface: "data",
    });

    expect(sent).toHaveBeenCalledTimes(1);
  });
});

describe("MountayaTransport Idempotency-Key", () => {
  /** A fetch double answering the statuses given in turn, then 200, recording every call. */
  const answeringInTurn = (...statuses: number[]) =>
    vi.fn<typeof fetch>(async () => {
      const status = statuses.shift() ?? 200;

      return new Response(JSON.stringify(status < 400 ? { data: null } : { errors: [] }), {
        headers: { "content-type": "application/json" },
        status,
      });
    });

  const keysOf = (sent: ReturnType<typeof answeringInTurn>) =>
    sent.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key"));

  /** A write that declares the key and is not idempotent on its own. */
  const write = {
    body: { name: "Tour" },
    idempotent: false,
    method: "POST",
    operationId: "postItinerary",
    path: "/v1/itineraries",
    surface: "rest",
    takesIdempotencyKey: true,
  } as const;

  const over = (sent: typeof fetch) =>
    new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true },
      fetch: sent,
      retry: { baseDelayMs: 0 },
    });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("draws one key per call and sends it on every attempt, which makes a write repeatable", async () => {
    const sent = answeringInTurn(503, 503);

    await over(sent).requestRaw(write);
    await over(sent).requestRaw(write);

    const keys = keysOf(sent);
    expect(keys).toHaveLength(4);
    expect(new Set(keys.slice(0, 3)).size).toBe(1);
    expect(keys[3]).not.toBe(keys[0]);
    expect(keys[0]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("sends the caller's key as given, on every attempt", async () => {
    const sent = answeringInTurn(502);

    await over(sent).requestRaw({ ...write, idempotencyKey: "order-7f3a:2026-05-12" });

    expect(keysOf(sent)).toEqual(["order-7f3a:2026-05-12", "order-7f3a:2026-05-12"]);
  });

  /** A fetch double answering a key in use `times` times, then 201, recording when each left. */
  const inUseFor = (times: number, retryAfter: string | undefined = "1") => {
    const sentAt: number[] = [];
    const sent = vi.fn<typeof fetch>(async () => {
      sentAt.push(Date.now());

      return sentAt.length <= times
        ? new Response(
            JSON.stringify({
              errors: [{ extensions: { code: "IDEMPOTENCY_KEY_IN_USE" }, message: "running" }],
            }),
            { headers: retryAfter === undefined ? {} : { "Retry-After": retryAfter }, status: 409 },
          )
        : new Response(JSON.stringify({ data: null }), { status: 201 });
    });

    return { sent, sentAt };
  };

  it("asks again with the same key while the first attempt with it is still running", async () => {
    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, "random").mockReturnValue(0);

    try {
      const { sent, sentAt } = inUseFor(1, "0");
      const settled = over(sent).requestRaw(write);
      await vi.runAllTimersAsync();
      const response = await settled;

      expect(response.status).toBe(201);
      expect(new Set(keysOf(sent)).size).toBe(1);
      expect(sent).toHaveBeenCalledTimes(2);
      // A wait of nothing would never spend the budget that bounds the repeat: a second at least.
      expect(sentAt).toEqual([0, 1000]);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it("asks again past maxRetries while the key is in use, bounded by the wait budget alone", async () => {
    // The repeat asks whether the first request has finished. Counted against the attempts, the
    // call would give up after two and leave its caller to send the write again under a new key.
    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, "random").mockReturnValue(0);

    try {
      const { sent, sentAt } = inUseFor(6, undefined);
      const settled = over(sent).requestRaw(write);
      await vi.runAllTimersAsync();

      expect((await settled).status).toBe(201);
      expect(sent).toHaveBeenCalledTimes(7);
      expect(new Set(keysOf(sent)).size).toBe(1);
      // The schedule draws nothing at a zero base, and every repeat still waits its second.
      expect(sentAt).toEqual([0, 1000, 2000, 3000, 4000, 5000, 6000]);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it("raises the key in use once the budget is spent, carrying the key to send the call again with", async () => {
    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, "random").mockReturnValue(0);

    try {
      const { sent } = inUseFor(Number.POSITIVE_INFINITY);
      const client = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { cookie: true },
        fetch: sent,
        retry: { baseDelayMs: 0, maxRetries: 0, maxWaitMs: 3500 },
      });
      const settled = client
        .request({ ...write, idempotencyKey: "order-7f3a" })
        .catch((error: unknown) => error);
      await vi.runAllTimersAsync();
      const failure = await settled;

      // Three waits of a second fit a budget of three and a half; a fourth does not.
      expect(sent).toHaveBeenCalledTimes(4);
      expect(failure).toBeInstanceOf(MountayaIdempotencyKeyInUseError);
      expect(failure).toBeInstanceOf(MountayaConflictError);
      expect(failure).toHaveProperty("idempotencyKey", "order-7f3a");
      // The wait the last answer named, which the caller schedules the call again from.
      expect(failure).toHaveProperty("retryAfter", 1);
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it("repeats no key in use under a budget of nothing", async () => {
    const { sent } = inUseFor(1);
    const client = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true },
      fetch: sent,
      retry: { maxWaitMs: 0 },
    });

    const failure = await client.request(write).catch((error: unknown) => error);

    expect(sent).toHaveBeenCalledTimes(1);
    expect(failure).toBeInstanceOf(MountayaIdempotencyKeyInUseError);
  });

  it("hands back any other 409 whole, its body still readable", async () => {
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            errors: [{ extensions: { code: "CONFLICT" }, message: "taken" }],
            extensions: { metadata: { itinerary: { id: "itin_1" } } },
          }),
          { headers: { "X-Request-Id": "4bf92f3577b34da6a3ce929d0e0e4736" }, status: 409 },
        ),
    );

    const failure = await over(sent)
      .request(write)
      .catch((error: unknown) => error);

    expect(sent).toHaveBeenCalledTimes(1);
    expect(failure).toBeInstanceOf(MountayaConflictError);
    expect(failure).toHaveProperty("metadata", { itinerary: { id: "itin_1" } });
    expect(failure).toHaveProperty("requestId", "4bf92f3577b34da6a3ce929d0e0e4736");
  });

  it("raises a 409 whose key's answer is unavailable at once, as the write that was made", async () => {
    // A retry after a lost answer meets the key's kept refusal: the write landed and its answer
    // cannot be given again, so asking again is answered the same way: one attempt, and the
    // error that says so.
    for (const metadata of [
      { location: "/v1/itineraries/itin_1", status: 201 },
      // The first request failed after its write was made.
      { status: 504 },
    ]) {
      const sent = vi.fn<typeof fetch>(
        async () =>
          new Response(
            JSON.stringify({
              errors: [
                { extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "unavailable" },
              ],
              extensions: { metadata },
            }),
            { status: 409 },
          ),
      );

      const failure = await over(sent)
        .request(write)
        .catch((error: unknown) => error);

      expect(sent).toHaveBeenCalledTimes(1);
      expect(failure).toBeInstanceOf(MountayaIdempotentAnswerUnavailableError);
      expect(failure).toHaveProperty("answer", {
        etag: undefined,
        location: undefined,
        ...metadata,
      });
      expect(failure).toHaveProperty("idempotencyKey", keysOf(sent)[0]);
    }
  });

  it("carries the key the call fixed on every error it raises once its arguments are accepted", async () => {
    // Whatever the error, the write may have been made: the caller sends it again with this key.
    const refused = answeringInTurn(500);
    const server = await over(refused)
      .request(write)
      .catch((error: unknown) => error);
    expect(server).toBeInstanceOf(MountayaServerError);
    expect(server).toHaveProperty("idempotencyKey", keysOf(refused)[0]);

    const dropped = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    const connection = await over(dropped)
      .request({ ...write, idempotencyKey: "order-7f3a" })
      .catch((error: unknown) => error);
    expect(dropped).toHaveBeenCalledTimes(3);
    expect(connection).toBeInstanceOf(MountayaConnectionError);
    expect(connection).toHaveProperty("idempotencyKey", "order-7f3a");

    // A success's body that is no JSON: the write was answered, and the caller asks again.
    const portal = vi.fn<typeof fetch>(async () => new Response("<html>", { status: 201 }));
    const notJson = await over(portal)
      .request(write)
      .catch((error: unknown) => error);
    expect(notJson).toBeInstanceOf(MountayaApiError);
    expect(notJson).toHaveProperty("idempotencyKey", keysOf(portal)[0]);
  });

  it("fixes the key before the first attempt, so a refusal before any attempt carries it", async () => {
    // The key is fixed once the call's own arguments are accepted: a credential the first
    // attempt refuses, read for that attempt, carries the key the client drew, and a first
    // session token's wait the budget ends carries the caller's. Each is the same call to send
    // again with that key.
    vi.useFakeTimers();
    try {
      const drawn = vi.spyOn(globalThis.crypto, "randomUUID");
      const unsent = vi.fn<typeof fetch>();
      const wrongPrefix = await new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_1", sessionToken: () => "tok_1" },
        fetch: unsent,
      })
        .request(write)
        .catch((error: unknown) => error);

      expect(wrongPrefix).toBeInstanceOf(MountayaConfigurationError);
      expect(drawn).toHaveBeenCalledTimes(1);
      expect(wrongPrefix).toHaveProperty("idempotencyKey", drawn.mock.results[0]?.value);

      const minting = {
        getSnapshot: () => ({ error: undefined, isLoading: true, token: undefined }),
        subscribe: () => () => {},
      };
      const waiting = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_1", sessionToken: minting },
        fetch: unsent,
        timeoutMs: 1000,
      })
        .request({ ...write, idempotencyKey: "order-7f3a" })
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(1000);

      expect(await waiting).toBeInstanceOf(MountayaConnectionError);
      expect(await waiting).toHaveProperty("idempotencyKey", "order-7f3a");
      expect(unsent).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it("fixes no key for a call whose own arguments are refused", async () => {
    // Nothing of such a call can be sent, so there is no write to make once: it draws no key.
    const drawn = vi.spyOn(globalThis.crypto, "randomUUID");
    try {
      const sent = answeringInTurn();
      const failure = await over(sent)
        .request({ ...write, body: { count: 1n } })
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MountayaConfigurationError);
      expect(failure).toHaveProperty("idempotencyKey", undefined);
      expect(drawn).not.toHaveBeenCalled();
      expect(sent).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("names the key in the step a body that broke off on a write asks for", async () => {
    const broken = vi.fn<typeof fetch>(
      async () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(new TypeError("terminated"));
            },
          }),
          { status: 201 },
        ),
    );

    const failure = await over(broken)
      .request(write)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConnectionError);
    expect(failure).toHaveProperty("idempotencyKey", keysOf(broken)[0]);
    expect(String(failure)).toContain("send it again with this error's idempotencyKey");
  });

  it("carries no key on an error from a call that sent none", async () => {
    const refused = answeringInTurn(500);
    const failure = await over(refused)
      .request({ ...write, takesIdempotencyKey: undefined })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaServerError);
    expect(failure).toHaveProperty("idempotencyKey", undefined);
  });

  it("never sends a caller's key on an operation that declares none, nor reads it", async () => {
    // A key rides an operation that declares the header and no other: one the caller passes
    // anyway, even one no header carries, is neither sent nor refused.
    for (const idempotencyKey of ["order-7f3a", "order\n7f3a"]) {
      const sent = answeringInTurn(503);
      await over(sent).requestRaw({ ...write, idempotencyKey, takesIdempotencyKey: undefined });

      // Not repeated either: without the key nothing makes the write safe to ask again.
      expect(keysOf(sent), JSON.stringify(idempotencyKey)).toEqual([null]);
    }
  });

  it("sends no key where the operation declares none, nor draws one where the runtime cannot", async () => {
    const declaresNone = answeringInTurn(503);
    await over(declaresNone).requestRaw({ ...write, takesIdempotencyKey: undefined });
    // Not repeated either: nothing makes the write safe to ask again.
    expect(keysOf(declaresNone)).toEqual([null]);

    vi.stubGlobal("crypto", undefined);
    const noSource = answeringInTurn(503);
    await over(noSource).requestRaw(write);
    expect(keysOf(noSource)).toEqual([null]);
  });

  it.each([
    ["an empty key", ""],
    ["whitespace alone", "  "],
    ["a line break inside it", "order\n7f3a"],
    ["a line break after it", "order-7f3a\n"],
    ["a tab inside it", "order\t7f3a"],
    ["a letter of Latin-1", "commande-\u00e9t\u00e9-7f3a"],
    ["a character outside Latin-1", "ordre-\u21167f3a"],
  ])("refuses %s before any request, without quoting it", async (_label, idempotencyKey) => {
    const sent = answeringInTurn();
    const failure = await over(sent)
      .requestRaw({ ...write, idempotencyKey })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConfigurationError);
    expect(String(failure)).toMatch(
      /^MountayaConfigurationError: postItinerary: idempotencyKey is/,
    );
    expect(String(failure)).not.toContain("7f3a");
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("MountayaTransport If-Match", () => {
  const conditional = {
    body: { name: "Tour" },
    idempotent: true,
    method: "PATCH",
    operationId: "patchItinerary",
    path: "/v1/itineraries/itin_1",
    surface: "rest",
  } as const;

  const over = (sent: typeof fetch) =>
    new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true },
      fetch: sent,
      retry: { baseDelayMs: 0 },
    });

  it("sends the tag exactly as given, on every attempt, and none where the caller names none", async () => {
    let calls = 0;
    const sent = vi.fn<typeof fetch>(async () => {
      calls += 1;

      return new Response(calls === 1 ? null : JSON.stringify({ data: null }), {
        status: calls === 1 ? 503 : 200,
      });
    });

    await over(sent).requestRaw({ ...conditional, ifMatch: 'W/"d42"' });
    await over(sent).requestRaw(conditional);

    expect(sent.mock.calls.map(([, init]) => new Headers(init?.headers).get("If-Match"))).toEqual([
      'W/"d42"',
      'W/"d42"',
      null,
    ]);
  });

  it("never repeats a stale tag, and raises the precondition class", async () => {
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            errors: [{ extensions: { code: "PRECONDITION_FAILED" }, message: "x" }],
          }),
          { headers: { ETag: '"d43"' }, status: 412 },
        ),
    );

    const failure = await over(sent)
      .request({ ...conditional, ifMatch: '"d42"', takesIdempotencyKey: true })
      .catch((error: unknown) => error);

    expect(sent).toHaveBeenCalledTimes(1);
    expect(failure).toBeInstanceOf(MountayaPreconditionFailedError);
  });

  it("refuses a tag no header carries before any request", async () => {
    // A header carries printable ASCII alone: a letter of Latin-1 is refused as a line break is,
    // and never sent as bytes the API reads as another tag.
    const sent = vi.fn<typeof fetch>();

    for (const ifMatch of ["", '"d4\n2"', '"dé42"', '"d42"\t']) {
      await expect(over(sent).requestRaw({ ...conditional, ifMatch })).rejects.toThrow(
        /patchItinerary: ifMatch is/,
      );
    }
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("MountayaTransport Accept", () => {
  it("refuses a media type no header carries before any request, naming the call", async () => {
    const sent = vi.fn<typeof fetch>();
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: sent,
    });

    for (const accept of ["", "application/json\n", "application/gpx+xml;é"]) {
      await expect(
        transport.requestRaw({
          accept,
          idempotent: true,
          method: "GET",
          operationId: "getItineraryExport",
          path: "/v1/itineraries/itin_1/export",
          surface: "rest",
        }),
      ).rejects.toThrow(
        /^getItineraryExport: accept is a string no request header carries; pass the media type the call answers in/,
      );
    }
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("MountayaTransport web addresses", () => {
  /** A fetch double answering every call with `body` under a 200, recording each request. */
  const answeringWith = (body: unknown) =>
    vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }),
    );

  const over = (sent: typeof fetch) =>
    new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1", sessionToken: "sess_1" },
      fetch: sent,
    });

  const config = { base_url: "gateway.example.com/v1", provider: "anthropic" };

  it("refuses a web address the caller builds with no scheme, before any request", async () => {
    // The contract types `base_url` an absolute address, so a host alone is refused here, named
    // with the member and the fix, rather than sent to be answered with a 400.
    const sent = answeringWith({ data: config });
    const failure = await patchOrganizationAiProviderConfig(over(sent), {
      body: { base_url: "gateway.example.com/v1" },
      organization_id: "org_1",
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConfigurationError);
    expect((failure as Error).message).toBe(
      'patchOrganizationAiProviderConfig: body.base_url is "gateway.example.com/v1"; pass it with its scheme, such as "https://gateway.example.com/v1", since the contract types it an absolute address.',
    );
    expect(sent).not.toHaveBeenCalled();
  });

  it("sends an address with a scheme, null, and a member the contract types no address", async () => {
    const sent = answeringWith({ data: config });

    for (const base_url of ["https://gateway.example.com/v1", "HTTPS://GATEWAY.example", null]) {
      await patchOrganizationAiProviderConfig(over(sent), {
        body: { base_url, model: "claude-sonnet-5-5" },
        organization_id: "org_1",
      });
    }
    // A string the contract does not type `format: uri` is no web address, scheme or not.
    await patchItinerary(over(sent), {
      body: { name: "gateway.example.com/v1" },
      itinerary_id: "itin_1",
    });

    expect(sent).toHaveBeenCalledTimes(4);
  });

  it("names the member deep in a list, and judges a value as the wire carries it", async () => {
    // `toJSON` is what the request sends, so it is what is judged.
    const sent = answeringWith({ data: {} });
    const link = { toJSON: () => "refuge.example/topo" };
    const failure = await postItineraryWaypoint(over(sent), {
      // Cast at the boundary a JavaScript caller stands at: it hands in an object with a
      // `toJSON` where the type says a string, which the request sends as that string.
      body: {
        location: { coordinates: [6.86, 45.83], type: "Point" },
        media: { links: [{ url: "https://refuge.example" }, { url: link }] },
        name: "Refuge",
      } as unknown as Parameters<typeof postItineraryWaypoint>[1]["body"],
      itinerary_id: "itin_1",
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConfigurationError);
    expect((failure as Error).message).toMatch(
      /^postItineraryWaypoint: body\.media\.links\[1\]\.url is "refuge\.example\/topo"; /,
    );
    expect(sent).not.toHaveBeenCalled();
  });

  it("names an address that holds an @ without quoting it", async () => {
    const sent = answeringWith({ data: config });
    const failure = await patchOrganizationAiProviderConfig(over(sent), {
      body: { base_url: "//user:secret@gateway.example.com" },
      organization_id: "org_1",
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConfigurationError);
    expect((failure as Error).message).toMatch(/body\.base_url is a web address with no scheme/);
    expect((failure as Error).message).not.toContain("secret");
  });

  it("keeps an answer's web address as the text the wire sent, with no scheme or rewritten", async () => {
    // An answer is the API's account of what it holds, and is never held to the caller's rule.
    for (const base_url of [
      "gateway.example.com/v1",
      "HTTPS://GATEWAY.example:443/v1/../v2/caf%C3%A9",
    ]) {
      const answer = await getOrganizationAiProviderConfig(
        over(answeringWith({ data: { ...config, base_url } })),
        {
          organization_id: "org_1",
        },
      );

      expect(answer.data?.base_url).toBe(base_url);
    }
  });
});

describe("MountayaTransport onResponse", () => {
  it("tells the hook of every attempt an answer came back to, with its request id and rate limit", async () => {
    vi.useFakeTimers();

    try {
      const reports: ResponseReport[] = [];
      let calls = 0;
      const transport = new MountayaTransport({
        baseUrls: { tiles: "https://tiles.test" },
        credential: { publishableKey: "pk_1" },
        fetch: async () => {
          calls += 1;
          if (calls === 1) {
            throw new TypeError("fetch failed");
          }

          return new Response(JSON.stringify({ data: {} }), {
            headers: {
              RateLimit: '"minute";r=598;t=31',
              "RateLimit-Policy": '"minute";q=600;w=60',
              "X-Request-Id": `${calls}bf92f3577b34da6a3ce929d0e0e473`,
            },
            status: calls === 2 ? 503 : 200,
          });
        },
        onResponse: (report) => {
          reports.push(report);
        },
        retry: { baseDelayMs: 0 },
      });

      const settled = transport.requestRaw({
        idempotent: true,
        method: "GET",
        operationId: "getTileLayers",
        path: "/v1/tile-layers",
        surface: "tiles",
      });
      await vi.runAllTimersAsync();
      await settled;

      const rateLimit = {
        policies: [
          { name: "minute", quota: 600, remaining: 598, resetSeconds: 31, windowSeconds: 60 },
        ],
      };
      // The attempt that never arrived has no answer to report.
      expect(reports).toEqual([
        {
          attempt: 1,
          operationId: "getTileLayers",
          rateLimit,
          replayed: false,
          requestId: "2bf92f3577b34da6a3ce929d0e0e473",
          status: 503,
          surface: "tiles",
        },
        {
          attempt: 2,
          operationId: "getTileLayers",
          rateLimit,
          replayed: false,
          requestId: "3bf92f3577b34da6a3ce929d0e0e473",
          status: 200,
          surface: "tiles",
        },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("changes nothing the call answers when the hook throws, and surfaces the fault", async () => {
    const fault = new Error("the hook broke");
    const surfaced: Array<() => void> = [];
    const queued = vi.spyOn(globalThis, "queueMicrotask");

    try {
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { cookie: true },
        fetch: async () => new Response(JSON.stringify({ data: 1 }), { status: 200 }),
        onResponse: () => {
          // The task the transport queues next is the fault's: kept rather than run, so it is
          // asserted on rather than thrown into the runner.
          queued.mockImplementationOnce((task) => {
            surfaced.push(task);
          });
          throw fault;
        },
      });

      await expect(
        transport.request({
          idempotent: true,
          method: "GET",
          operationId: "getLayers",
          path: "/v1/layers",
          surface: "rest",
        }),
      ).resolves.toEqual({ data: 1 });
      expect(surfaced).toHaveLength(1);
      expect(surfaced[0]).toThrow(fault);
    } finally {
      queued.mockRestore();
    }
  });

  it("reports an answer the API gave again for a key it had seen as replayed", async () => {
    const reports: ResponseReport[] = [];
    const answers: Record<string, string>[] = [
      { "Idempotent-Replayed": "true" },
      { "Idempotent-Replayed": "TRUE" },
      { "Idempotent-Replayed": "false" },
      {},
    ];
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true },
      fetch: async () => new Response("{}", { headers: answers.shift() ?? {}, status: 201 }),
      onResponse: (report) => {
        reports.push(report);
      },
    });

    for (let call = 0; call < 4; call += 1) {
      await transport.requestRaw({
        idempotent: false,
        method: "POST",
        operationId: "postItinerary",
        path: "/v1/itineraries",
        surface: "rest",
        takesIdempotencyKey: true,
      });
    }

    expect(reports.map(({ replayed }) => replayed)).toEqual([true, true, false, false]);
  });

  it("refuses a hook that is no function at construction", () => {
    const options: unknown = { credential: { cookie: true }, onResponse: "log" };

    expect(() => new MountayaTransport(options as ClientOptions)).toThrow(
      /onResponse is "log"; pass a function/,
    );
  });
});

describe("MountayaTransport attempt budget", () => {
  /** How long the one attempt of a call that is never answered waits, on a fake clock. */
  const budgetOf = async (options: {
    readonly clientMs?: number;
    readonly callMs?: number;
    readonly serverMs?: number;
  }): Promise<number> => {
    vi.useFakeTimers();

    try {
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { cookie: true },
        fetch: (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
              once: true,
            });
          }),
        retry: { maxRetries: 0 },
        ...(options.clientMs === undefined ? {} : { timeoutMs: options.clientMs }),
      });
      const started = Date.now();
      const settled = transport
        .requestRaw({
          idempotent: true,
          method: "GET",
          operationId: "getItinerary",
          path: "/v1/itineraries/itin_1",
          serverBudgetMs: options.serverMs,
          surface: "rest",
          timeoutMs: options.callMs,
        })
        .catch(() => Date.now() - started);
      await vi.runAllTimersAsync();

      return Number(await settled);
    } finally {
      vi.useRealTimers();
    }
  };

  it("widens the client's budget to the operation's own plus a margin, and never narrows it", async () => {
    expect(await budgetOf({})).toBe(30_000);
    expect(await budgetOf({ serverMs: 30_000 })).toBe(35_000);
    expect(await budgetOf({ serverMs: 55_000 })).toBe(60_000);
    expect(await budgetOf({ clientMs: 120_000, serverMs: 30_000 })).toBe(120_000);
  });

  it("lets the call's own budget stand over both", async () => {
    expect(await budgetOf({ callMs: 1_000, serverMs: 55_000 })).toBe(1_000);
    expect(await budgetOf({ callMs: 90_000, clientMs: 10_000, serverMs: 30_000 })).toBe(90_000);
  });

  it("refuses an operation budget that is no whole number of milliseconds", async () => {
    const transport = new MountayaTransport({ credential: { cookie: true } });

    await expect(
      transport.requestRaw({
        idempotent: true,
        method: "GET",
        operationId: "getItinerary",
        path: "/v1/itineraries/itin_1",
        serverBudgetMs: 1.5,
        surface: "rest",
      }),
    ).rejects.toThrow(/getItinerary: serverBudgetMs is 1.5/);
  });
});

/** A fetch double answering `status` with an empty envelope, recording every call. */
const answering = (status: number) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(status < 400 ? { data: {} } : { errors: [] }), {
        headers: { "content-type": "application/json" },
        status,
      }),
  );

describe("MountayaTransport local credential refusals", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refuses a share-token write once, before any attempt, and never retries it", async () => {
    // A configuration error, not a connection one. Raised inside the retry loop it would read
    // as a request that failed before a response arrived, so it would be wrapped as a connection
    // error, slept on, and raised again, attempt after attempt, naming nothing. Fake timers make
    // the difference observable: a refusal the loop retried would be parked on its backoff timer
    // and never settle here.
    vi.useFakeTimers();
    const sent = answering(200);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { shareToken: "share_0123456789abcdef" },
      fetch: sent,
      retry: { maxRetries: 5 },
    });

    const failure = await transport
      .requestRaw({
        body: { name: "x" },
        idempotent: true,
        method: "PATCH",
        operationId: "patchItinerary",
        path: "/v1/itineraries/itin_1",
        surface: "rest",
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConfigurationError);
    expect(failure).not.toBeInstanceOf(MountayaConnectionError);
    expect(sent).not.toHaveBeenCalled();
    // Nothing is waiting to try again.
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sends the share token alone where the operation accepts one, when a key rides beside it", async () => {
    // A share token REPLACES the key: the server, sent both, would read the key and ignore
    // the token, so the pair is resolved here rather than sent.
    const sent = answering(200);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1", shareToken: "share_0123456789abcdef" },
      fetch: sent,
    });

    await getItinerary(transport, { itinerary_id: "itin_1" });

    const headers = new Headers(sent.mock.calls[0]?.[1]?.headers);
    expect(headers.get("X-Share-Token")).toBe("share_0123456789abcdef");
    expect(headers.get("X-API-Key")).toBeNull();
  });

  it("refuses a share token on a read that no share link reaches, before it is sent", async () => {
    // A GET, and still refused: the method is not the answer, the operation's `security` is.
    // The server would answer with a 401 that reads like a bad token.
    for (const credential of [
      { shareToken: "share_0123456789abcdef" },
      { publishableKey: "pk_1", shareToken: "share_0123456789abcdef" },
    ]) {
      const sent = answering(200);
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential,
        fetch: sent,
      });

      await expect(getItineraries(transport)).rejects.toThrow(
        /getItineraries does not accept a share token/,
      );
      expect(sent).not.toHaveBeenCalled();
    }
  });

  it("sends a share token on the catalog reads a share view makes beside its resource", async () => {
    // The layers manifest and the activity catalog declare the share token, so an anonymous
    // visitor's map and its activity labels are read under the link like the resource itself.
    const sent = answering(200);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { shareToken: "share_0123456789abcdef" },
      fetch: sent,
    });

    await getLayers(transport);
    await getActivities(transport);

    expect(sent).toHaveBeenCalledTimes(2);
    for (const call of sent.mock.calls) {
      expect(new Headers(call[1]?.headers).get("X-Share-Token")).toBe("share_0123456789abcdef");
    }
  });

  it("refuses a credential with no session token where every requirement names one", async () => {
    // `getOrganizationMembers` is a management read: its only requirement pairs the key with a
    // session token, and the server answers a bare key with a 401.
    for (const credential of [
      { publishableKey: "pk_1", userId: "usr_1" },
      { secretKey: "sk_test_key" },
      { shareToken: "share_0123456789abcdef" },
    ]) {
      const sent = answering(200);
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential,
        fetch: sent,
      });

      await expect(
        getOrganizationMembers(transport, { organization_id: "org_1" }),
      ).rejects.toBeInstanceOf(MountayaConfigurationError);
      expect(sent).not.toHaveBeenCalled();
    }
  });

  it("sends the management read once the key carries a session token", async () => {
    const sent = answering(200);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1", sessionToken: "sess_1" },
      fetch: sent,
    });

    await getOrganizationMembers(transport, { organization_id: "org_1" });

    expect(new Headers(sent.mock.calls[0]?.[1]?.headers).get("X-Session-Token")).toBe("sess_1");
  });

  it("applies none of the refusals to a cookie credential, which is outside the contract", async () => {
    // The web application's own session: no share-token, session-token or acting-user rule is
    // read against it, and it keeps reaching every operation it reached before.
    const sent = answering(200);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true },
      fetch: sent,
    });

    await getOrganizationMembers(transport, { organization_id: "org_1" });
    await getActivities(transport);

    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("sends a share visitor's read with their session alone where no share token is taken", async () => {
    // The visitor asked for their cookies, so the read `getItineraries` cannot take the token
    // for is carried by the session instead: sent with the browser's credentials and neither
    // the token nor a key.
    const sent = answering(200);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true, shareToken: "share_0123456789abcdef" },
      fetch: sent,
    });

    await getItineraries(transport);

    expect(sent).toHaveBeenCalledTimes(1);
    const init = sent.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(init?.credentials).toBe("include");
    expect(headers.get("X-Share-Token")).toBeNull();
    expect(headers.get("X-API-Key")).toBeNull();
  });
});

describe("MountayaTransport over a session token that is a function", () => {
  /** A client whose session token is whatever `current` holds when a request reads it. */
  const rotating = (first: string | undefined) => {
    const token = { current: first };
    const sent = answering(200);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test", tiles: "https://tiles.test" },
      credential: { publishableKey: "pk_1", sessionToken: () => token.current },
      fetch: sent,
      retry: { baseDelayMs: 0, maxDelayMs: 0 },
    });

    return { sent, token, transport };
  };

  /** The session token the request at `index` carried, or null where it carried none. */
  const tokenSent = (sent: ReturnType<typeof answering>, index: number): string | null =>
    new Headers(sent.mock.calls[index]?.[1]?.headers).get("X-Session-Token");

  it("sends the token the function answers when each call is made, so a rotation reaches the next one", async () => {
    // One client for the page's life: the credential is read per call rather than copied at
    // construction, so nothing is rebuilt when the token rotates.
    const { sent, token, transport } = rotating("sess_1");

    await getActivities(transport);
    token.current = "sess_2";
    await getActivities(transport);

    expect(tokenSent(sent, 0)).toBe("sess_1");
    expect(tokenSent(sent, 1)).toBe("sess_2");
  });

  it("reads it for every attempt, so a repeat carries the token current as it leaves", async () => {
    // A backoff can outlast a token's life, and a repeat sent with the token its first attempt
    // carried is answered with a 401 the repeat cannot recover from.
    let reads = 0;
    const sent = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("{}", { status: 503 }))
      .mockResolvedValue(
        new Response(JSON.stringify({ data: {} }), {
          headers: { "content-type": "application/json" },
        }),
      );
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: {
        publishableKey: "pk_1",
        sessionToken: () => {
          reads += 1;

          return `sess_${String(reads)}`;
        },
      },
      fetch: sent,
      retry: { baseDelayMs: 0, maxDelayMs: 0 },
    });

    await getActivities(transport);

    expect(sent).toHaveBeenCalledTimes(2);
    expect(tokenSent(sent, 0)).toBe("sess_1");
    expect(tokenSent(sent, 1)).toBe("sess_2");
  });

  it("refuses a repeat whose token the function no longer answers, carrying the key the call sent", async () => {
    // The first attempt went out, so the write may have been made: the refusal names the key a
    // caller sends the call again with.
    const token = { current: "sess_1" as string | undefined };
    const sent = vi.fn<typeof fetch>(async () => {
      token.current = undefined;

      return new Response("{}", { status: 503 });
    });
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1", sessionToken: () => token.current },
      fetch: sent,
      retry: { baseDelayMs: 0, maxDelayMs: 0 },
    });

    const failure = await transport
      .request({
        idempotencyKey: "order-7f3a",
        idempotent: false,
        method: "POST",
        operationId: "postItinerary",
        path: "/v1/itineraries",
        requiresSession: true,
        surface: "rest",
        takesIdempotencyKey: true,
      })
      .catch((error: unknown) => error);

    expect(sent).toHaveBeenCalledTimes(1);
    expect(failure).toBeInstanceOf(MountayaConfigurationError);
    expect(String(failure)).toMatch(/postItinerary requires a session token/);
    expect(failure).toHaveProperty("idempotencyKey", "order-7f3a");
  });

  it("refuses an answer without the session prefix before anything is sent", async () => {
    const { sent, transport } = rotating("pk_1");

    await expect(getActivities(transport)).rejects.toThrow(/sessionToken must start with "sess_"/);
    expect(sent).not.toHaveBeenCalled();
  });

  it("refuses an operation that requires a session while the function answers undefined", async () => {
    // Before the first mint lands, as a client built with no token refuses it.
    const { sent, transport } = rotating(undefined);

    await expect(
      transport.request({
        idempotent: true,
        method: "POST",
        operationId: "directions",
        path: "/graphql",
        read: true,
        requiresSession: true,
        surface: "data",
      }),
    ).rejects.toThrow(/directions requires a session token/);
    expect(sent).not.toHaveBeenCalled();

    // And a read that takes the key alone goes out with the key alone.
    await getActivities(transport);
    expect(tokenSent(sent, 0)).toBeNull();
  });

  it("projects the current token into mapCredential on every read", () => {
    const { token, transport } = rotating("sess_1");

    expect(transport.mapCredential).toEqual({ publishableKey: "pk_1", sessionToken: "sess_1" });

    token.current = "sess_2";
    expect(transport.mapCredential).toEqual({ publishableKey: "pk_1", sessionToken: "sess_2" });

    token.current = undefined;
    expect(transport.mapCredential).toEqual({ publishableKey: "pk_1" });
  });

  it("refuses an answer without the session prefix in mapCredential too", () => {
    const { transport } = rotating("tok_1");

    expect(() => transport.mapCredential).toThrow(MountayaConfigurationError);
  });

  it("reaches a stream opened after the rotation, through the seam its opener is handed", () => {
    const { token, transport } = rotating("sess_1");
    const open = () =>
      new Headers(transport.streamSeam.applyAuth({}, "GET", { requiresSession: true }).headers).get(
        "X-Session-Token",
      );

    expect(open()).toBe("sess_1");

    token.current = "sess_2";
    expect(open()).toBe("sess_2");
  });

  it("keeps one credentialScope across a rotation, naming that a session is held and never which", () => {
    // The cache key marks the session's presence and never its value, so a rotation evicts
    // nothing.
    const token = { current: "sess_1" };
    const transport = new MountayaTransport({
      credential: { publishableKey: "pk_1", sessionToken: () => token.current },
    });
    const before = transport.credentialScope;
    token.current = "sess_2";

    expect(transport.credentialScope).toBe(before);
    expect(before).not.toContain("sess_");
  });
});

describe("MountayaTransport and the secret key's reach", () => {
  it("sends a secret key to postSession, the one operation a secret key authenticates", async () => {
    const sent = answering(201);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { secretKey: "sk_test_key" },
      fetch: sent,
    });

    await postSession(transport, { body: { publishable_key: "pk_live_1" } });

    expect(new Headers(sent.mock.calls[0]?.[1]?.headers).get("X-API-Key")).toBe("sk_test_key");
  });

  it("refuses a secret key on every other operation that takes a credential before it is sent, a read as much as a write", async () => {
    // The API answers a secret key on an operation it does not authenticate with a 401 as if
    // nothing had been sent, which names neither the key nor the operation it cannot call.
    const sent = answering(200);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { secretKey: "sk_test_key" },
      fetch: sent,
    });

    await expect(getActivities(transport)).rejects.toThrow(
      /getActivities does not take a secret key/,
    );
    await expect(getItinerary(transport, { itinerary_id: "itin_1" })).rejects.toBeInstanceOf(
      MountayaConfigurationError,
    );
    expect(sent).not.toHaveBeenCalled();
  });

  it("refuses every other credential on postSession before it is sent", async () => {
    // A publishable key reaching postSession is a browser trying to mint its own session, and
    // the API would answer it with a 401 that says only that the credential is not accepted.
    for (const credential of [
      { publishableKey: "pk_1" },
      { publishableKey: "pk_1", sessionToken: "sess_1", userId: "usr_1" },
      { shareToken: "share_0123456789abcdef" },
    ]) {
      const sent = answering(201);
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential,
        fetch: sent,
      });

      await expect(
        postSession(transport, { body: { publishable_key: "pk_live_1" } }),
      ).rejects.toThrow(/postSession is authenticated by a secret key alone/);
      expect(sent).not.toHaveBeenCalled();
    }
  });

  it("sends postOrganizationLookup, which takes no credential, with nothing the credential holds", async () => {
    // Its `security` is empty: the key it resolves rides in the body. A share link visitor
    // reaches it as a key holder does, and no header or cookie of the credential's goes with it,
    // on any origin. `same-origin` would still attach the page's cookies where a host reaches the
    // API through its own origin, as behind a proxy at `/api`, the cookie credential's session
    // among them. The header naming the SDK and the language asked for are no part of the
    // credential, and ride it as they ride every request.
    onAnyPage();
    for (const rest of ["https://api.test", "/api"]) {
      for (const credential of [
        { cookie: true, userId: "usr_1" },
        { cookie: true, shareToken: "share_0123456789abcdef" },
        { publishableKey: "pk_1", sessionToken: "sess_1", userId: "usr_1" },
        { secretKey: "sk_test_key" },
      ] as const) {
        const sent = answering(200);
        const transport = new MountayaTransport({ baseUrls: { rest }, credential, fetch: sent });

        await postOrganizationLookup(transport, { body: { publishable_key: "pk_live_1" } });

        const init = sent.mock.calls[0]?.[1];
        const headers = new Headers(init?.headers);
        expect([...headers.keys()].sort()).toEqual([
          "accept",
          "accept-language",
          "content-type",
          "x-mountaya-client",
        ]);
        expect(headers.get("X-Mountaya-Client")).toBe(`mountaya-typescript/${packageJson.version}`);
        expect(headers.get("Accept-Language")).toBe("*");
        expect(init?.credentials).toBe("omit");
      }
    }
  });
});

describe("MountayaTransport X-Mountaya-Client", () => {
  /** What every request carries: the SDK's name and this package's own version. */
  const named = `mountaya-typescript/${packageJson.version}`;

  /** The header naming the SDK on each request a fetch double was handed, in order. */
  const namedOn = (sent: ReturnType<typeof answering>) =>
    sent.mock.calls.map(([, init]) => new Headers(init?.headers).get("X-Mountaya-Client"));

  it("names the SDK on a Map Studio call and a Tile API call, whatever the credential", async () => {
    for (const credential of [
      { publishableKey: "pk_1" },
      { publishableKey: "pk_1", sessionToken: "sess_1" },
      { shareToken: "share_0123456789abcdef" },
      { cookie: true },
    ] as const) {
      const sent = answering(200);
      const transport = new MountayaTransport({ credential, fetch: sent });

      // Operations a share link reaches, so every credential above can make both.
      await getItinerary(transport, { itinerary_id: "it_1" });
      await transport.requestBinary({
        acceptsShareToken: true,
        idempotent: true,
        method: "GET",
        operationId: "getItineraryTile",
        path: "/v1/itineraries/it_1/0/0/0.mvt",
        surface: "tiles",
      });

      expect(namedOn(sent)).toEqual([named, named]);
    }
  });

  it("names it on the call a secret key authenticates", async () => {
    const sent = answering(201);
    const transport = new MountayaTransport({
      credential: { secretKey: "sk_test_key" },
      fetch: sent,
    });

    await postSession(transport, { body: { publishable_key: "pk_live_1" } });

    expect(namedOn(sent)).toEqual([named]);
  });

  it("names it on every attempt of a call it repeats", async () => {
    const statuses = [503, 503];
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: [] }), {
          headers: { "content-type": "application/json" },
          status: statuses.shift() ?? 200,
        }),
    );
    const transport = new MountayaTransport({
      credential: { publishableKey: "pk_1" },
      fetch: sent,
      retry: { baseDelayMs: 0 },
    });

    await getActivities(transport);

    expect(namedOn(sent)).toEqual([named, named, named]);
  });

  it("writes it over a value the caller's init states, on a call the client does not make itself", () => {
    // It is the client's, as the credential's headers and the language are: a call that states
    // its own init states the rest of its headers, and never this one.
    const transport = new MountayaTransport({ credential: { publishableKey: "pk_1" } });
    const headers = new Headers(
      transport.applyAuth(
        { headers: { Accept: "text/event-stream", "x-mountaya-client": "my-app/1.0" } },
        "GET",
      ).headers,
    );

    expect(headers.get("X-Mountaya-Client")).toBe(named);
    expect(headers.get("Accept")).toBe("text/event-stream");
  });

  it("is never stated by a call made by its declaration, which names no header of its own", async () => {
    // A declared call names its `accept`, its `idempotencyKey` and its `ifMatch`, and no other
    // header, so the one naming the SDK is out of its reach: the type holds no member for it,
    // and a JavaScript caller that writes one anyway sends the client's.
    refuted<"headers" extends keyof RequestArgs ? true : false>(false);
    held<"ifMatch" extends keyof RequestArgs ? true : false>(true);

    const sent = answering(200);
    const transport = new MountayaTransport({
      credential: { publishableKey: "pk_1" },
      fetch: sent,
    });
    const declared = {
      headers: { "X-Mountaya-Client": "my-app/1.0" },
      idempotent: true,
      method: "GET",
      operationId: "getThing",
      path: "/v1/thing",
      surface: "rest",
    } as const;

    await transport.request(declared);

    expect(namedOn(sent)).toEqual([named]);
  });
});

/** answeringWith builds a fetch double answering every request with `body` as JSON. */
const answeringWith = (body: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }),
  );

describe("MountayaTransport members an answer leaves out", () => {
  /** The answer an organization's AI provider configuration is read with, leaving `base_url` out. */
  const config = {
    credential_hint: "IjkL",
    etag: '"d2"',
    model: "claude-sonnet-5-5",
    provider: "anthropic",
  };

  it("reads null for a member the operation types required and nullable, left out of its answer", async () => {
    // `base_url` is required and may be null: left out, it would reach the caller as undefined
    // behind a type that says `string | null`.
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1", sessionToken: "sess_1" },
      fetch: answeringWith({ data: config }),
    });

    const { data } = await getOrganizationAiProviderConfig(transport, {
      organization_id: "8f14e45f-ceea-467a-9575-3f1b1a2d9c47",
    });

    expect(data).toEqual({ ...config, base_url: null });
  });

  it("reads null at any depth, in each element of a list, and leaves an optional member out", async () => {
    // A segment's `steps` is required and may be null, and a step's `exit_number` is required and
    // may be null in each element of the list it holds; an itinerary's `etag` is optional.
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: answeringWith({
        data: {
          segments: [{ id: "s1" }, { id: "s2", steps: [{ from_index: 0, to_index: 1 }] }],
        },
      }),
    });

    const { data } = await getItinerary(transport, { itinerary_id: "itin_1" });
    const [first, second] = data.segments;

    expect(first?.steps).toBeNull();
    expect(second?.steps?.[0]?.exit_number).toBeNull();
    expect(data.description).toBeNull();
    expect(Object.hasOwn(data, "etag")).toBe(false);
  });

  it.each([
    ["an operation the client does not type", "getThing"],
    ["an operation id every object inherits", "toString"],
  ])("leaves an answer to %s as it arrived", async (_label, operationId) => {
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: answeringWith({ data: {} }),
    });

    const body = await transport.request({
      idempotent: true,
      method: "GET",
      operationId,
      path: "/v1/thing",
      surface: "rest",
    });

    expect(body).toEqual({ data: {} });
  });
});

describe("MountayaTransport date decoding", () => {
  /** A timestamp the tests put where a name or a free-form value goes. */
  const STAMP = "2026-03-14T09:26:53.000Z";

  it("decodes no Date in a request built by hand without a mask", async () => {
    // A consumer's own operation names its instants, or has none: the transport cannot tell a
    // `created_at` from a `name` that holds a timestamp, and does not guess.
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: answeringWith({ data: { created_at: STAMP } }),
    });

    const body = await transport.request({
      idempotent: true,
      method: "GET",
      operationId: "getThing",
      path: "/v1/thing",
      surface: "rest",
    });

    expect(body).toEqual({ data: { created_at: STAMP } });
  });

  it("decodes the instants a request's mask names, and no other string", async () => {
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: answeringWith({ data: { created_at: STAMP, name: STAMP } }),
    });

    const body = await transport.request({
      dates: { data: { created_at: true } },
      idempotent: true,
      method: "GET",
      operationId: "getThing",
      path: "/v1/thing",
      surface: "rest",
    });

    expect(body).toEqual({ data: { created_at: new Date(STAMP), name: STAMP } });
  });

  it("decodes a generated operation's declared instants, and leaves a timestamp-valued name and property value strings", async () => {
    // `WaypointProperty.value` is typed a string and holds dates written as a full timestamp.
    // Decoded, it would reach the studio as a `Date` behind that type, and `.trim()` would throw.
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: answeringWith({
        data: {
          created_at: STAMP,
          groups: [{ created_at: STAMP, name: STAMP }],
          name: STAMP,
          published_at: null,
          segments: [{ created_at: STAMP, name: STAMP, start_at: STAMP }],
          updated_at: STAMP,
          waypoints: [
            {
              created_at: STAMP,
              properties: [{ format: "date", key: "opens", label: "Opens", value: STAMP }],
              timing: { cutoff_at: STAMP },
            },
          ],
        },
      }),
    });

    const { data } = await getItinerary(transport, { itinerary_id: "itin_1" });
    const [segment] = data.segments;
    const [waypoint] = data.waypoints;

    expect(data.created_at).toEqual(new Date(STAMP));
    expect(data.updated_at).toEqual(new Date(STAMP));
    expect(data.published_at).toBeNull();
    expect(data.name).toBe(STAMP);
    expect(data.groups[0]?.created_at).toEqual(new Date(STAMP));
    expect(data.groups[0]?.name).toBe(STAMP);
    expect(segment?.created_at).toEqual(new Date(STAMP));
    expect(segment?.start_at).toEqual(new Date(STAMP));
    expect(segment?.name).toBe(STAMP);
    expect(waypoint?.created_at).toEqual(new Date(STAMP));
    expect(waypoint?.properties?.[0]?.value).toBe(STAMP);
    expect(waypoint?.timing?.cutoff_at).toEqual(new Date(STAMP));
  });

  it("fails a generated operation's answer whose declared instant names none, naming the field", async () => {
    // Declared, and naming no real instant: read as the second of March it would be another
    // instant, and kept it would be a string behind a type that says `Date`.
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: answeringWith({
        data: { created_at: STAMP, waypoints: [{ timing: { cutoff_at: "2026-02-30T00:00:00Z" } }] },
      }),
    });

    const failure = await getItinerary(transport, { itinerary_id: "itin_1" }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(MountayaApiError);
    expect((failure as MountayaApiError).status).toBe(200);
    expect((failure as Error).message).toMatch(
      /^getItinerary: the 200 answer does not decode, since cutoff_at, which the contract declares an instant/,
    );
  });
});

describe("ClientOptions.baseUrls, as a consumer under exactOptionalPropertyTypes writes it", () => {
  /**
   * diagnosticsOf type-checks `lines` as a module beside this suite, under the options the
   * package's suites are checked with and `exactOptionalPropertyTypes` on, and answers each
   * diagnostic by its code and the text it underlines.
   *
   * A conditional-type probe cannot stand in for it: the flag changes what an assignment of
   * `undefined` to an optional member means, and `extends` reads the member's declared type.
   */
  const diagnosticsOf = (lines: readonly string[]): ReadonlyArray<{ at: string; code: number }> => {
    const configPath = join(import.meta.dirname, "../../../tsconfig.test.json");
    const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
    if (error !== undefined) {
      throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
    }

    const options = {
      ...ts.parseJsonConfigFileContent(config, ts.sys, dirname(configPath)).options,
      exactOptionalPropertyTypes: true,
    };
    const path = join(import.meta.dirname, "transport.judged.ts");
    const text = lines.join("\n");

    // The module exists nowhere but here: the host answers for it, and reads every other file
    // from disk.
    const host = ts.createCompilerHost(options);
    const { fileExists, readFile } = host;
    host.fileExists = (file) => file === path || fileExists(file);
    host.readFile = (file) => (file === path ? text : readFile(file));

    const program = ts.createProgram({ host, options, rootNames: [path] });
    const module = program.getSourceFile(path);
    if (module === undefined) {
      throw new Error("the judged module was not read");
    }

    return [
      ...program.getSyntacticDiagnostics(module),
      ...program.getSemanticDiagnostics(module),
    ].map((diagnostic) => ({
      at: text.slice(diagnostic.start ?? 0, (diagnostic.start ?? 0) + (diagnostic.length ?? 0)),
      code: diagnostic.code,
    }));
  };

  it("takes an entry written as undefined, which a caller forwarding an optional URL writes", () => {
    // Option validation reads an entry written as undefined as an omitted one. Typed as
    // `Partial<Record<Surface, string>>`, the same entry is TS2375 for a consumer compiling
    // with the flag, against a declaration they cannot edit.
    expect(
      diagnosticsOf([
        'import type { BaseUrlOverrides, ClientOptions } from "./transport.js";',
        "declare const restUrl: string | undefined;",
        "export const overrides: BaseUrlOverrides = { data: undefined, rest: restUrl, tiles: undefined };",
        'export const options: ClientOptions = { baseUrls: { rest: restUrl }, credential: { publishableKey: "pk_1" } };',
        'export const whole: ClientOptions = { baseUrls: overrides, credential: { publishableKey: "pk_1" } };',
      ]),
    ).toEqual([]);
  }, 60_000);

  it("still refuses a surface the client does not have, and an entry that is no string", () => {
    expect(
      diagnosticsOf([
        'import type { ClientOptions } from "./transport.js";',
        'export const unknownSurface: ClientOptions = { baseUrls: { maps: "https://maps.example.test" }, credential: { publishableKey: "pk_1" } };',
        'export const notAString: ClientOptions = { baseUrls: { rest: 8080 }, credential: { publishableKey: "pk_1" } };',
      ]).map(({ at }) => at),
    ).toEqual(["maps", "rest"]);
  }, 60_000);
});

describe("MountayaTransport option validation", () => {
  /** The credential every construction below takes, so each case varies one option alone. */
  const key = { publishableKey: "pk_1" } as const;

  it.each([Number.NaN, 0, -1, Number.POSITIVE_INFINITY, 1.5, 2 ** 31])(
    "refuses a timeoutMs of %s at construction, naming the option and the value",
    (timeoutMs) => {
      // Each of these fails late without the check: NaN, a negative and Infinity reject the first
      // call with the runtime's own RangeError, 0 aborts every attempt, a fraction is refused by
      // the timer, and a value past the timer's range fires at once.
      const construct = () => new MountayaTransport({ credential: key, timeoutMs });

      expect(construct).toThrow(MountayaConfigurationError);
      expect(construct).toThrow(`timeoutMs is ${String(timeoutMs)}`);
    },
  );

  it.each([Number.NaN, -1, Number.POSITIVE_INFINITY, 1.5])(
    "refuses a retry.maxRetries of %s at construction",
    (maxRetries) => {
      // A NaN or infinite ceiling never reaches `attempt >= maxRetries`, so a 429 is repeated
      // without end.
      const construct = () => new MountayaTransport({ credential: key, retry: { maxRetries } });

      expect(construct).toThrow(MountayaConfigurationError);
      expect(construct).toThrow(`retry.maxRetries is ${String(maxRetries)}`);
    },
  );

  it.each([Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31])(
    "refuses a retry delay of %s at construction",
    (delay) => {
      for (const retry of [{ baseDelayMs: delay }, { maxDelayMs: delay }]) {
        const [member] = Object.keys(retry);
        const construct = () => new MountayaTransport({ credential: key, retry });

        expect(construct).toThrow(MountayaConfigurationError);
        expect(construct).toThrow(`retry.${member} is ${String(delay)}`);
      }
    },
  );

  it.each([
    "api.example.com",
    "https://api.example.com?region=eu",
    "https://api.example.com#top",
    "//api.example.com",
    "ftp://api.example.com",
    " https://api.example.com",
    // A path that starts with one "/" and that the join resolves to "//host", which a fetch
    // reads as another origin: a backslash is a slash to the URL parser, and dot segments go.
    "/\\other.example",
    "/.//other.example",
    "/api/../..//other.example",
    // Whitespace the join reads differently from how it is written: at the end of an absolute
    // base it breaks the join outright, and at the end of a path it is sent as `%20`.
    "https://api.example.com ",
    "https://api.example.com/v1 ",
    "/api ",
    // A base the join cannot parse at all, which would otherwise throw the URL parser's own
    // TypeError at construction: a port out of range, and a scheme with no host.
    "https://api.example.com:99999",
    "http://",
  ])("refuses a baseUrls entry of %j at construction", (url) => {
    // A scheme-less host is joined as a path on the page's own origin, so every request goes
    // to the application itself and fails there as a 404, or as a connection error (the page's
    // HTML in place of JSON, or in Node no origin at all) that names nothing the caller set.
    for (const surface of ["data", "rest", "tiles"] as const) {
      const construct = () =>
        new MountayaTransport({ baseUrls: { [surface]: url }, credential: key });

      expect(construct).toThrow(MountayaConfigurationError);
      expect(construct).toThrow(`baseUrls.${surface} is ${JSON.stringify(url)}`);
    }
  });

  it.each([
    "/\\other.example",
    "/.//other.example",
    "/api/../..//other.example",
    "//api.example.com",
    "api.example.com",
    "/api ",
  ])("refuses a baseUrls entry of %j on a page, as it does where no page stands", (url) => {
    // The rule judges the path a base joins to, and the page's origin is no part of it: behind
    // an origin a path that resolves to "//host" opens with no "//", and it would be sent to
    // `https://app.example.com//host/...`. So a client constructs on a page exactly where it
    // constructs in Node.
    vi.stubGlobal("location", { href: "https://app.example.com/studio" });
    for (const surface of ["data", "rest", "tiles"] as const) {
      const construct = () =>
        new MountayaTransport({ baseUrls: { [surface]: url }, credential: key });

      expect(construct).toThrow(MountayaConfigurationError);
      expect(construct).toThrow(`baseUrls.${surface} is ${JSON.stringify(url)}`);
    }
  });

  it.each(["https://api.example.com", "http://localhost:8080/v1"])(
    "takes an absolute baseUrls entry of %j on a page and where no page stands alike",
    (url) => {
      const construct = () => new MountayaTransport({ baseUrls: { rest: url }, credential: key });

      expect(construct).not.toThrow();
      vi.stubGlobal("location", { href: "https://app.example.com/studio" });
      expect(construct).not.toThrow();
    },
  );

  it.each(["", "/", "/api", "/api/v1"])(
    "takes a baseUrls entry of %j on a page, and refuses it where no page stands",
    (url) => {
      const construct = () => new MountayaTransport({ baseUrls: { rest: url }, credential: key });

      expect(construct).toThrow(MountayaConfigurationError);
      vi.stubGlobal("location", { href: "https://app.example.com/studio" });
      expect(construct).not.toThrow();
    },
  );

  it.each([
    "https://user:s3cret@api.example.com",
    "https://user@api.example.com",
    "http://:s3cret@localhost:8080/v1",
  ])(
    "refuses a baseUrls entry carrying a username or a password, without quoting it: %j",
    (url) => {
      // A URL with userinfo passes every rule above, and fetch refuses each request built from it
      // with a TypeError: the first call fails as a connection error, after its retries.
      for (const surface of ["data", "rest", "tiles"] as const) {
        const construct = () =>
          new MountayaTransport({ baseUrls: { [surface]: url }, credential: key });

        expect(construct).toThrow(MountayaConfigurationError);
        expect(construct).toThrow(
          `baseUrls.${surface} carries a username or a password before its host, which fetch refuses in a request's URL; pass the URL without them, and authenticate through the client's credential.`,
        );
        expect(construct).not.toThrow(/s3cret|user[:@]/);
      }
    },
  );

  it.each([
    // Each holds a password in a spelling the URL parser reads as no userinfo, or refuses to
    // read at all: whitespace ahead of it, no host, a port out of range, no scheme, a bare host,
    // and one slash after the scheme.
    " https://user:s3cret@api.example.com",
    "https://user:s3cret@",
    "https://user:s3cret@api.example.com:99999",
    "//user:s3cret@api.example.com",
    "user:s3cret@api.example.com",
    "https:/user:s3cret@api.example.com",
  ])(
    "refuses a baseUrls entry that is no base URL and holds an at sign, without quoting it: %j",
    (url) => {
      // The refusal of a base that cannot be joined quotes the value it refuses, and what stands
      // before an at sign may be a password, which then reaches a log or an error report.
      for (const surface of ["data", "rest", "tiles"] as const) {
        const construct = () =>
          new MountayaTransport({ baseUrls: { [surface]: url }, credential: key });

        expect(construct).toThrow(MountayaConfigurationError);
        expect(construct).toThrow(
          `baseUrls.${surface} holds an "@" and is no base URL this client can join a path onto, so its value is not quoted: a username or a password may stand before the "@".`,
        );
        expect(construct).not.toThrow(/s3cret|user[:@]/);
      }
    },
  );

  it("takes an at sign that is no part of a base URL's authority", async () => {
    const sent = answering(200);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.example.com/tenants/@acme" },
      credential: key,
      fetch: sent,
    });

    await getActivities(transport);

    expect(sent.mock.calls[0]?.[0]).toBe("https://api.example.com/tenants/@acme/v1/activities");
  });

  it.each<[string, () => unknown]>([
    ["an object with no prototype", () => Object.create(null)],
    [
      "an object whose toString throws",
      () => ({
        toString() {
          throw new Error("no");
        },
      }),
    ],
  ])("names the option where its value is %s, which String cannot print", (_what, build) => {
    // A refusal spells the value it refuses, and a value `String` throws on turned the refusal
    // into a TypeError naming nothing.
    const options = (member: object): ClientOptions =>
      ({ credential: key, ...member }) as ClientOptions;

    for (const [path, member] of [
      ["timeoutMs", { timeoutMs: build() }],
      ["retry.maxRetries", { retry: { maxRetries: build() } }],
      ["retry.baseDelayMs", { retry: { baseDelayMs: build() } }],
      ["baseUrls.rest", { baseUrls: { rest: build() } }],
    ] as const) {
      const construct = () => new MountayaTransport(options(member));

      expect(construct, path).toThrow(MountayaConfigurationError);
      expect(construct, path).toThrow(`${path} is an object; `);
    }
  });

  it.each<[string, unknown]>([
    ["a tag with a line break inside it", "fr\nX-Injected: 1"],
    ["a tag with a NUL inside it", "fr\u0000CH"],
    ["a tag with a control character inside it", "fr\u0001CH"],
    ["a tag with a character outside Latin-1", "fr\u2026"],
    ["a tag with a letter of Latin-1", "fr-\u00e7"],
    ["a tag with a no-break space inside it", "fr,\u00a0en"],
    ["a tag with a tab inside it", "fr,\ten"],
    ["a tag with a line break after it", "fr\n"],
    ["a number", 42],
    ["null", null],
  ])("refuses a language that is %s at construction, naming the option", (_what, language) => {
    // No request header carries it: a header carries printable ASCII alone. A runtime refuses
    // some of these, and the first call would reject as a connection failure after its retries,
    // telling the reader to check the network; another sends a letter of Latin-1 as bytes the
    // API reads as other letters.
    const construct = () => new MountayaTransport({ credential: key, language } as ClientOptions);

    expect(construct).toThrow(MountayaConfigurationError);
    expect(construct).toThrow(/^language is .+; pass a BCP 47 tag such as "fr" or "pt-BR"/);
  });

  it.each<[string, string]>([
    ["empty", ""],
    ["one space", " "],
    ["whitespace alone", " \t\r\n"],
  ])("refuses a language that is %s at construction, naming the option", (_what, language) => {
    // A request would carry either as an `Accept-Language` with nothing in it, which states no
    // language and reads in a log as one that was set.
    const construct = () => new MountayaTransport({ credential: key, language });

    expect(construct).toThrow(MountayaConfigurationError);
    expect(construct).toThrow(
      `language is ${JSON.stringify(language)}; pass a BCP 47 tag such as "fr" or "pt-BR"`,
    );
    expect(construct).toThrow(
      /or leave it out to send "\*", which asks for no language in particular\.$/,
    );
  });

  it.each(["fr", "pt-BR", "zh-Hant-TW", "fr-CH, fr;q=0.9, en;q=0.8", "*"])(
    "takes the language %j and sends it",
    async (language) => {
      const sent = answering(200);
      const transport = new MountayaTransport({ credential: key, fetch: sent, language });

      await getActivities(transport);

      expect(new Headers(sent.mock.calls[0]?.[1]?.headers).get("Accept-Language")).toBe(language);
    },
  );

  it("takes a language with spaces around it, which are printable", async () => {
    // A space is printable ASCII, so a tag it stands around is carried, and the runtime sends
    // the value without them.
    const sent = answering(200);
    const transport = new MountayaTransport({ credential: key, fetch: sent, language: " fr " });

    await getActivities(transport);

    expect(new Headers(sent.mock.calls[0]?.[1]?.headers).get("Accept-Language")).toBe("fr");
  });

  it("sends the language on every surface and answers it from requestLanguage", async () => {
    const sent = answering(200);
    const transport = new MountayaTransport({ credential: key, fetch: sent, language: "fr" });

    await getActivities(transport);
    await transport.requestBinary({
      idempotent: true,
      method: "GET",
      operationId: "getItineraryTile",
      path: "/v1/itineraries/it_1/0/0/0.mvt",
      surface: "tiles",
    });
    await transport.requestRaw({
      body: { query: "{ __typename }" },
      idempotent: true,
      method: "POST",
      operationId: "search",
      path: "/graphql",
      read: true,
      surface: "data",
    });

    expect(sent.mock.calls.map(([url]) => new URL(String(url)).host)).toEqual([
      "api.mountaya.com",
      "tiles.mountaya.com",
      "data.mountaya.com",
    ]);
    expect(
      sent.mock.calls.map(([, init]) => new Headers(init?.headers).get("Accept-Language")),
    ).toEqual(["fr", "fr", "fr"]);
    expect(transport.requestLanguage).toBe("fr");
  });

  it("sends the wildcard on every surface, and answers no language, for a client built with none", async () => {
    // `*` asks for no language in particular, so the language an answer is written in is the
    // client's configuration and never one the runtime writes for a request that names none, as
    // a browser does from its own preferences. A renderer reading `requestLanguage` still learns
    // that the client was given none, and falls back to its own.
    const sent = answering(200);
    const transport = new MountayaTransport({ credential: key, fetch: sent });

    await getActivities(transport);
    await transport.requestBinary({
      idempotent: true,
      method: "GET",
      operationId: "getItineraryTile",
      path: "/v1/itineraries/it_1/0/0/0.mvt",
      surface: "tiles",
    });
    await transport.requestRaw({
      body: { query: "{ __typename }" },
      idempotent: true,
      method: "POST",
      operationId: "search",
      path: "/graphql",
      read: true,
      surface: "data",
    });

    expect(
      sent.mock.calls.map(([, init]) => new Headers(init?.headers).get("Accept-Language")),
    ).toEqual(["*", "*", "*"]);
    expect(transport.requestLanguage).toBeUndefined();
  });

  it.each<[string, unknown]>([
    ["a number", 5],
    ["a string", "fetch"],
    ["null", null],
    ["an object", {}],
  ])("refuses a fetch that is %s at construction, naming the option", (_what, fetchOption) => {
    const construct = () =>
      new MountayaTransport({ credential: key, fetch: fetchOption } as ClientOptions);

    expect(construct).toThrow(MountayaConfigurationError);
    expect(construct).toThrow(
      /^fetch is .+; pass a function that takes what the global fetch takes, or leave it out to call the global one\.$/,
    );
  });

  it("names the scheme a bare host is missing", () => {
    expect(
      () => new MountayaTransport({ baseUrls: { rest: "api.example.com" }, credential: key }),
    ).toThrow("https://api.example.com");
  });

  it.each([
    ["no page at all, as in Node", undefined],
    ["a page whose address names no origin", "file:///Users/ada/index.html"],
  ])(
    "refuses a path or an empty base as it is built where there is %s, since it names no place",
    (_where, href) => {
      // A path is read against the page's own origin, and with none there is no place to send the
      // request: handed to fetch as written, it fails at the first call, far from the option.
      if (href !== undefined) {
        vi.stubGlobal("location", { href });
      }

      for (const [surface, base] of [
        ["tiles", "/tiles"],
        ["rest", ""],
        ["data", "/gateway/../data"],
      ] as const) {
        const construct = () =>
          new MountayaTransport({ baseUrls: { [surface]: base }, credential: key });

        expect(construct).toThrow(MountayaConfigurationError);
        expect(construct).toThrow(
          `baseUrls.${surface} is ${JSON.stringify(base)}, a path read against the page's own origin, and no page here names an http or https origin to read it against; pass an http or https URL, such as "https://maps.example.com${base === "" ? "" : base}".`,
        );
      }
    },
  );

  it("refuses a baseUrls or retry that is not an object, which a JavaScript caller can pass", () => {
    // The compiler refuses both. A caller outside it would otherwise see the value ignored in
    // silence: a string spread over the defaults adds keys no surface reads.
    const bare: unknown = { baseUrls: "api.example.com", credential: key };
    const count: unknown = { credential: key, retry: 3 };

    expect(() => new MountayaTransport(bare as ClientOptions)).toThrow(
      'baseUrls is "api.example.com"',
    );
    expect(() => new MountayaTransport(count as ClientOptions)).toThrow("retry is 3");
  });

  it("accepts every value inside each option's range and carries a request with it", async () => {
    // The other edge of the same rule: a check that refused a zero delay, a large retry count
    // or a relative base on a page would pass every refusal above and break a real configuration.
    onAnyPage();
    const configurations: readonly Partial<ClientOptions>[] = [
      { timeoutMs: 1 },
      { timeoutMs: 2 ** 31 - 1 },
      { retry: { baseDelayMs: 0, maxDelayMs: 0.5, maxRetries: 0 } },
      { retry: { baseDelayMs: 2 ** 31 - 1, maxDelayMs: 2 ** 31 - 1, maxRetries: 2 ** 31 } },
      { retry: { maxRetries: Number.MAX_SAFE_INTEGER } },
      { baseUrls: { rest: "" } },
      { baseUrls: { rest: "/" } },
      { baseUrls: { rest: "/api" } },
      // Dot segments that stay on the page's origin resolve as a URL does, to `/api/`.
      { baseUrls: { rest: "/gateway/../api" } },
      { baseUrls: { rest: "http://localhost:8080/v1/" } },
      { baseUrls: { rest: "HTTPS://API.EXAMPLE.COM" } },
    ];

    for (const configuration of configurations) {
      const sent = answering(200);
      const transport = new MountayaTransport({ credential: key, fetch: sent, ...configuration });

      await getActivities(transport);

      expect(sent, JSON.stringify(configuration)).toHaveBeenCalledTimes(1);
    }
  });

  it("reads an undefined member as omitted, so a forwarded optional keeps its default", async () => {
    // A caller forwarding an optional value writes `rest: config.restUrl` whether or not the
    // config holds one. Spread over the defaults, that `undefined` would replace the default host
    // and the first call would throw a TypeError while joining the URL.
    const sent = answering(200);
    const transport = new MountayaTransport({
      baseUrls: { data: undefined, rest: undefined, tiles: undefined },
      credential: key,
      fetch: sent,
      retry: { baseDelayMs: undefined, maxDelayMs: undefined, maxRetries: undefined },
      timeoutMs: undefined,
    });

    await getActivities(transport);

    expect(sent.mock.calls[0]?.[0]).toBe("https://api.mountaya.com/v1/activities");
    expect(transport.tilesBaseUrl).toBe("https://tiles.mountaya.com");
    expect(transport.restBaseUrl).toBe("https://api.mountaya.com");
  });

  it("answers the Map Studio API's address it was given", () => {
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.staging.example.test" },
      credential: key,
    });

    expect(transport.restBaseUrl).toBe("https://api.staging.example.test");
  });

  it.each([
    ["no options at all", []],
    ["undefined", [undefined]],
    ["null", [null]],
    ["a bare key", ["pk_live_1"]],
  ])(
    "refuses %s in place of the options, from every constructor that takes them",
    (_label, args) => {
      // `new Mountaya()` in a JavaScript caller, or a configuration read that came back empty:
      // read as an object, it would throw a TypeError reading `credential` off nothing, which
      // names neither the options nor the fix. The refusal names the value's type and never the
      // value, which may be a key.
      for (const [name, target] of [
        ["MountayaTransport", MountayaTransport],
        ['Mountaya from "@mountaya/client"', Mountaya],
        ['Mountaya from "@mountaya/client/browser"', BrowserMountaya],
      ] as const) {
        const construct = (): unknown => Reflect.construct(target, args);

        expect(construct, name).toThrow(MountayaConfigurationError);
        expect(construct, name).toThrow(
          /^options is (undefined|null|a string); pass \{ credential/,
        );
        expect(construct, name).not.toThrow(/pk_live_1/);
      }
    },
  );

  it.each([
    ["no credential at all", undefined],
    ["a key beside cookie: false", { cookie: false, publishableKey: "pk_1" }],
    ["a secret key beside a cookie", { cookie: false, secretKey: "sk_1" }],
    ["cookie: false alone", { cookie: false }],
  ])("refuses %s at construction, before anything is sent", (_label, credential) => {
    // Read as a cookie credential, `{ publishableKey, cookie: false }` would send no key: every
    // REST call answers 401 while the map, handed the key, works. Read as an object,
    // `credential: undefined` would throw a TypeError from inside the credential check. Each is
    // refused where it is written.
    const sent = answering(200);
    const options: unknown = { credential, fetch: sent };
    const construct = () => new MountayaTransport(options as ClientOptions);

    expect(construct).toThrow(MountayaConfigurationError);
    expect(sent).not.toHaveBeenCalled();
  });

  it("reads a credential member written as undefined as omitted, in every projection", async () => {
    // The request's headers, the map's projection and the cache scope read one credential, and
    // an absent share token or key must be absent from all three alike.
    const withoutShare = new MountayaTransport({
      credential: { publishableKey: "pk_1", shareToken: undefined },
    });
    const cookie = new MountayaTransport({
      credential: { cookie: true, publishableKey: undefined },
    });

    expect(withoutShare.mapCredential).toEqual({ publishableKey: "pk_1" });
    expect(withoutShare.credentialScope).toBe("key:pk_1");
    expect(cookie.mapCredential).toEqual({ cookie: true });
    expect(cookie.credentialScope).toBe("cookie");
  });

  it("refuses a per-call retry member before the first attempt, naming the operation", async () => {
    const sent = answering(200);
    const transport = new MountayaTransport({ credential: key, fetch: sent });

    const failure = await getActivities(transport, { retry: { maxRetries: Number.NaN } }).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(MountayaConfigurationError);
    expect((failure as Error).message).toContain("getActivities: retry.maxRetries is NaN");
    expect(sent).not.toHaveBeenCalled();
  });
});

/** A publishable key, which every read below can be made with. */
const publishableCredential = { publishableKey: "pk_1" } as const;

/**
 * A fetch that never answers on its own and rejects, as fetch does, with its signal's reason once
 * the signal aborts: the double a timeout or a caller's abort has something to end.
 */
const unanswered = () =>
  vi.fn<typeof fetch>(
    (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
  );

/**
 * A fetch that never answers on its own and rejects, once its signal aborts, with an
 * `AbortError` of its own making rather than the signal's reason, as the `whatwg-fetch` polyfill
 * React Native's fetch is built on does.
 */
const unansweredWithOwnAbort = () =>
  vi.fn<typeof fetch>(
    (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      }),
  );

/**
 * A fetch whose response has its headers at once and its JSON body in two pieces `gapMs` apart,
 * and whose body fails with the signal's reason if the signal aborts meanwhile, as a real fetch's
 * does. What a timeout that stayed armed through the body read would cut off.
 */
const slowBody = (json: unknown, gapMs: number) =>
  vi.fn<typeof fetch>(async (_input, init) => {
    const signal = init?.signal;
    const bytes = new TextEncoder().encode(JSON.stringify(json));
    const half = Math.floor(bytes.length / 2);

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, half));
        const rest = setTimeout(() => {
          controller.enqueue(bytes.slice(half));
          controller.close();
        }, gapMs);
        signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(rest);
            controller.error(signal.reason);
          },
          { once: true },
        );
      },
    });

    return new Response(body, { headers: { "content-type": "application/json" } });
  });

/** A fetch whose 200 body breaks off after its first bytes, as a dropped connection's does. */
const brokenBody = (failure: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"data":'));
            controller.error(failure);
          },
        }),
        { headers: { "content-type": "application/json" } },
      ),
  );

/**
 * Runs `test` with `AbortSignal.any` and `AbortSignal.timeout` removed, as React Native before 0.87
 * lacks both and Safari lacks `any` before 17.4, and puts them back afterwards whatever the test
 * did.
 */
const withoutSignalStatics = async (test: () => Promise<void>): Promise<void> => {
  const any = Object.getOwnPropertyDescriptor(AbortSignal, "any");
  const timeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
  Reflect.deleteProperty(AbortSignal, "any");
  Reflect.deleteProperty(AbortSignal, "timeout");

  try {
    expect(typeof Reflect.get(AbortSignal, "any")).toBe("undefined");
    expect(typeof Reflect.get(AbortSignal, "timeout")).toBe("undefined");
    await test();
  } finally {
    if (any !== undefined) {
      Object.defineProperty(AbortSignal, "any", any);
    }
    if (timeout !== undefined) {
      Object.defineProperty(AbortSignal, "timeout", timeout);
    }
  }
};

/** The two runtimes a caller's abort is proven on: with `AbortSignal.any`, and without it. */
const RUNTIMES = ["with", "without"] as const;

/** Runs `test` on the runtime `runtime` names. */
const onRuntime = (runtime: (typeof RUNTIMES)[number], test: () => Promise<void>): Promise<void> =>
  runtime === "with" ? test() : withoutSignalStatics(test);

/**
 * Settles as `call` does, or with `"pending"` once `ms` have passed and it has not: a call that
 * never settles fails an assertion here rather than the test's timeout.
 */
const within = async <T>(call: Promise<T>, ms: number): Promise<T | "pending"> => {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      call,
      new Promise<"pending">((resolve) => {
        timer = setTimeout(() => {
          resolve("pending");
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Settles as `call` has, or with `"pending"` where it has not settled yet. It waits on no timer,
 * so a case that drives the clock itself reads the call's state between two advances.
 */
const soFar = <T>(call: Promise<T>): Promise<T | "pending"> =>
  Promise.race([call, Promise.resolve("pending" as const)]);

/**
 * A fetch answering `status` with its headers at once and a body that stops after its first
 * chunk, and `reading`, which settles once that chunk has been asked for: the moment a read of the
 * body is under way. The body fails with its signal's reason if that signal aborts, as a real
 * fetch's does, so on a runtime with `AbortSignal.any` the caller's abort reaches it.
 */
const stallingBody = (status: number) => {
  let started: () => void = () => {};
  const reading = new Promise<void>((resolve) => {
    started = resolve;
  });

  const sent = vi.fn<typeof fetch>(async (_input, init) => {
    const signal = init?.signal;
    let pulled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (!pulled) {
            pulled = true;
            controller.enqueue(new TextEncoder().encode('{"errors":'));
            started();
          }

          // Nothing more arrives: the next pull waits for good.
          return new Promise<void>(() => {});
        },
        start(controller) {
          signal?.addEventListener("abort", () => controller.error(signal.reason), {
            once: true,
          });
        },
      },
      // No read ahead, so the first pull is a reader asking rather than the stream filling up.
      { highWaterMark: 0 },
    );

    return new Response(body, { headers: { "content-type": "application/json" }, status });
  });

  return { reading, sent };
};

describe("MountayaTransport on a runtime without AbortSignal.any and AbortSignal.timeout", () => {
  it("still times an attempt out", async () => {
    vi.useFakeTimers();

    try {
      await withoutSignalStatics(async () => {
        const transport = new MountayaTransport({
          credential: publishableCredential,
          fetch: unanswered(),
          retry: { maxRetries: 0 },
          timeoutMs: 20,
        });

        // The call's own budget, since the operation's would widen the client's.
        const failure = getActivities(transport, { timeoutMs: 20 }).catch(
          (error: unknown) => error,
        );

        await vi.advanceTimersByTimeAsync(19);
        await expect(soFar(failure)).resolves.toBe("pending");

        await vi.advanceTimersByTimeAsync(1);
        expect(await failure).toBeInstanceOf(MountayaConnectionError);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("still aborts on the caller's signal, with the caller's reason, and lets go of it after", async () => {
    await withoutSignalStatics(async () => {
      const controller = new AbortController();
      const reason = new Error("the reader left the page");
      const sent = unanswered();
      const transport = new MountayaTransport({ credential: publishableCredential, fetch: sent });

      const call = getActivities(transport, { signal: controller.signal });
      await vi.waitFor(() => {
        expect(sent).toHaveBeenCalledTimes(1);
      });
      controller.abort(reason);

      await expect(call).rejects.toBe(reason);

      // A call that answers leaves no listener behind on a signal that outlives it. One closure
      // per call on an application-long signal is a leak nothing else would report.
      const longLived = new AbortController();
      const answered = new MountayaTransport({
        credential: publishableCredential,
        fetch: answering(200),
      });
      await getActivities(answered, { signal: longLived.signal });

      expect(getEventListeners(longLived.signal, "abort")).toHaveLength(0);
    });
  });

  it("rejects a call aborted during a backoff with an AbortError where the signal carries no reason", async () => {
    // A signal polyfill may abort with no reason at all. The request and the body settle such a
    // call with the AbortError fetch rejects with there, and so does the wait between attempts.
    await withoutSignalStatics(async () => {
      const controller = new AbortController();
      Object.defineProperty(controller.signal, "reason", { value: undefined });
      const sent = answering(503);
      const transport = new MountayaTransport({
        credential: publishableCredential,
        fetch: sent,
        retry: { baseDelayMs: 10_000, maxDelayMs: 10_000, maxRetries: 1 },
      });
      // The whole ten seconds, so the retry cannot come before the abort.
      vi.spyOn(Math, "random").mockReturnValue(1);

      const call = getActivities(transport, { signal: controller.signal });
      await vi.waitFor(() => {
        expect(sent).toHaveBeenCalledTimes(1);
      });
      controller.abort();

      await expect(within(call, 1_000)).rejects.toMatchObject({ name: "AbortError" });
      expect(sent).toHaveBeenCalledTimes(1);
    });
  });
});

describe("MountayaTransport aborted while waiting for a response", () => {
  it.each(RUNTIMES)(
    "rejects with the caller's reason when fetch rejects the abort with an error of its own, %s AbortSignal.any",
    async (runtime) => {
      await onRuntime(runtime, async () => {
        // Passed on as fetch rejected it, the abort would reach the caller as the polyfill's
        // AbortError, and a caller telling their own reasons apart would lose theirs.
        const controller = new AbortController();
        const reason = new Error("the reader left the page");
        const sent = unansweredWithOwnAbort();
        const transport = new MountayaTransport({ credential: publishableCredential, fetch: sent });

        const call = getActivities(transport, { signal: controller.signal });
        await vi.waitFor(() => {
          expect(sent).toHaveBeenCalledTimes(1);
        });
        controller.abort(reason);

        await expect(within(call, 1_000)).rejects.toBe(reason);
        expect(sent).toHaveBeenCalledTimes(1);
      });
    },
  );
});

describe("MountayaTransport connection failures", () => {
  it("says a timed-out attempt timed out, naming the budget and the option that sets it", async () => {
    // A timeout that reads as a generic connection failure sends a reader to the network first,
    // when the budget may simply be too short for the call.
    vi.useFakeTimers();

    try {
      const transport = new MountayaTransport({
        credential: publishableCredential,
        fetch: unanswered(),
        retry: { maxRetries: 0 },
        timeoutMs: 20,
      });

      // A call whose operation states no budget of its own, so the client's is the attempt's.
      const settled = transport
        .request({
          idempotent: true,
          method: "GET",
          operationId: "getActivities",
          path: "/v1/activities",
          surface: "rest",
        })
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(20);
      const failure = await settled;

      expect(failure).toBeInstanceOf(MountayaConnectionError);
      expect((failure as Error).message).toMatch(/^getActivities: no response within 20 ms\./);
      expect((failure as Error).message).toContain("timeoutMs");
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the base URL option a failed connection was made through", async () => {
    const dropped = new TypeError("fetch failed");
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: async () => {
        throw dropped;
      },
      retry: { maxRetries: 0 },
    });

    const failure = await getActivities(transport).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConnectionError);
    expect((failure as MountayaConnectionError).cause).toBe(dropped);
    expect((failure as Error).message).toMatch(/^getActivities: /);
    expect((failure as Error).message).toContain("baseUrls.rest");
  });
});

describe("MountayaTransport response bodies", () => {
  it("lets a body slower than timeoutMs finish, since the timeout bounds the wait for headers", async () => {
    // A large export on a slow link arrives for longer than any sensible timeout. The timeout is
    // there to catch an API that never answers, and one whose body is still arriving has.
    vi.useFakeTimers();

    try {
      const transport = new MountayaTransport({
        credential: publishableCredential,
        fetch: slowBody({ data: ["it_1"] }, 80),
        retry: { maxRetries: 0 },
        timeoutMs: 20,
      });

      const call = getActivities(transport);

      // Past the budget and short of the body's second half: the call is neither cut off nor
      // answered yet.
      await vi.advanceTimersByTimeAsync(79);
      await expect(soFar(call)).resolves.toBe("pending");

      await vi.advanceTimersByTimeAsync(1);
      await expect(call).resolves.toEqual({ data: ["it_1"] });
    } finally {
      vi.useRealTimers();
    }
  });

  it("disarms the timeout once the headers are in, leaving no timer behind", async () => {
    // A timer left running past its response keeps a test runner, a serverless function or a
    // CLI waiting out the remainder of the budget for a request that is long over.
    vi.useFakeTimers();

    try {
      const transport = new MountayaTransport({
        credential: publishableCredential,
        fetch: answering(200),
      });

      await getActivities(transport);

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a JSON body that breaks off as a connection error naming the call", async () => {
    const dropped = new TypeError("terminated");
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: brokenBody(dropped),
      retry: { maxRetries: 0 },
    });

    const failure = await getActivities(transport).catch((error: unknown) => error);

    // Not the runtime's TypeError, which is outside the family a caller catches, and not a
    // parse of the prefix that did arrive.
    expect(failure).toBeInstanceOf(MountayaConnectionError);
    expect((failure as MountayaConnectionError).cause).toBe(dropped);
    expect((failure as Error).message).toMatch(/^getActivities: /);
  });

  it("reports a success whose body is not JSON as the base API error naming the call", async () => {
    // A captive portal, or a proxy in front of the API, answers 200 with a page of its own, and
    // the runtime's `SyntaxError` is outside the family a caller catches, so a query hook typed
    // for the family would receive a value it does not describe. An answer came, so it is an
    // error the API answered and never a connection failure: the base class, which no status of
    // the ladder names, carrying the status and the request id, with the parse failure as its
    // cause, and its message names the network path and the base URL to check.
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: async () =>
        new Response("<html><body>Sign in to the network</body></html>", {
          headers: {
            "content-type": "text/html",
            "x-request-id": "2c5ed6d8b8f7c706e9a0d5c5144ed90c",
          },
        }),
      retry: { maxRetries: 0 },
    });

    const failure = await getActivities(transport).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaApiError);
    expect(failure).not.toBeInstanceOf(MountayaConnectionError);
    expect((failure as MountayaApiError).name).toBe("MountayaApiError");
    expect((failure as MountayaApiError).status).toBe(200);
    expect((failure as MountayaApiError).errors).toEqual([]);
    expect((failure as MountayaApiError).requestId).toBe("2c5ed6d8b8f7c706e9a0d5c5144ed90c");
    expect((failure as MountayaApiError).cause).toBeInstanceOf(SyntaxError);
    expect((failure as Error).message).toMatch(/^getActivities: the 200 answer is not JSON/);
    expect((failure as Error).message).toContain("baseUrls.rest");
    expect((failure as Error).message).toMatch(/\(request 2c5ed6d8b8f7c706e9a0d5c5144ed90c\)$/);
  });

  it("reports a success holding a declared instant that names none as the base API error naming the field", async () => {
    // The contract declares an instant there, so the answer does not decode: kept as a string, the
    // value would reach the caller behind a type that says `Date`. The same error an answer that
    // is no JSON raises, carrying the status, the request id, the key the call sent and the
    // decoder's failure as its cause.
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: async () =>
        new Response(
          JSON.stringify({ data: { created_at: "2026-02-30T00:00:00Z", name: "Col" } }),
          { headers: { "x-request-id": "2c5ed6d8b8f7c706e9a0d5c5144ed90d" } },
        ),
      retry: { maxRetries: 0 },
    });

    const failure = await transport
      .request({
        dates: { data: { created_at: true } },
        idempotencyKey: "key-1",
        idempotent: true,
        method: "POST",
        operationId: "postItinerary",
        path: "/v1/itineraries",
        surface: "rest",
        takesIdempotencyKey: true,
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaApiError);
    expect((failure as MountayaApiError).name).toBe("MountayaApiError");
    expect((failure as MountayaApiError).status).toBe(200);
    expect((failure as MountayaApiError).errors).toEqual([]);
    expect((failure as MountayaApiError).requestId).toBe("2c5ed6d8b8f7c706e9a0d5c5144ed90d");
    expect((failure as MountayaApiError).idempotencyKey).toBe("key-1");
    expect((failure as MountayaApiError).cause).toBeInstanceOf(MountayaError);
    expect((failure as Error).message).toBe(
      "postItinerary: the 200 answer does not decode, since created_at, which the contract declares an instant, holds a string that names none: an instant is a full ISO 8601 timestamp carrying its zone. (request 2c5ed6d8b8f7c706e9a0d5c5144ed90d)",
    );
  });

  it("still reads an empty success as no body, which every delete answers with", async () => {
    // The control on the rule above: an empty body is an answer, not one that failed to parse.
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: async () => new Response("", { status: 200 }),
      retry: { maxRetries: 0 },
    });

    await expect(getActivities(transport)).resolves.toBeUndefined();
  });

  it("reports a binary body that breaks off as a connection error", async () => {
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: brokenBody(new TypeError("terminated")),
      retry: { maxRetries: 0 },
    });

    await expect(
      transport.requestBinary({
        accept: "application/gpx+xml",
        idempotent: true,
        method: "GET",
        operationId: "getItineraryExport",
        path: "/v1/itineraries/itin-1/export",
        surface: "rest",
      }),
    ).rejects.toBeInstanceOf(MountayaConnectionError);
  });

  describe("over a fetch that took the body of the response it hands back", () => {
    // What a `fetch` wrapped around the runtime's own leaves behind when it reads a response
    // without cloning it, to log it or to cache it: a body the runtime's reader finished, one a
    // reader of the wrapper's own finished and let go of, and one a reader is still held on.
    const taken: readonly (readonly [string, (response: Response) => Promise<void>])[] = [
      [
        "has read already",
        async (response) => {
          await response.text();
        },
      ],
      [
        "has read through a reader it let go of",
        async (response) => {
          const reader = response.body?.getReader();
          if (reader === undefined) {
            return;
          }

          while (!(await reader.read()).done) {
            // Read to its end, as a wrapper copying the body does.
          }

          reader.releaseLock();
        },
      ],
      [
        "holds a reader on",
        async (response) => {
          response.body?.getReader();
        },
      ],
    ];
    const answeringTaken = (
      status: number,
      take: (response: Response) => Promise<void>,
    ): MountayaTransport =>
      new MountayaTransport({
        credential: publishableCredential,
        fetch: async () => {
          const response = new Response(JSON.stringify({ data: ["it_1"] }), {
            headers: { "content-type": "application/json" },
            status,
          });
          await take(response);

          return response;
        },
        retry: { maxRetries: 0 },
      });
    const args = {
      idempotent: true,
      method: "GET",
      operationId: "getItineraryExport",
      path: "/v1/itineraries/itin-1/export",
      surface: "rest",
    } as const;

    it.each(
      taken.flatMap(([what, take]) => [
        [what, "request", take] as const,
        [what, "requestBinary", take] as const,
      ]),
    )(
      "reports a success whose body the fetch %s as a body that broke off, through %s",
      async (_what, method, take) => {
        // The answer cannot be read, so it is reported as the connection failure a body that
        // broke off is: never the runtime's own TypeError, which is outside the family a caller
        // catches, and never an empty body, which would be an answer the API did not give.
        const transport = answeringTaken(200, take);

        const failure = await (method === "request"
          ? transport.request(args)
          : transport.requestBinary(args)
        ).catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(MountayaConnectionError);
        expect((failure as Error).message).toMatch(
          /^getItineraryExport: the response arrived and its body broke off before it was complete\. Retry the call/,
        );
        expect((failure as MountayaConnectionError).cause).toBeInstanceOf(TypeError);
      },
    );

    it.each(
      taken.flatMap(([what, take]) => [
        [what, "request", take] as const,
        [what, "requestBinary", take] as const,
      ]),
    )(
      "classifies a refusal whose body the fetch %s by its status alone, through %s",
      async (_what, method, take) => {
        // A refusal's body only sharpens an error the status already classifies, so one that
        // cannot be read is tolerated like one that never arrived.
        const transport = answeringTaken(404, take);

        const failure = await (method === "request"
          ? transport.request(args)
          : transport.requestBinary(args)
        ).catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(MountayaNotFoundError);
        expect((failure as MountayaNotFoundError).errors).toEqual([]);
        expect((failure as Error).message).toBe("getItineraryExport: 404");
      },
    );

    it.each([200, 404])(
      "rejects with the caller's reason where the caller aborted before the read of a %i whose body is held",
      async (status) => {
        // The caller's abort is theirs whatever state the body is in.
        const controller = new AbortController();
        const reason = new Error("the reader left the page");
        const transport = answeringTaken(status, async (response) => {
          response.body?.getReader();
          controller.abort(reason);
        });

        await expect(transport.request({ ...args, signal: controller.signal })).rejects.toBe(
          reason,
        );
      },
    );
  });

  describe("over a fetch whose responses carry a body that is no web stream", () => {
    // What a `fetch` built on Node's own streams answers, as a proxy or an instrumentation layer
    // passes one as the `fetch` option: a response whose `body` is a Node `Readable`, which
    // hands out no reader, and whose `text`, `json` and `arrayBuffer` read the bytes themselves.
    const streamBodied = (status: number, payload: unknown): Response => {
      const text = JSON.stringify(payload);
      const bytes = new TextEncoder().encode(text);

      // A double of another library's response, which the compiler knows as no `Response`.
      return {
        arrayBuffer: async () => bytes.buffer,
        body: Readable.from([bytes]),
        bodyUsed: false,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => JSON.parse(text),
        ok: status >= 200 && status < 300,
        status,
        text: async () => text,
      } as unknown as Response;
    };
    const answeringStreamBodied = (status: number, payload: unknown): MountayaTransport =>
      new MountayaTransport({
        credential: publishableCredential,
        fetch: async () => streamBodied(status, payload),
        retry: { maxRetries: 0 },
      });
    const args = {
      idempotent: true,
      method: "GET",
      operationId: "getItineraryExport",
      path: "/v1/itineraries/itin-1/export",
      surface: "rest",
    } as const;

    it("reads a success through the response's own text, through request", async () => {
      const transport = answeringStreamBodied(200, { data: ["it_1"] });

      await expect(transport.request(args)).resolves.toEqual({ data: ["it_1"] });
    });

    it("reads a success through the response's own arrayBuffer, through requestBinary", async () => {
      const transport = answeringStreamBodied(200, { data: ["it_1"] });

      const { bytes } = await transport.requestBinary(args);

      expect(new TextDecoder().decode(bytes)).toBe('{"data":["it_1"]}');
    });

    it("reads a refusal's envelope, so its entries and its code reach the error", async () => {
      // Read by its status alone, a refusal loses the code that picks its class and its message.
      const transport = answeringStreamBodied(404, {
        errors: [{ extensions: { code: "NOT_FOUND" }, message: "no such thing" }],
      });

      const failure = await transport.request(args).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(MountayaNotFoundError);
      expect((failure as MountayaNotFoundError).errors).toEqual([
        { extensions: { code: "NOT_FOUND" }, message: "no such thing" },
      ]);
      expect((failure as MountayaNotFoundError).code).toBe("NOT_FOUND");
    });

    it("retries a response it does not read, and answers with the next one", async () => {
      // The body of a retried response is cancelled to release its connection, and a Node
      // `Readable` has no `cancel` to call: reached for, it throws a TypeError out of the retry
      // loop, outside the family, on a call the next attempt answers.
      let calls = 0;
      const sent = vi.fn<typeof fetch>(async () => {
        calls += 1;

        return streamBodied(calls === 1 ? 503 : 200, { data: ["it_1"] });
      });
      const transport = new MountayaTransport({
        credential: publishableCredential,
        fetch: sent,
        retry: { baseDelayMs: 0, maxRetries: 1 },
      });

      await expect(transport.request(args)).resolves.toEqual({ data: ["it_1"] });
      expect(sent).toHaveBeenCalledTimes(2);
    });

    it("retries a response whose body's cancel answers no promise", async () => {
      // Another stream family's `cancel` may answer nothing, so nothing is chained on it.
      const cancelled = vi.fn();
      let calls = 0;
      const sent = vi.fn<typeof fetch>(async () => {
        calls += 1;
        if (calls > 1) {
          return streamBodied(200, { data: ["it_1"] });
        }

        // A double of another library's response, which the compiler knows as no `Response`.
        return {
          ...streamBodied(503, {}),
          body: { cancel: cancelled, getReader: () => undefined },
        } as unknown as Response;
      });
      const transport = new MountayaTransport({
        credential: publishableCredential,
        fetch: sent,
        retry: { baseDelayMs: 0, maxRetries: 1 },
      });

      await expect(transport.request(args)).resolves.toEqual({ data: ["it_1"] });
      expect(cancelled).toHaveBeenCalledTimes(1);
    });

    it.each<[string, () => unknown]>([
      [
        "throws",
        () => {
          throw new Error("no");
        },
      ],
      ["rejects", () => Promise.reject(new Error("no"))],
    ])(
      "retries a response whose body's cancel %s, with no rejection left unhandled",
      async (_what, cancel) => {
        // A cancel that fails releases nothing and fails nothing: the next attempt answers.
        let calls = 0;
        const sent = vi.fn<typeof fetch>(async () => {
          calls += 1;
          if (calls > 1) {
            return streamBodied(200, { data: ["it_1"] });
          }

          // A double of another library's response, which the compiler knows as no `Response`.
          return {
            ...streamBodied(503, {}),
            body: { cancel, getReader: () => undefined },
          } as unknown as Response;
        });
        const transport = new MountayaTransport({
          credential: publishableCredential,
          fetch: sent,
          retry: { baseDelayMs: 0, maxRetries: 1 },
        });
        const unhandled = vi.fn();
        process.on("unhandledRejection", unhandled);

        try {
          await expect(transport.request(args)).resolves.toEqual({ data: ["it_1"] });
          // One turn of the event loop, which is when Node reports a rejection nobody handled.
          await new Promise((resolve) => setImmediate(resolve));
          expect(unhandled).not.toHaveBeenCalled();
        } finally {
          process.off("unhandledRejection", unhandled);
        }
      },
    );
  });

  it("rethrows a caller's abort during the body read untouched", async () => {
    // The caller's abort is theirs, on the body as on the request: rewrapped, it would tell an
    // application the network broke on the one occasion it knows it did not.
    const controller = new AbortController();
    const reason = new Error("the reader left the page");
    const sent = slowBody({ data: [] }, 1_000);
    const transport = new MountayaTransport({ credential: publishableCredential, fetch: sent });

    const call = getActivities(transport, { signal: controller.signal });
    await vi.waitFor(() => {
      expect(sent).toHaveBeenCalledTimes(1);
    });
    controller.abort(reason);

    await expect(call).rejects.toBe(reason);
  });

  it.each(RUNTIMES)(
    "rejects with the caller's reason when it aborts once the body is being read, %s AbortSignal.any",
    async (runtime) => {
      await onRuntime(runtime, async () => {
        // Aborted after the first chunk, so the read is under way: read as a body that broke off,
        // the abort would reach the caller as a connection failure they did not have.
        const controller = new AbortController();
        const reason = new Error("the reader left the page");
        const { reading, sent } = stallingBody(200);
        const transport = new MountayaTransport({ credential: publishableCredential, fetch: sent });

        const call = getActivities(transport, { signal: controller.signal });
        await reading;
        controller.abort(reason);

        await expect(within(call, 1_000)).rejects.toBe(reason);
      });
    },
  );

  it.each(
    RUNTIMES.flatMap((runtime) => [
      [runtime, "request"] as const,
      [runtime, "requestBinary"] as const,
    ]),
  )(
    "rejects with the caller's reason when it aborts while an error's body is being read, %s AbortSignal.any, through %s",
    async (runtime, method) => {
      await onRuntime(runtime, async () => {
        // A failure's body is read for a better message, and the caller's abort ends that read as
        // it ends a success's. Read without the signal, the call would wait for the body to end on
        // a runtime without AbortSignal.any, and settle as the server's error on one with it.
        const controller = new AbortController();
        const reason = new Error("the reader left the page");
        const { reading, sent } = stallingBody(500);
        const transport = new MountayaTransport({ credential: publishableCredential, fetch: sent });
        const args = {
          idempotent: true,
          method: "GET",
          operationId: "getItineraryExport",
          path: "/v1/itineraries/itin-1/export",
          signal: controller.signal,
          surface: "rest",
        } as const;

        const call: Promise<unknown> =
          method === "request" ? transport.request(args) : transport.requestBinary(args);
        await reading;
        controller.abort(reason);

        await expect(within(call, 1_000)).rejects.toBe(reason);
      });
    },
  );

  it.each(RUNTIMES)(
    "cancels the body and lets go of its lock when the caller aborts mid-read, %s AbortSignal.any",
    async (runtime) => {
      await onRuntime(runtime, async () => {
        // A body the runtime's own `text()` reads stays locked, and its connection held, until
        // the body ends: on a runtime without AbortSignal.any nothing else reaches it. Read
        // through a reader of the transport's own, the abort cancels it.
        const controller = new AbortController();
        const reason = new Error("the reader left the page");
        const cancelled = vi.fn();
        let started: () => void = () => {};
        const reading = new Promise<void>((resolve) => {
          started = resolve;
        });
        // A body that hears of no signal, as one is on a runtime where the request let go of
        // the caller's signal once the headers were in.
        const body = new ReadableStream<Uint8Array>(
          {
            cancel: cancelled,
            pull(streamController) {
              streamController.enqueue(new TextEncoder().encode('{"data":'));
              started();

              return new Promise<void>(() => {});
            },
          },
          { highWaterMark: 0 },
        );
        const response = new Response(body, { headers: { "content-type": "application/json" } });
        const transport = new MountayaTransport({
          credential: publishableCredential,
          fetch: async () => response,
        });

        const call = getActivities(transport, { signal: controller.signal });
        await reading;
        controller.abort(reason);

        await expect(within(call, 1_000)).rejects.toBe(reason);
        expect(cancelled).toHaveBeenCalledTimes(1);
        expect(cancelled).toHaveBeenCalledWith(reason);
        expect(response.body?.locked).toBe(false);
      });
    },
  );

  it.each(RUNTIMES.flatMap((runtime) => [[runtime, 200] as const, [runtime, 500] as const]))(
    "cancels a body the caller aborted before its read began, %s AbortSignal.any, on a %i",
    async (runtime, status) => {
      await onRuntime(runtime, async () => {
        // Left unread, the body holds its connection until the runtime collects it.
        const controller = new AbortController();
        const reason = new Error("the reader left the page");
        const cancelled = vi.fn();
        const transport = new MountayaTransport({
          credential: publishableCredential,
          // The abort lands as the headers do, between the answer and the read of its body.
          fetch: async () => {
            controller.abort(reason);

            return new Response(new ReadableStream<Uint8Array>({ cancel: cancelled }), { status });
          },
          retry: { maxRetries: 0 },
        });

        await expect(getActivities(transport, { signal: controller.signal })).rejects.toBe(reason);
        expect(cancelled).toHaveBeenCalledTimes(1);
      });
    },
  );

  it.each(["request", "requestBinary"] as const)(
    "settles %s on a refusal whose body never ends, from the status alone, once the wait for it is over",
    async (method) => {
      // A refusal's body only sharpens an error the status already classifies. Read with no
      // bound, a body that stalls holds the call for as long as the connection stays open.
      vi.useFakeTimers();

      try {
        const cancelled = vi.fn();
        const transport = new MountayaTransport({
          credential: publishableCredential,
          fetch: async () =>
            new Response(
              new ReadableStream<Uint8Array>({
                cancel: cancelled,
                start(streamController) {
                  streamController.enqueue(new TextEncoder().encode('{"errors":[{"message":"half'));
                },
              }),
              { status: 503 },
            ),
          retry: { maxRetries: 0 },
        });
        const args = {
          idempotent: true,
          method: "GET",
          operationId: "getItineraryExport",
          path: "/v1/itineraries/itin-1/export",
          surface: "rest",
        } as const;

        let outcome: unknown = "pending";
        const call: Promise<unknown> =
          method === "request" ? transport.request(args) : transport.requestBinary(args);
        call.catch((error: unknown) => {
          outcome = error;
        });

        await vi.advanceTimersByTimeAsync(4_999);
        expect(outcome).toBe("pending");

        await vi.advanceTimersByTimeAsync(1);
        expect(outcome).toBeInstanceOf(MountayaServerError);
        expect((outcome as MountayaServerError).status).toBe(503);
        expect((outcome as MountayaServerError).errors).toEqual([]);
        expect((outcome as Error).message).toBe("getItineraryExport: 503");
        expect(cancelled).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("stops reading a refusal's body past the size an error envelope has, and classifies by the status", async () => {
    const cancelled = vi.fn();
    const chunk = new Uint8Array(16 * 1024).fill(0x20);
    let pulls = 0;
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: async () =>
        new Response(
          new ReadableStream<Uint8Array>(
            {
              cancel: cancelled,
              pull(streamController) {
                pulls += 1;
                streamController.enqueue(chunk);
              },
            },
            { highWaterMark: 0 },
          ),
          { status: 502 },
        ),
      retry: { maxRetries: 0 },
    });

    const failure = await within(
      getActivities(transport).catch((error: unknown) => error),
      1_000,
    );

    expect(failure).toBeInstanceOf(MountayaServerError);
    expect((failure as Error).message).toBe("getActivities: 502");
    expect(cancelled).toHaveBeenCalledTimes(1);
    // 64 KiB of it at most, and the chunk that crossed the bound.
    expect(pulls).toBeLessThanOrEqual(6);
  });

  it("reads a refusal's envelope when it arrives in pieces within the bounds", async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({
        errors: [{ extensions: { code: "FORBIDDEN" }, message: "Accès refusé à l'itinéraire." }],
      }),
    );
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(streamController) {
              // Split inside a multi-byte character, which a decode per chunk would mangle.
              const cut = bytes.indexOf(0xc3) + 1;
              streamController.enqueue(bytes.slice(0, cut));
              streamController.enqueue(bytes.slice(cut));
              streamController.close();
            },
          }),
          { status: 403 },
        ),
    });

    const failure = await getActivities(transport).catch((error: unknown) => error);

    expect((failure as MountayaServerError).errors).toEqual([
      { extensions: { code: "FORBIDDEN" }, message: "Accès refusé à l'itinéraire." },
    ]);
  });

  it("names repeating the call as the next step when a read's body breaks off", async () => {
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: brokenBody(new TypeError("terminated")),
      retry: { maxRetries: 0 },
    });

    const failure = await getActivities(transport).catch((error: unknown) => error);

    expect((failure as Error).message).toContain("Retry the call");
  });

  it("names checking the write's effect as the next step when a write's body breaks off", async () => {
    // The response arrived, so the write it answers was carried out. Repeating it on the
    // strength of the message would carry it out twice.
    const transport = new MountayaTransport({
      credential: { cookie: true },
      fetch: brokenBody(new TypeError("terminated")),
      retry: { maxRetries: 0 },
    });

    const failure = await transport
      .request({
        body: { name: "Traversée" },
        idempotent: false,
        method: "POST",
        operationId: "postItinerary",
        path: "/v1/itineraries",
        surface: "rest",
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaConnectionError);
    expect((failure as Error).message).toMatch(/^postItinerary: /);
    expect((failure as Error).message).toContain(
      "check whether it took effect before repeating it",
    );
    expect((failure as Error).message).not.toContain("Retry the call");
  });

  it("cancels the body of a response it retries rather than leaving it to buffer", async () => {
    // A retried 503 is never read, and an unread body holds its connection until the runtime
    // collects it: under a burst of retries, that is the connection pool.
    const cancelled = vi.fn();
    let calls = 0;
    const sent = vi.fn<typeof fetch>(async () => {
      calls += 1;

      return calls === 1
        ? new Response(new ReadableStream({ cancel: cancelled }), { status: 503 })
        : new Response(JSON.stringify({ data: [] }), {
            headers: { "content-type": "application/json" },
          });
    });
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: sent,
      retry: { baseDelayMs: 0, maxRetries: 1 },
    });

    await getActivities(transport);

    expect(sent).toHaveBeenCalledTimes(2);
    expect(cancelled).toHaveBeenCalledTimes(1);
  });
});

describe("filenameFromContentDisposition", () => {
  it("drops the language tag an extended value may carry", () => {
    // The tag is the middle part of the value. Left in, a French export would download as
    // "UTF-8'fr'Traversée.gpx".
    expect(
      filenameFromContentDisposition("attachment; filename*=UTF-8'fr'Travers%C3%A9e.gpx"),
    ).toBe("Traversée.gpx");
    expect(
      filenameFromContentDisposition("attachment; filename*=utf-8'en-GB'Travers%C3%A9e.gpx"),
    ).toBe("Traversée.gpx");
  });

  it("decodes an ISO-8859-1 value byte by byte, where a UTF-8 decoder would throw", () => {
    expect(
      filenameFromContentDisposition("attachment; filename*=ISO-8859-1''Travers%E9e.gpx"),
    ).toBe("Traversée.gpx");
  });

  it("falls back to the plain filename when the extended value cannot be decoded", () => {
    // Thrown, a malformed name would fail the whole export after its bytes arrived. The plain
    // name beside it is the one a sender writes for exactly this reader.
    expect(
      filenameFromContentDisposition(
        "attachment; filename=\"plain.gpx\"; filename*=UTF-8''100%.gpx",
      ),
    ).toBe("plain.gpx");
    expect(
      filenameFromContentDisposition(
        "attachment; filename=\"plain.gpx\"; filename*=KOI8-R''%F4.gpx",
      ),
    ).toBe("plain.gpx");
    expect(filenameFromContentDisposition("attachment; filename*=UTF-8''%E9t%E9.gpx")).toBe(
      undefined,
    );
  });

  it("reads a quoted plain filename with its escapes, and an unquoted one whole", () => {
    expect(filenameFromContentDisposition('attachment; filename="say \\"hi\\".gpx"')).toBe(
      'say "hi".gpx',
    );
    expect(filenameFromContentDisposition("attachment; filename=route.geojson")).toBe(
      "route.geojson",
    );
  });

  test.prop([fc.string({ minLength: 1, unit: "grapheme" }), fc.constantFrom("", "en", "fr-CA")])(
    "reads back any name its UTF-8 extended form spells, whatever the language tag",
    (name, language) => {
      expect(
        filenameFromContentDisposition(
          `attachment; filename*=UTF-8'${language}'${encodeURIComponent(name)}`,
        ),
      ).toBe(name);
    },
  );

  test.prop([fc.string({ unit: "binary" })])("answers any header without throwing", (header) => {
    const filename = filenameFromContentDisposition(header);

    expect(filename === undefined || typeof filename === "string").toBe(true);
  });
});

describe("MountayaTransport Retry-After", () => {
  /** A fetch answering 429 with the given `Retry-After`, once and then with success. */
  const limitedFor = (retryAfter: string) => {
    let calls = 0;

    return vi.fn<typeof fetch>(async () => {
      calls += 1;

      return calls === 1
        ? new Response(
            JSON.stringify({
              errors: [{ extensions: { code: "TOO_MANY_REQUESTS" }, message: "slow down" }],
            }),
            { headers: { "retry-after": retryAfter }, status: 429 },
          )
        : new Response(JSON.stringify({ data: [] }), {
            headers: { "content-type": "application/json" },
          });
    });
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stops retrying at once when the header asks for more than the call's budget, carrying the wait", async () => {
    // An hour-long park is a call that looks hung. The caller gets the 429 now, with the wait
    // the response named on it, and schedules its own retry from it.
    vi.useFakeTimers();
    const sent = limitedFor("3600");
    const transport = new MountayaTransport({ credential: publishableCredential, fetch: sent });
    let outcome: unknown;

    void getActivities(transport).then(
      () => {
        outcome = "resolved";
      },
      (error: unknown) => {
        outcome = error;
      },
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(outcome).toBeInstanceOf(MountayaRateLimitError);
    expect((outcome as MountayaRateLimitError).retryAfter).toBe(3_600);
    expect(sent).toHaveBeenCalledTimes(1);
    // And nothing is left waiting to try again.
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never repeats a 429 coded LIMIT_REACHED, a ceiling, and raises it with its figures and no wait", async () => {
    // A ceiling names no wait and no wait lifts it, so neither an idempotent read nor a keyed
    // write sends it again, however many attempts the policy allows.
    const ceiling = { allowed: 3, limit: "personal-itineraries", used: 3 };
    const refused = () =>
      vi.fn<typeof fetch>(
        async () =>
          new Response(
            JSON.stringify({
              errors: [{ extensions: { code: "LIMIT_REACHED" }, message: "Personal space full." }],
              extensions: { metadata: ceiling },
            }),
            { headers: { "content-type": "application/json" }, status: 429 },
          ),
      );
    const overRead = refused();
    const overWrite = refused();
    const policy = { baseDelayMs: 0, maxRetries: 2 };
    const read = new MountayaTransport({
      credential: publishableCredential,
      fetch: overRead,
      retry: policy,
    });
    const write = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { cookie: true },
      fetch: overWrite,
      retry: policy,
    });

    const readError = await getActivities(read).catch((error: unknown) => error);
    const writeError = await write
      .request({
        body: { name: "Tour" },
        idempotent: false,
        method: "POST",
        operationId: "postItinerary",
        path: "/v1/itineraries",
        surface: "rest",
        takesIdempotencyKey: true,
      })
      .catch((error: unknown) => error);

    expect(overRead).toHaveBeenCalledTimes(1);
    expect(overWrite).toHaveBeenCalledTimes(1);
    for (const error of [readError, writeError]) {
      expect(error).toBeInstanceOf(MountayaRateLimitError);
      expect((error as MountayaRateLimitError).code).toBe("LIMIT_REACHED");
      expect((error as MountayaRateLimitError).metadata).toEqual(ceiling);
      expect((error as MountayaRateLimitError).retryAfter).toBeUndefined();
    }
  });

  it("still repeats a 429 not coded LIMIT_REACHED, reading its entry without spending its body", async () => {
    // The code is read to tell a ceiling from a limit; the error the last attempt raises still
    // carries the envelope it was answered with.
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            errors: [{ extensions: { code: "TOO_MANY_REQUESTS" }, message: "slow down" }],
          }),
          { headers: { "content-type": "application/json" }, status: 429 },
        ),
    );
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: sent,
      retry: { baseDelayMs: 0, maxRetries: 2 },
    });

    const error = await getActivities(transport).catch((caught: unknown) => caught);

    expect(sent).toHaveBeenCalledTimes(3);
    expect(error).toBeInstanceOf(MountayaRateLimitError);
    expect((error as MountayaRateLimitError).code).toBe("TOO_MANY_REQUESTS");
    expect((error as MountayaRateLimitError).message).toMatch(/slow down/);
  });

  it("stops at once on a 503 whose header asks for more than 60 seconds, as the error its status maps to", async () => {
    // The bound is the same whatever the status: a proxy's two-minute maintenance window is not
    // waited out any more than a quota's hour is. A 503 maps to MountayaServerError, which
    // carries no wait, so the value goes no further than the loop that refused it.
    vi.useFakeTimers();
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ errors: [] }), {
          headers: { "retry-after": "120" },
          status: 503,
        }),
    );
    const transport = new MountayaTransport({ credential: publishableCredential, fetch: sent });
    let outcome: unknown;

    void getActivities(transport).then(
      () => {
        outcome = "resolved";
      },
      (error: unknown) => {
        outcome = error;
      },
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(outcome).toBeInstanceOf(MountayaServerError);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits out a header of exactly 60 seconds where the jitter adds nothing, and then retries", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const sent = limitedFor("60");
    const transport = new MountayaTransport({ credential: publishableCredential, fetch: sent });

    const call = getActivities(transport);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(sent).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await expect(call).resolves.toEqual({ data: [] });
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("adds up to a second to the wait a header names, and hands back one the budget cannot hold", async () => {
    // The clients one second refused do not all come back in the same millisecond; and a wait
    // that the jitter carries past the call's budget is not taken.
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const waited = limitedFor("10");
    const call = getActivities(
      new MountayaTransport({ credential: publishableCredential, fetch: waited }),
    );
    await vi.advanceTimersByTimeAsync(10_499);
    expect(waited).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(call).resolves.toEqual({ data: [] });

    const refused = limitedFor("60");
    const failure = await getActivities(
      new MountayaTransport({ credential: publishableCredential, fetch: refused }),
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(MountayaRateLimitError);
    expect(failure).toHaveProperty("retryAfter", 60);
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("waits longer where the call's budget allows it", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const sent = limitedFor("120");
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: sent,
      retry: { maxWaitMs: 300_000 },
    });

    const call = getActivities(transport);
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(call).resolves.toEqual({ data: [] });
    expect(sent).toHaveBeenCalledTimes(2);
  });

  it("ignores a header that is neither whole seconds nor a date, keeping the schedule", async () => {
    // `Number` reads "-5" as a wait of zero: a retry sent at once into the same limit.
    vi.useFakeTimers();
    const sent = limitedFor("-5");
    const transport = new MountayaTransport({
      credential: publishableCredential,
      fetch: sent,
      retry: { baseDelayMs: 1_000, maxDelayMs: 1_000 },
    });
    vi.spyOn(Math, "random").mockReturnValue(1);

    const call = getActivities(transport);
    await vi.advanceTimersByTimeAsync(999);
    expect(sent).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await expect(call).resolves.toEqual({ data: [] });
  });

  it("waits out the seconds a refused share token is told on the Tile API, then asks again", async () => {
    // A share token the Tile API has not resolved moments earlier, from an address that has
    // presented too many unknown ones within the minute, is refused with the seconds left in that
    // minute: a wait inside the bound, so the client sits it out rather than handing it back.
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const sent = limitedFor("37");
    const transport = new MountayaTransport({ credential: { shareToken: "share_1" }, fetch: sent });

    const call = getItinerarySpecification(transport, { itinerary_id: "itinerary-1" });
    await vi.advanceTimersByTimeAsync(36_999);
    expect(sent).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await expect(call).resolves.toEqual({ data: [] });
    expect(sent).toHaveBeenCalledTimes(2);
    expect(new Headers(sent.mock.calls[1]?.[1]?.headers).get("X-Share-Token")).toBe("share_1");
  });

  it("hands a share token's wait to the caller once the retries are spent", async () => {
    vi.useFakeTimers();
    const sent = limitedFor("37");
    const transport = new MountayaTransport({
      credential: { shareToken: "share_1" },
      fetch: sent,
      retry: { maxRetries: 0 },
    });

    const error = await getItinerarySpecification(transport, { itinerary_id: "itinerary-1" }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(MountayaRateLimitError);
    expect(error).toHaveProperty("retryAfter", 37);
    expect(error).toHaveProperty(
      "message",
      expect.stringMatching(/Wait 37 seconds before calling again\.$/),
    );
  });
});

describe("MountayaTransport.reachesSessionOperations", () => {
  it.each<[string, Credential, boolean]>([
    ["a publishable key given no session token", { publishableKey: "pk_1" }, false],
    [
      "a publishable key whose session token is written as undefined",
      { publishableKey: "pk_1", sessionToken: undefined },
      false,
    ],
    ["a publishable key given a token", { publishableKey: "pk_1", sessionToken: "sess_1" }, true],
    [
      "a publishable key given a function that answers none yet",
      { publishableKey: "pk_1", sessionToken: () => undefined },
      true,
    ],
    [
      "a publishable key given a source that holds none and has none on its way",
      {
        publishableKey: "pk_1",
        sessionToken: {
          getSnapshot: () => ({
            error: new Error("mint failed"),
            isLoading: false,
            token: undefined,
          }),
          subscribe: () => () => undefined,
        },
      },
      true,
    ],
    ["a share token", { shareToken: "share_1" }, false],
    ["a share token beside a key", { publishableKey: "pk_1", shareToken: "share_1" }, false],
    ["a secret key", { secretKey: "sk_1" }, false],
    ["the browser's own session", { cookie: true }, true],
  ])("answers for %s", (_what, credential, reaches) => {
    expect(new MountayaTransport({ credential }).reachesSessionOperations).toBe(reaches);
  });

  it("reads the credential's shape and never calls the function that holds the token", () => {
    // A function is asked at each request, and asking it here would mint or throw on a question
    // about configuration.
    const sessionToken = vi.fn(() => undefined);

    expect(
      new MountayaTransport({ credential: { publishableKey: "pk_1", sessionToken } })
        .reachesSessionOperations,
    ).toBe(true);
    expect(sessionToken).not.toHaveBeenCalled();
  });
});

describe("MountayaTransport refusals named for what the operation declares", () => {
  /** A fetch answering `status` with one entry coded `code`, once. */
  const refusing = (status: number, code: string) =>
    vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ errors: [{ extensions: { code }, message: "refused" }] }), {
          headers: { "content-type": "application/json" },
          status,
        }),
    );
  const member = { publishableKey: "pk_1", sessionToken: "sess_1" } as const;
  const memberId = "7a4e1c98-3b52-4f60-9d81-c05e2f7a83b1";

  it("tells a member's 401 that the token must name the member, on a call that acts as one", async () => {
    // An `studio-embedded` call under a token minted without user_id is answered as a token the
    // API does not know, so the step names the mint that fixes it.
    const transport = new MountayaTransport({
      credential: member,
      fetch: refusing(401, "UNAUTHORIZED"),
    });

    const error = await patchItinerary(transport, {
      body: { name: "Tour" },
      itinerary_id: "itinerary-1",
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MountayaAuthenticationError);
    expect(error).toHaveProperty(
      "message",
      expect.stringMatching(
        /^patchItinerary: 401 UNAUTHORIZED refused\. Check the credential .* This call acts as the user its session token was minted for, so mint the token with postSession's user_id set to that user\.$/,
      ),
    );
  });

  it("tells a member's 403 that the user the token names must hold the role", async () => {
    const transport = new MountayaTransport({
      credential: member,
      fetch: refusing(403, "FORBIDDEN"),
    });

    const error = await patchItinerary(transport, {
      body: { name: "Tour" },
      itinerary_id: "itinerary-1",
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MountayaForbiddenError);
    expect(error).toHaveProperty(
      "message",
      expect.stringMatching(
        /acts as the user its session token names \(postSession's user_id\), who must be a member of the key's organization holding the role the call asks/,
      ),
    );
  });

  it.each([401, 403])(
    "names no member's step for a %i on a call that acts as nobody",
    async (status) => {
      // A read under the key acts as nobody, so a step about the token's user would send its
      // reader looking for a mint the call never needed.
      const transport = new MountayaTransport({
        credential: member,
        fetch: refusing(status, status === 401 ? "UNAUTHORIZED" : "FORBIDDEN"),
      });

      const error = await getItinerary(transport, { itinerary_id: "itinerary-1" }).catch(
        (e: unknown) => e,
      );

      expect(error).toHaveProperty("status", status);
      expect(error).toHaveProperty("message", expect.not.stringMatching(/X-User-Id|user_id/));
    },
  );

  it.each<[number, string, RegExp]>([
    [401, "UNAUTHORIZED", /Check the secret key this client sends/],
    [
      403,
      "FORBIDDEN",
      /user_id names a member of that organization or a user holding an invitation to it\.$/,
    ],
    [
      429,
      "TOO_MANY_REQUESTS",
      /per user_id it refuses, so check the publishable key and the user_id/,
    ],
  ])("names postSession's own step for a %i", async (status, code, step) => {
    const transport = new MountayaTransport({
      credential: { secretKey: "sk_1" },
      fetch: refusing(status, code),
      retry: { maxRetries: 0 },
    });

    const error = await postSession(transport, {
      body: { publishable_key: "pk_1", user_id: memberId },
    }).catch((e: unknown) => e);

    expect(error).toHaveProperty("status", status);
    expect(error).toHaveProperty("message", expect.stringMatching(step));
  });
});

describe("MountayaTransport minting a session for a user", () => {
  it("sends the user_id a session is minted for, beside the publishable key it names", async () => {
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({ data: { expires_at: "2026-10-22T10:05:00Z", token: "sess_member" } }),
          { headers: { "content-type": "application/json" }, status: 201 },
        ),
    );
    const transport = new MountayaTransport({ credential: { secretKey: "sk_1" }, fetch: sent });

    const { data } = await postSession(transport, {
      body: { publishable_key: "pk_1", user_id: "7a4e1c98-3b52-4f60-9d81-c05e2f7a83b1" },
    });

    expect(data.token).toBe("sess_member");
    expect(JSON.parse(String(sent.mock.calls[0]?.[1]?.body))).toEqual({
      publishable_key: "pk_1",
      user_id: "7a4e1c98-3b52-4f60-9d81-c05e2f7a83b1",
    });
  });

  it("repeats a mint refused for its rate on the schedule, though a mint is not idempotent", async () => {
    // A 429 says the API did nothing, so even a write is sent again: a user_id the API keeps
    // refusing is held to a limit of its own, and the client backs off from it as from any other.
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({
            errors: [{ extensions: { code: "TOO_MANY_REQUESTS" }, message: "slow" }],
          }),
          { headers: { "content-type": "application/json" }, status: 429 },
        ),
    );
    const transport = new MountayaTransport({
      credential: { secretKey: "sk_1" },
      fetch: sent,
      retry: { baseDelayMs: 0, maxRetries: 2 },
    });

    await expect(
      postSession(transport, {
        body: { publishable_key: "pk_1", user_id: "7a4e1c98-3b52-4f60-9d81-c05e2f7a83b1" },
      }),
    ).rejects.toBeInstanceOf(MountayaRateLimitError);
    expect(sent).toHaveBeenCalledTimes(3);
  });
});

describe("MountayaTransport per-call retry", () => {
  it("lets one call send fewer attempts than its client would", async () => {
    // The client repeats a 503 on an idempotent read; this call asked it not to.
    const sent = answering(503);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: sent,
      retry: { baseDelayMs: 0, maxRetries: 2 },
    });

    await expect(getActivities(transport, { retry: { maxRetries: 0 } })).rejects.toBeInstanceOf(
      MountayaServerError,
    );
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("lets one call repeat where its client would not, keeping the client's delays", async () => {
    const sent = answering(503);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: sent,
      retry: { baseDelayMs: 0, maxRetries: 0 },
    });

    await expect(getActivities(transport, { retry: { maxRetries: 2 } })).rejects.toBeInstanceOf(
      MountayaServerError,
    );
    expect(sent).toHaveBeenCalledTimes(3);
  });

  it("reads a member written as undefined as the client's own", async () => {
    // A spread would copy the `undefined` over the client's value, and a `maxRetries` of
    // undefined compares false against every attempt: a 503 repeated without end.
    const sent = answering(503);
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: sent,
      retry: { baseDelayMs: 0, maxRetries: 1 },
    });

    await expect(
      getActivities(transport, { retry: { maxRetries: undefined } }),
    ).rejects.toBeInstanceOf(MountayaServerError);
    expect(sent).toHaveBeenCalledTimes(2);
  });
});

describe("MountayaTransport and the event-stream operations", () => {
  /** A fetch answering a `text/event-stream` body that never closes, as a live feed's does. */
  const liveFeed = () =>
    vi.fn<typeof fetch>(
      async () =>
        new Response(new ReadableStream<Uint8Array>(), {
          headers: { "content-type": "text/event-stream" },
        }),
    );

  it.each([
    ["getAgentRunEvents", "createAgentTransport"],
    ["getItineraryEvents", "createCollabTransport"],
    ["getOrganizationEvents", "createCollabTransport"],
    ["getZoneEvents", "createCollabTransport"],
  ] as const)("refuses %s before the first attempt, naming %s", async (operationId, opener) => {
    // A feed has no end, so reading its body to the end never settles and buffers every
    // heartbeat for as long as the page is open.
    const sent = liveFeed();
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: sent,
    });

    const call = transport.requestBinary({
      accept: "text/event-stream",
      idempotent: true,
      method: "GET",
      operationId,
      path: "/v1/stream",
      surface: "rest",
    });

    const outcome = await within(
      call.then(
        () => "resolved" as const,
        (error: unknown) => error,
      ),
      100,
    );
    expect(outcome).toBeInstanceOf(MountayaConfigurationError);
    expect(String(outcome)).toContain(operationId);
    expect(String(outcome)).toContain(opener);
    expect(String(outcome)).toContain("@mountaya/client/events");
    expect(sent).not.toHaveBeenCalled();
  });

  it("refuses a stream through the bound method a client publishes", async () => {
    const sent = liveFeed();
    const client = new Mountaya({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_1" },
      fetch: sent,
    });

    await expect(
      client.studio.collab.getItineraryEvents({ itinerary_id: "itn_1" }),
    ).rejects.toThrow(/createCollabTransport/);
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("MountayaTransport per-call timeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("bounds one call's wait for a response by its own timeoutMs", async () => {
    // One client serves a search box, which wants a few seconds, and a matrix call that may need
    // more than the default: each states its own bound rather than needing a second client.
    vi.useFakeTimers();
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: publishableCredential,
      fetch: unanswered(),
      retry: { maxRetries: 0 },
      timeoutMs: 30_000,
    });

    const call = transport
      .request({
        idempotent: true,
        method: "GET",
        operationId: "getActivities",
        path: "/v1/activities",
        surface: "rest",
        timeoutMs: 10,
      })
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(10);

    const error = await call;
    expect(error).toBeInstanceOf(MountayaConnectionError);
    expect(String(error)).toContain("getActivities: no response within 10 ms");
  });

  it("bounds a Data API call by the timeoutMs of its options", async () => {
    const transport = new Mountaya({
      baseUrls: { data: "https://data.test" },
      credential: { publishableKey: "pk_1", sessionToken: "sess_1" },
      fetch: unanswered(),
      retry: { maxRetries: 0 },
    });

    await expect(transport.data.geocode({ query: "Chamonix" }, { timeoutMs: 5 })).rejects.toThrow(
      /no response within 5 ms/,
    );
  });

  it.each([0, 1.5, -1, Number.NaN, "10"])(
    "refuses a timeoutMs of %s before the first attempt, naming the call",
    async (timeoutMs) => {
      const sent = answering(200);
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: publishableCredential,
        fetch: sent,
      });
      // Typed as a number to reach the check a JavaScript caller meets.
      const given = timeoutMs as number;

      await expect(
        transport.request({
          idempotent: true,
          method: "GET",
          operationId: "getActivities",
          path: "/v1/activities",
          surface: "rest",
          timeoutMs: given,
        }),
      ).rejects.toThrow(/^getActivities: timeoutMs is/);
      expect(sent).not.toHaveBeenCalled();
    },
  );
});
