/**
 * Authenticating the requests MapLibre makes for itself.
 *
 * This package never calls `fetch`. MapLibre fetches tiles, sprites and glyphs on its own
 * schedule, and a credential belongs in a **header** (`X-API-Key`, `X-Session-Token`,
 * `X-Share-Token`): the Tile API reads one from the query too, for a request that cannot set a
 * header, and a key written into a URL template lands in every log, cache and `Referer` that URL
 * reaches. A header cannot be baked into a URL template, so the place a credential is attached
 * is MapLibre's `transformRequest` hook.
 *
 * That makes this function a published contract rather than an integration detail: without
 * it there is no supported way to authenticate a Mountaya tile request, and every consumer
 * would otherwise reinvent it, most of them by leaking the key somewhere.
 */

import { MountayaElementsError } from "../../errors/rules/errors.js";

/**
 * TransformedRequest is the part of MapLibre's `RequestParameters` a transform answers.
 *
 * Kept structural so the package does not force a `maplibre-gl` import into a consumer that
 * only wants the type.
 */
export interface TransformedRequest {
  readonly url: string;
  readonly headers?: Record<string, string> | undefined;
  /**
   * Whether the page's cookies ride the request.
   *
   * The member is typed as MapLibre types it, so a transform is handed to MapLibre as it is. A
   * request {@link createTransformRequest} claims without the cookie flag carries `"omit"`, the
   * third value `fetch` takes: MapLibre hands the member to `fetch` as written and names only
   * the two values that send cookies somewhere.
   */
  readonly credentials?: "same-origin" | "include" | undefined;
}

/**
 * RequestTransform is MapLibre's `transformRequest` hook, as {@link createTransformRequest}
 * answers it and as a host's own transform is chained behind it through `next`.
 *
 * @param url The URL MapLibre is about to fetch.
 * @param resourceType What MapLibre fetches it as: `Tile`, `Style`, `Glyphs`, `SpriteImage`
 *   and the rest of its own vocabulary.
 * @returns The request to make: the URL, and the headers and cookie policy to make it with.
 */
export type RequestTransform = (url: string, resourceType?: string) => TransformedRequest;

/**
 * Credentials a browser may legitimately hold.
 *
 * A secret key is absent by construction. It mints session tokens server-side and can
 * never reach a map, so there is no field here to put one in: the mistake is unavailable
 * rather than merely discouraged, and a secret key pasted into the publishable key's place is
 * refused where the credential is handed over, with every other key or token that cannot be
 * sent (see {@link createTransformRequest}).
 */
export interface MapCredential {
  readonly publishableKey?: string | undefined;
  /**
   * Accompanies the publishable key; it does not replace it.
   *
   * A string, or a function called on every request the transform claims, never while it is
   * built and never for a request bound elsewhere. A function is how one map follows a session
   * token that rotates: each new tile, sprite and glyph request carries the token current at
   * that request, and one already sent completes with the token it carried. While it answers
   * `undefined`, the key goes out alone. A function that throws, or that answers neither a string
   * nor `undefined`, is refused from the request it was read for, as
   * {@link createTransformRequest} states.
   */
  readonly sessionToken?: string | (() => string | undefined) | undefined;
  /** Replaces the key entirely, for a share-link visitor. Read-only by nature. */
  readonly shareToken?: string | undefined;
  /**
   * Sends the browser's own session cookie with the request.
   *
   * For an application whose users are already signed in to Mountaya, or that fronts the
   * API behind its own sign-in. The cookie is httpOnly, so there is no header a browser
   * could build instead, which is the same reason `@mountaya/client` carries a CookieCredential.
   *
   * It combines with `shareToken`, and that pairing is load-bearing rather than merely
   * allowed: the token authorizes the shared resource, while the cookie lets the API
   * resolve the SIGNED-IN VIEWER's own access, so a viewer whose organization's agreement
   * includes an analysis is served it on a shared itinerary. The token stays the sole
   * authorization; the session never outranks it.
   *
   * Without it the page's cookies stay off every request the transform claims, one bound for the
   * page's own origin included: the request carries `credentials: "omit"`, so a publishable key
   * or a share token is never joined by a session the page happens to hold there. A transform
   * chained through `next` does not change that: on a claimed request this flag alone decides.
   *
   * @default false
   */
  readonly cookie?: boolean | undefined;
}

/**
 * TransformRequestOptions is what {@link createTransformRequest} takes: the credential, the
 * origins it is sent to, the credential scoped to one resource's paths, and the transform a
 * request the credential does not claim is handed on to.
 */
export interface TransformRequestOptions extends MapCredential {
  /**
   * Origins that count as Mountaya and so receive the credential.
   *
   * An entry is read as a `baseUrls` entry is, parsed and never compared as written: a trailing
   * slash, the host's case and a default port are nothing, and an entry that carries a path
   * claims that path and what lies under it.
   *
   * @default The public tile host, `https://tiles.mountaya.com`, unless `baseUrls` is given.
   */
  readonly origins?: readonly string[] | undefined;
  /**
   * Base URLs that count as Mountaya: an origin, with the path the Tile API is mounted under.
   *
   * An entry claims a request whose origin is the entry's and whose path is the entry's or lies
   * under it at a segment boundary. `https://example.com/tiles` claims
   * `https://example.com/tiles/v1/zones`, and neither `https://example.com/tiles-private` nor
   * `https://example.com.evil.net/tiles`. Both sides are parsed first, so a trailing slash, the
   * host's case, a default port and dot segments are nothing, and only an `http` or `https`
   * request is ever claimed.
   *
   * An entry is an `http` or `https` URL with no username or password, a path starting with one
   * `/` on the page's own origin, or `""` for that origin whole. Its query and fragment are not
   * read.
   *
   * The page's own origin is the origin of the page's address, `location`, which a `<base>`
   * element does not move. A document whose address names no origin, at `about:blank` or under
   * `file:`, has none of its own, so a path or `""` claims nothing there. A relative request is
   * read as the browser resolves it, against the document's base URL where a document exists
   * and against `location` otherwise, so one a `<base>` element sends to another host is bound
   * for that host and no path or `""` claims it. A relative request the transform claims leaves
   * as the absolute URL it resolved to: the credential reaches the address its claim was read
   * against, whoever fetches the request.
   *
   * Where there is no page at all, as in Node, nothing resolves a relative URL: a path or `""`
   * claims relative requests alone, and one it claims leaves as written.
   *
   * An origin cannot express a tile API mounted under a path, which is what a reverse proxy in
   * front of the API produces. Supplying this narrows the match: `origins` stops
   * defaulting, so a credential scoped to `https://example.com/tiles` is sent neither to
   * `https://example.com/anything-else` nor to the public tile host.
   */
  readonly baseUrls?: readonly string[] | undefined;
  /**
   * A BCP 47 tag sent as `Accept-Language`.
   *
   * Tile labels and legends are localized server-side, so a map that does not state a
   * language is labelled in whatever the browser happens to prefer, which is rarely the
   * language the rest of the application is rendering in.
   */
  readonly language?: string | undefined;
  /**
   * A second credential for one path prefix, where the default credential covers the rest.
   *
   * One map then paints a resource under a credential of its own beside layers the default
   * credential reads. A share view needs no split: a share token reaches the overlays, the
   * terrains and the layers manifest as well as the shared resource, so a share view states the
   * token as its default credential and every tile it draws is sent under it.
   *
   * `pathPrefix` is matched against whichever origin or base URL claimed the request, so
   * it stays a path and does not have to repeat the host. It takes a request whose path under
   * that claim is the prefix or lies under it at a segment boundary: `/v1/itineraries/abc`
   * takes `/v1/itineraries/abc/12/2093/1425` and not `/v1/itineraries/abcdef`. A trailing slash
   * is nothing.
   */
  readonly scoped?:
    | {
        readonly pathPrefix: string;
        readonly credential: MapCredential;
      }
    | undefined;
  /**
   * A transform of the application's own, called first: this one reads its claim from the
   * request that transform answers.
   *
   * The URL it answers is the one a claim is read from, and a header it sets stands over the
   * same header set here. Its `credentials` stands on a request the transform does not claim. On
   * a claimed request the credential decides whether the page's cookies ride, and what this
   * stated is replaced: `"include"` under `cookie`, and `"omit"` otherwise.
   */
  readonly next?: RequestTransform | undefined;
}

const DEFAULT_ORIGINS = ["https://tiles.mountaya.com"] as const;

/** The members of a {@link MapCredential} that become a header, and the prefix each carries. */
const credentialPrefixes = {
  publishableKey: "pk_",
  sessionToken: "sess_",
  shareToken: "share_",
} as const;

/** The prefix of a secret key, which never belongs in a map's credential. */
const SECRET_KEY_PREFIX = "sk_";

/** Matches the whitespace a runtime's `fetch` takes off either end of a header's value. */
const edgeWhitespacePattern = /^[\t\n\r ]+|[\t\n\r ]+$/g;

/**
 * Matches what an HTTP field value holds between its ends: a tab, a space, visible ASCII, and a
 * byte from 0x80 to 0xFF, which is how a character of Latin-1 travels.
 */
const fieldValuePattern = /^[\t\x20-\x7e\x80-\xff]*$/;

/**
 * headerValueRefusal answers why a value cannot be sent as a credential header, or undefined
 * where it can: the client's own local checks, held here because a map's requests never pass
 * through the client. A value that is empty or whitespace alone is a missing credential; one
 * holding a line break, another control character or a character outside Latin-1 is one no
 * header carries; and one without its member's prefix is a value in the wrong place, a secret
 * key in a publishable key's above all, which would otherwise ride every tile request a page
 * makes. The value itself is never quoted: it may be a key.
 */
const headerValueRefusal = (
  member: keyof typeof credentialPrefixes | "language",
  value: unknown,
): string | undefined => {
  if (typeof value !== "string") {
    return `is ${value === null ? "null" : `a value of type ${typeof value}`}, not a string`;
  }

  const trimmed = value.replace(edgeWhitespacePattern, "");
  if (trimmed === "") {
    return value === "" ? "is an empty string" : "is whitespace alone";
  }

  if (!fieldValuePattern.test(trimmed)) {
    return "holds a character no request header carries: a line break or another control character inside it, or a character outside Latin-1";
  }

  if (member === "language") {
    return undefined;
  }

  if (member === "publishableKey" && value.startsWith(SECRET_KEY_PREFIX)) {
    return "is a secret key, which must never reach a browser: anyone can read it out of the page. Pass the publishable key, and mint session tokens with the secret key on your server";
  }

  const prefix = credentialPrefixes[member];

  return value.startsWith(prefix) ? undefined : `must start with "${prefix}"`;
};

/**
 * assertMapCredential refuses a credential a map cannot send, before any request is made: each
 * of its keys and tokens is held to {@link headerValueRefusal}, and a session token held as a
 * function is held to it where a claimed request reads it. `path` is where the caller wrote the
 * credential (`""` for the options themselves, `"credential."` for a map's option), and
 * `context` the call it was handed to.
 *
 * @throws `MountayaElementsError` naming the member and what is wrong with it, never its value.
 */
export const assertMapCredential = (
  credential: MapCredential,
  path: string,
  context: string,
): void => {
  for (const member of ["publishableKey", "sessionToken", "shareToken"] as const) {
    // Read as unknown: the option types each member, and a JavaScript caller hands in what that
    // type rules out.
    const value: unknown = credential[member];
    if (value === undefined || (member === "sessionToken" && typeof value === "function")) {
      continue;
    }

    const refusal = headerValueRefusal(member, value);
    if (refusal !== undefined) {
      throw new MountayaElementsError(`${context}: ${path}${member} ${refusal}.`);
    }
  }
};

/**
 * PAGE_STAND_IN is the base a relative URL is parsed against where no page says what it is
 * relative to.
 *
 * Its origin never leaves this module: a place read against it holds `null` for its origin.
 * The `.invalid` top-level domain is reserved and resolves nowhere.
 */
const PAGE_STAND_IN = "http://page.invalid";

/** The schemes a claim holds: what a tile, a sprite or a glyph is fetched over. */
const CLAIMED_PROTOCOLS: readonly string[] = ["http:", "https:"];

/**
 * A URL as a claim reads it: an origin and the path under it, both in the URL parser's spelling.
 *
 * `origin` is `null` for the page's own origin, which a relative URL names without spelling it.
 */
interface Place {
  readonly origin: string | null;
  readonly path: string;
}

/**
 * A request's URL as a claim reads it, with the absolute URL a page resolved it to.
 *
 * `resolved` is undefined for a request the page reads as it is written, which leaves as
 * written, and for a relative one read where no page resolves it.
 */
interface RequestPlace extends Place {
  readonly resolved: string | undefined;
}

/** A page as a claim reads it: the origin that is its own, and where a relative URL leads. */
interface Page {
  /**
   * The origin of the page's address, which a `<base>` element does not move, or `null` where
   * that address names none: a document at `about:blank` or under `file:`.
   */
  readonly origin: string | null;
  /**
   * The address the browser resolves a relative URL against on the thread the transform runs
   * on, or undefined where the page's address is none the parser reads.
   */
  readonly base: string | undefined;
}

/** parsed reads a URL, against a base where one is given, or answers undefined where it is none. */
const parsed = (url: string, base?: string): URL | undefined => {
  try {
    return new URL(url, base);
  } catch {
    return undefined;
  }
};

/**
 * pageOf returns the page the transform runs in, or undefined where there is none and so nothing
 * resolves a relative URL: Node.
 *
 * The base is the document's base URL where a document exists, which a `<base>` element moves
 * and a frame at `about:blank` takes from its parent, and the page's address otherwise: in a
 * worker, the worker's own address, which is what its `fetch` resolves against.
 */
const pageOf = (): Page | undefined => {
  if (typeof location === "undefined") {
    return undefined;
  }

  const address = parsed(location.href);
  const base = (typeof document === "undefined" ? undefined : parsed(document.baseURI)) ?? address;

  return {
    base: base?.href,
    origin:
      address !== undefined && CLAIMED_PROTOCOLS.includes(address.protocol) ? address.origin : null,
  };
};

/** withoutTrailingSlash writes a path as a prefix is compared: `/tiles/` is `/tiles`, `/` is `""`. */
const withoutTrailingSlash = (path: string): string => path.replace(/\/+$/, "");

/**
 * isUnder reports whether a path is a base path or lies under it at a segment boundary, so
 * `/tiles` holds `/tiles` and `/tiles/1` and never `/tiles-private`. The base is written
 * without its trailing slash, and the empty one holds every path.
 */
const isUnder = (path: string, base: string): boolean =>
  base === "" || path === base || path.startsWith(`${base}/`);

/**
 * placeOf reads a request's URL as the browser sends it: resolved against the page's base, its
 * dot segments resolved, its origin in the parser's spelling.
 *
 * On a page the base has the last word, for a URL the parser reads alone too: one that names
 * the page's scheme and no host, `https:/tiles/1` on an `https` page, parses alone as a host and
 * is sent as a path on the page's own. A URL the base changes nothing of leaves as written.
 *
 * It answers undefined for a URL no claim holds: one the parser refuses, one fetched over
 * neither `http` nor `https` (`data:`, `blob:`, `file:`), a relative one the page's base cannot
 * resolve, and, where no page gives it a scheme, one that opens with two slashes and so names
 * another host.
 */
const placeOf = (url: string, page: Page | undefined): RequestPlace | undefined => {
  const absolute = parsed(url);

  if (page !== undefined) {
    const sent = page.base === undefined ? absolute : parsed(url, page.base);

    return sent !== undefined && CLAIMED_PROTOCOLS.includes(sent.protocol)
      ? {
          origin: sent.origin,
          path: sent.pathname,
          resolved: absolute?.href === sent.href ? undefined : sent.href,
        }
      : undefined;
  }

  if (absolute !== undefined) {
    return CLAIMED_PROTOCOLS.includes(absolute.protocol)
      ? { origin: absolute.origin, path: absolute.pathname, resolved: undefined }
      : undefined;
  }

  const relative = parsed(url, PAGE_STAND_IN);

  return relative !== undefined && relative.origin === PAGE_STAND_IN
    ? { origin: null, path: relative.pathname, resolved: undefined }
    : undefined;
};

/**
 * refuseEntry builds the refusal of a value that names no place. The value is quoted unless it
 * holds an `@`, before which a password may stand.
 *
 * The value is `unknown` because it was refused: a JavaScript caller hands in what the option's
 * type rules out.
 */
const refuseEntry = (name: string, value: unknown, expected: string): MountayaElementsError => {
  if (typeof value !== "string") {
    return new MountayaElementsError(
      `createTransformRequest: ${name} is ${value === null ? "null" : typeof value}, not a string; pass ${expected}.`,
    );
  }

  return new MountayaElementsError(
    value.includes("@")
      ? `createTransformRequest: ${name} holds an "@" and is not quoted, since a password may stand before it; pass ${expected}.`
      : `createTransformRequest: ${name} is ${JSON.stringify(value)}; pass ${expected}.`,
  );
};

/** What an entry of `origins` or `baseUrls` may be, as a refusal words it. */
const ENTRY_FORMS =
  'an http or https URL with no username or password, a path starting with one "/" on the page\'s own origin, or "" for that origin whole';

/**
 * entryPlace reads one entry of `origins` or `baseUrls` into the place it claims.
 *
 * The entry is read as `unknown`: the option types it a string, and a JavaScript caller hands in
 * what that type rules out.
 *
 * @throws `MountayaElementsError` for an entry that is no string, a URL the parser refuses or one
 *   over another scheme, a URL that names a username or a password, and a path that opens with
 *   two slashes or resolves to them, which names another host.
 */
const entryPlace = (name: string, entry: unknown): Place => {
  if (typeof entry !== "string") {
    throw refuseEntry(name, entry, ENTRY_FORMS);
  }

  if (entry === "" || entry.startsWith("/")) {
    const relative = parsed(entry, PAGE_STAND_IN);
    if (relative === undefined || relative.origin !== PAGE_STAND_IN) {
      throw refuseEntry(name, entry, ENTRY_FORMS);
    }

    return { origin: null, path: withoutTrailingSlash(relative.pathname) };
  }

  const absolute = parsed(entry);
  if (
    absolute === undefined ||
    !CLAIMED_PROTOCOLS.includes(absolute.protocol) ||
    absolute.username !== "" ||
    absolute.password !== ""
  ) {
    throw refuseEntry(name, entry, ENTRY_FORMS);
  }

  return { origin: absolute.origin, path: withoutTrailingSlash(absolute.pathname) };
};

/**
 * scopedPathFrom reads `scoped.pathPrefix` into the path a claimed request is compared with.
 * The prefix is read as `unknown`, for the reason {@link entryPlace} reads an entry so.
 *
 * @throws `MountayaElementsError` for a prefix that is no string, or one that names a host.
 */
const scopedPathFrom = (prefix: unknown): string => {
  const expected = 'a path under the claimed base, such as "/v1/itineraries/abc"';
  if (typeof prefix !== "string") {
    throw refuseEntry("scoped.pathPrefix", prefix, expected);
  }

  const relative = parsed(prefix, PAGE_STAND_IN);
  if (relative === undefined || relative.origin !== PAGE_STAND_IN) {
    throw refuseEntry("scoped.pathPrefix", prefix, expected);
  }

  return withoutTrailingSlash(relative.pathname);
};

/** What one credential contributes to a claimed request. */
interface Attachment {
  readonly headers: Record<string, string>;
  readonly withCookie: boolean;
}

/**
 * A claimed request: its path under the entry that claims it, and the absolute URL it leaves
 * as where a page resolved a relative one.
 */
interface Claim {
  /**
   * Whether the request goes to the origin of the page the transform runs in. False where there
   * is no page.
   */
  readonly ofPage: boolean;
  readonly path: string;
  readonly resolved: string | undefined;
}

/**
 * thrownAs words what a function threw, for a refusal to quote: an error's own message, a string
 * as it is, and the type of anything else.
 *
 * Nothing is converted to a string. A value with no string conversion, one whose conversion
 * throws and an error whose message throws when read would each replace the refusal with an
 * error of their own, so each is named by its type, which reading never throws.
 *
 * What was thrown is `unknown` by nature: a function throws any value.
 */
const thrownAs = (thrown: unknown): string => {
  if (typeof thrown === "string") {
    return `the string ${JSON.stringify(thrown)}`;
  }

  try {
    if (thrown instanceof Error) {
      // Read once: a getter may answer differently the second time.
      const { message } = thrown;
      if (typeof message === "string") {
        return `an error, ${JSON.stringify(message)}`;
      }
    }
  } catch {
    // The value throws when it is read: its type is what is left to say.
  }

  return thrown === null ? "null" : `a value of type ${typeof thrown}`;
};

/**
 * sessionTokenFrom calls a session token's function for one claimed request.
 *
 * The answer is `unknown` until it is read: a JavaScript caller's function answers what the
 * option's type rules out, and a header would carry it as text.
 *
 * @throws `MountayaElementsError` where the function throws, with what it threw as the `cause`,
 *   and where it answers neither a string nor `undefined`.
 */
const sessionTokenFrom = (read: () => string | undefined): string | undefined => {
  let answer: unknown;
  try {
    answer = read();
  } catch (cause) {
    throw new MountayaElementsError(
      `createTransformRequest: sessionToken threw ${thrownAs(cause)}, while a claimed request read it. Return the current token, or undefined while there is none.`,
      { cause },
    );
  }

  if (answer === undefined) {
    return answer;
  }

  if (typeof answer !== "string") {
    throw new MountayaElementsError(
      `createTransformRequest: sessionToken answered ${answer === null ? "null" : `a value of type ${typeof answer}`}; return the current token as a string, or undefined while there is none.`,
    );
  }

  // Held to the checks a token written as a string meets when the transform is built.
  const refusal = headerValueRefusal("sessionToken", answer);
  if (refusal !== undefined) {
    throw new MountayaElementsError(
      `createTransformRequest: the sessionToken a claimed request read ${refusal}; return the token your server minted, or undefined while there is none.`,
    );
  }

  return answer;
};

/**
 * attachmentFor resolves a credential into the headers and cookie flag it carries.
 *
 * A share token replaces the API key rather than accompanying it: the API, sent both, reads the
 * key and ignores the token, so those two are an either/or and the token is the one sent. The
 * cookie is not part of that exclusivity and rides alongside either; see MapCredential.cookie
 * for why that matters.
 *
 * A session token held as a function is called here, and only where it is sent: beside a
 * publishable key, with no share token to replace the pair.
 */
const attachmentFor = (credential: MapCredential, language?: string): Attachment => {
  const headers: Record<string, string> = {};

  if (credential.shareToken !== undefined) {
    headers["X-Share-Token"] = credential.shareToken;
  } else if (credential.publishableKey !== undefined) {
    headers["X-API-Key"] = credential.publishableKey;

    const sessionToken =
      typeof credential.sessionToken === "function"
        ? sessionTokenFrom(credential.sessionToken)
        : credential.sessionToken;
    if (sessionToken !== undefined) {
      headers["X-Session-Token"] = sessionToken;
    }
  }

  if (language !== undefined) {
    headers["Accept-Language"] = language;
  }

  return { headers, withCookie: credential.cookie === true };
};

/**
 * attachmentReaderFor returns what a credential attaches, as a reader a claimed request calls.
 *
 * A credential whose session token is a function is resolved on every call, so each request
 * carries the token current when MapLibre asks for it. Any other credential cannot change
 * between two requests, so it is resolved once, here, and every call hands back that answer.
 */
const attachmentReaderFor = (credential: MapCredential, language?: string): (() => Attachment) => {
  if (typeof credential.sessionToken === "function") {
    return () => attachmentFor(credential, language);
  }

  const attachment = attachmentFor(credential, language);

  return () => attachment;
};

/**
 * OMIT_COOKIES is `credentials: "omit"`, under the type MapLibre gives the member.
 *
 * MapLibre hands the member to `fetch` as it receives it and types only the two values that
 * send cookies somewhere. The third is asserted here, once: stating it in
 * {@link TransformedRequest} would refuse the transform wherever a consumer hands it to MapLibre.
 */
const OMIT_COOKIES = "omit" as string as "same-origin" | "include";

/**
 * The header a claimed request of the page's own origin states where it would otherwise state
 * none, and its value: the conventional mark of a request a script makes, valued by what makes
 * this one.
 *
 * MapLibre loads a raster tile through an image element when a map is built with
 * `refreshExpiredTiles: false` and the request states no header beyond `accept`. An image
 * element reads no `credentials`, and a request to the page's own origin then carries the page's
 * cookies whatever the transform stated. One header beyond `accept` keeps the request on
 * `fetch`, where `"omit"` is read ({@link heldToFetch}).
 */
const SCRIPTED_REQUEST_HEADER = "X-Requested-With";
const SCRIPTED_REQUEST_VALUE = "fetch";

/**
 * heldToFetch states {@link SCRIPTED_REQUEST_HEADER} on a claimed request that keeps the page's
 * cookies off and states no header beyond `accept`, where the request goes to the page's own
 * origin.
 *
 * Every other claimed request is handed back as it is. One made under a key, a token or a
 * language states a header already. One made under the cookie flag is meant to carry the
 * cookies. And one bound for another origin is sent no cookie by an image element, so a header
 * there would cost it a preflight for nothing.
 *
 * The name `accept` is compared as MapLibre compares it, in lower case alone.
 */
const heldToFetch = (request: TransformedRequest, ofPage: boolean): TransformedRequest => {
  const statesAHeader = Object.keys(request.headers ?? {}).some((name) => name !== "accept");
  if (!ofPage || request.credentials !== OMIT_COOKIES || statesAHeader) {
    return request;
  }

  return {
    ...request,
    headers: { [SCRIPTED_REQUEST_HEADER]: SCRIPTED_REQUEST_VALUE, ...request.headers },
  };
};

/**
 * apply merges an attachment onto a claimed request: its headers, and whether the page's cookies
 * ride.
 *
 * A header the chained transform already set wins: it is the more specific statement, and
 * an application that set `Accept-Language` per request meant it.
 *
 * Whether the cookies ride is the credential's to say, and what the chained transform stated is
 * replaced: the cookie flag sends them, and without it they stay off the request, the page's own
 * origin included. A session the cookie carries outranks a key, so a chained `"include"` beside
 * a key would change who the request is made as.
 */
const apply = (base: TransformedRequest, attachment: Attachment): TransformedRequest => {
  const names = Object.keys(attachment.headers);
  // A header's name is read without regard to case, so a name the chained transform states in
  // another case is the same header: the attachment's entry leaves, where two keys would reach
  // fetch as one header of two joined values.
  const stated = new Set(Object.keys(base.headers ?? {}).map((name) => name.toLowerCase()));
  const attached = Object.fromEntries(
    Object.entries(attachment.headers).filter(([name]) => !stated.has(name.toLowerCase())),
  );

  return {
    ...base,
    ...(names.length > 0 ? { headers: { ...attached, ...base.headers } } : {}),
    credentials: attachment.withCookie ? "include" : OMIT_COOKIES,
  };
};

/**
 * createTransformRequest builds the function to hand MapLibre.
 *
 * ```ts
 * const map = new maplibregl.Map({
 *   container,
 *   transformRequest: createTransformRequest({ publishableKey: "pk_…" }),
 * });
 * ```
 *
 * **The credential goes only to Mountaya origins.** That check is the whole security
 * posture of this function, not a nicety. `transformRequest` is called for *every* request
 * MapLibre makes (basemap tiles, fonts and sprites from third parties included), so a
 * transform that attached the header unconditionally would hand a publishable key to every
 * other host in the style. Keys are scoped and rate-limited rather than secret, but they
 * are still yours, and a leaked one is counted against your organization's agreement.
 *
 * **A session token held as a function is read per request.** The transform calls it for each
 * request it claims, for the default credential and the scoped one alike, so one transform
 * follows a token that rotates for the map's whole life:
 *
 * ```ts
 * createTransformRequest({ publishableKey: "pk_…", sessionToken: () => session.token });
 * ```
 *
 * **The page's cookies ride only under the cookie flag.** Every request the transform claims
 * states its `credentials`: `"include"` under `cookie`, and `"omit"` otherwise, so a key or a
 * share token sent to the page's own origin is never joined by the page's session. What a
 * transform chained through `next` stated stands on the requests this one does not claim.
 *
 * **A relative request leaves for the address its claim was read against.** It is resolved as
 * the browser resolves it, and one the transform claims is handed on as that absolute URL.
 *
 * **A claimed request of the page's own origin that keeps the cookies off always states a
 * header.** One that would state none carries `X-Requested-With: fetch`. MapLibre loads a
 * raster tile through an image element when the map is built with `refreshExpiredTiles: false`
 * and the request states no header, and an image element sends the page's cookies to the page's
 * own origin whatever `credentials` says. The header keeps the request on `fetch`. Under the
 * cookie flag the page's cookies are meant to ride, and the request is handed on as it is.
 *
 * **A credential that cannot be sent is refused before any request.** A key or a token that is
 * empty or whitespace alone, holds a character no request header carries, or does not start with
 * its prefix (`pk_`, `sess_`, `share_`) is refused as the client refuses it, and a secret key in
 * the publishable key's place above all: it would ride every tile request the page makes. A
 * session token a function answers is held to the same checks at each request it is read for.
 *
 * @throws `MountayaElementsError` from the call itself, for an entry of `origins` or `baseUrls`
 *   or a `scoped.pathPrefix` that names no place, a key, a token or a `language` that cannot be
 *   sent, the default credential's or the scoped one's, each named and never quoted; and from
 *   the request a session token's function was read for, where that function throws (what it
 *   threw is the error's `cause`), answers neither a string nor `undefined`, or answers a token
 *   that cannot be sent.
 */
export const createTransformRequest = (options: TransformRequestOptions = {}): RequestTransform => {
  // Every credential is held to the client's local checks before the transform exists: a map's
  // requests never pass through the client, so this is the one place they can be.
  assertMapCredential(options, "", "createTransformRequest");
  if (options.scoped !== undefined) {
    assertMapCredential(options.scoped.credential, "scoped.credential.", "createTransformRequest");
  }
  if (options.language !== undefined) {
    const refusal = headerValueRefusal("language", options.language);
    if (refusal !== undefined) {
      throw new MountayaElementsError(
        `createTransformRequest: language ${refusal}; pass a BCP 47 tag such as "fr", or leave it out.`,
      );
    }
  }

  // `origins` stops defaulting once `baseUrls` is given: a caller that named a base has said
  // where its tile API is, and still sending the credential to the public host would widen the
  // match.
  const baseUrls = (options.baseUrls ?? []).map((entry, index) =>
    entryPlace(`baseUrls[${index}]`, entry),
  );
  const origins = (options.origins ?? (baseUrls.length > 0 ? [] : DEFAULT_ORIGINS)).map(
    (entry, index) => entryPlace(`origins[${index}]`, entry),
  );
  const places = [...baseUrls, ...origins];

  const attachment = attachmentReaderFor(options, options.language);
  const scoped =
    options.scoped === undefined
      ? undefined
      : {
          attachment: attachmentReaderFor(options.scoped.credential, options.language),
          path: scopedPathFrom(options.scoped.pathPrefix),
        };

  /**
   * claimOf returns a request's path under the entry that claims it, with the absolute URL the
   * request resolved to where it was written relative, or undefined where no entry claims it.
   *
   * The path is returned rather than a boolean because `scoped.pathPrefix` is a path under
   * whichever entry claimed the request.
   */
  const claimOf = (url: string): Claim | undefined => {
    const page = pageOf();
    const request = placeOf(url, page);
    if (request === undefined) {
      return undefined;
    }

    // `null` on either side is the page's own origin. Where there is no page, two relative
    // places still share it, and no absolute one does. On a page every request is read as an
    // absolute place, so an entry for an origin the page cannot name claims nothing.
    const own = page?.origin ?? null;
    const entry = places.find(
      (place) =>
        (place.origin ?? own) === (request.origin ?? own) && isUnder(request.path, place.path),
    );

    return entry === undefined
      ? undefined
      : {
          ofPage: page !== undefined && (request.origin ?? own) === own,
          path: request.path.slice(entry.path.length),
          resolved: request.resolved,
        };
  };

  return (url: string, resourceType?: string): TransformedRequest => {
    const base = options.next?.(url, resourceType) ?? { url };

    const claim = claimOf(base.url);
    if (claim === undefined) {
      return base;
    }

    // Read now, for this request: a session token held as a function answers here. The request
    // leaves for the address the claim was read against, so a relative one is handed on absolute.
    return heldToFetch(
      apply(
        claim.resolved === undefined ? base : { ...base, url: claim.resolved },
        scoped !== undefined && isUnder(claim.path, scoped.path)
          ? scoped.attachment()
          : attachment(),
      ),
      claim.ofPage,
    );
  };
};
