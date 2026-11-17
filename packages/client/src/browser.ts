/**
 * The browser-safe entry point of `@mountaya/client`.
 *
 * Identical to the default entry except for what it refuses to give you: there is no
 * secret-key credential here, so a browser bundle cannot reach one through this import
 * even by mistake.
 *
 * ```ts
 * import { Mountaya } from "@mountaya/client/browser";
 *
 * // A publishable key alone reaches public data on the Map Studio and Tile APIs.
 * const mountaya = new Mountaya({ credential: { publishableKey: "pk_…" } });
 *
 * // A session token minted by your server scopes it up to the organization, and is what
 * // every Data API call requires beside the key.
 * const scoped = new Mountaya({
 *   credential: { publishableKey: "pk_…", sessionToken },
 * });
 * ```
 *
 * Mint the session token on your server with `POST /v1/sessions`, using the secret key
 * there, and send only the token to the browser. The token is short-lived and carries an
 * `expires_at`, which is the whole reason it is safe to ship where the secret key is not.
 *
 * This is one of two defences. The other is a runtime guard in `core/rules/auth.ts` that throws
 * if a secret key is constructed where a page's `window` and `document` both exist, or in a React
 * Native application: it catches the cases this entry point cannot, where a bundler resolves the
 * Node condition into browser code anyway, and where a runtime resolves no browser entry point.
 */

import type { Geometry } from "geojson";

import type {
  CookieCredential,
  PublishableCredential,
  ShareCredential,
} from "./core/rules/auth.js";
import type { ClientOptions } from "./core/rules/transport.js";
import { MountayaTransport as CoreTransport } from "./core/rules/transport.js";
import { bind as bindData } from "./data/operations.gen.js";
import { bind as bindRest } from "./rest/operations.gen.js";
import { bind as bindTiles } from "./tiles/operations.gen.js";

export {
  SessionTokenEngine,
  type SessionTokenEngineOptions,
  type SessionTokenSnapshot,
} from "./core/engines/sessionToken.js";
export type {
  CookieCredential,
  PublishableCredential,
  SessionTokenSource,
  ShareCredential,
} from "./core/rules/auth.js";
export type { DateMask } from "./core/rules/dates.js";
export { decodeRestSchema } from "./core/rules/decode.js";
export {
  type ApiErrorDetails,
  type ErrorCode,
  type ErrorEntry,
  type ErrorMetadata,
  errorForStatus,
  type IdempotentAnswer,
  isMountayaApiError,
  isMountayaError,
  MountayaApiError,
  MountayaAuthenticationError,
  MountayaBadRequestError,
  MountayaBillingError,
  MountayaConfigurationError,
  MountayaConflictError,
  MountayaConnectionError,
  MountayaDataError,
  MountayaError,
  MountayaForbiddenError,
  MountayaIdempotencyKeyInUseError,
  MountayaIdempotentAnswerUnavailableError,
  MountayaMethodNotAllowedError,
  MountayaNotFoundError,
  MountayaPayloadTooLargeError,
  MountayaPreconditionFailedError,
  MountayaRateLimitError,
  MountayaServerError,
  PAYMENT_REQUIRED_CODE,
} from "./core/rules/errors.js";
export { type PagedResponse, type PaginateOptions, paginate } from "./core/rules/paginate.js";
export {
  parseRateLimit,
  type RateLimitInfo,
  type RateLimitPolicy,
} from "./core/rules/rateLimit.js";
export type { ResourceKind, ResourceRef } from "./core/rules/resourceRef.js";
export type { RetryOptions, Surface } from "./core/rules/retry.js";
// Data API field selection. `Selection` and `Selected` are the two halves a caller names
// when it holds a selection in a variable rather than passing it inline.
export {
  type DataOptions,
  type DataResult,
  type FieldTree,
  MountayaSelectionError,
  type Selected,
  type Selection,
  type SelectionValue,
} from "./core/rules/selection.js";
export {
  type BaseUrlOverrides,
  type BinaryBody,
  boundFetch,
  defaultBaseUrls,
  type RequestArgs,
  type RequestOptions,
  type ResponseReport,
  type StreamSeam,
} from "./core/rules/transport.js";
export { SCHEMA_VERSION } from "./core/rules/version.gen.js";
export * as data from "./data/operations.gen.js";
export type * as DataSchema from "./data/schema.gen.js";
// The answer of each Data API operation, by the same names the default entry gives them.
export type {
  AnalyzeGeometryResult,
  DirectionsResult,
  ExportItineraryResult,
  GeocodeResult,
  IsochronesResult,
  ItineraryResult,
  MatrixResult,
  PoisResult,
  ReverseGeocodeResult,
  SearchResult,
  SuggestionsResult,
  TerrainGridResult,
  TerrainProfileResult,
  TerrainSamplesResult,
} from "./data/schema.gen.js";
// The selectable field tree of each Data API operation, plus a named `select` type per
// operation (`DirectionsSelection` and its siblings).
export * as DataSelection from "./data/selection.gen.js";
export * as rest from "./rest/operations.gen.js";
// The same root type surface the default entry offers: the browser build narrows the
// CREDENTIAL, never the contract.
export type * from "./rest/resources.gen.js";
export type * as RestSchema from "./rest/schema.gen.js";
export * as tiles from "./tiles/operations.gen.js";
export type * as TileSchema from "./tiles/schema.gen.js";
// The webhook event, typed by its `type`, and the error a refused delivery throws, as the default
// entry publishes them. `constructWebhookEvent` and its options are withheld: verifying a delivery
// takes an endpoint's signing secret, which belongs on the server that receives it.
export {
  MountayaWebhookSignatureError,
  type WebhookSignatureFailure,
} from "./webhooks/rules/constructWebhookEvent.js";
export type { WebhookEvent } from "./webhooks/rules/webhookEvent.js";
// The geometry a Map Studio answer holds. It is declared by `geojson`, a dependency of this
// package, and a declaration file names an inferred answer through a name an entry point
// publishes: without this one, an exported function that returns `getItinerary(...)`
// unannotated does not compile (TS2883) where the installer keeps `@types/geojson` out of the
// consumer's own directory.
export type { Geometry };

/**
 * BrowserClientOptions is ClientOptions with the secret-key credential removed.
 *
 * The narrowing is the point of this module: `{ secretKey }` is not assignable here, so
 * the mistake is a type error at the call site rather than a key in a bundle.
 */
export interface BrowserClientOptions extends Omit<ClientOptions, "credential"> {
  /** How the client authenticates: a publishable key, a share token or the browser's session. */
  readonly credential: PublishableCredential | ShareCredential | CookieCredential;
}

/**
 * MountayaTransport is the default entry's transport, as a type: the constructor below builds
 * that same class, so a transport this entry hands out is one the default entry's type describes.
 */
export type MountayaTransport = CoreTransport;

/**
 * MountayaTransport builds a transport from {@link BrowserClientOptions}, so a secret key is a type
 * error at the call site here as it is for {@link Mountaya}, rather than a key in a bundle that
 * only the runtime guard refuses.
 *
 * It is the default entry's class under a narrower constructor type, not a second class, so
 * `instanceof` answers the same against either entry's name. A secret-key transport is built from
 * `@mountaya/client`, on a server.
 */
export const MountayaTransport: new (options: BrowserClientOptions) => CoreTransport =
  CoreTransport;

/**
 * Mountaya is the browser client. It accepts a publishable key or a share token, and
 * cannot be constructed with a secret key.
 */
export class Mountaya {
  /**
   * The Map Studio API's organization half: keys, settings, members, usage and webhooks. Each
   * method resolves to the response envelope, with the payload at `data`.
   */
  readonly admin: ReturnType<typeof bindRest>["admin"];
  /**
   * The AI agent: starting a run, answering it, rating it. Each method resolves to the response
   * envelope, with the payload at `data`; a run's events are read through
   * `createAgentTransport` of `@mountaya/client/events`.
   */
  readonly agent: ReturnType<typeof bindRest>["agent"];
  /**
   * The GraphQL Data API: directions, search, terrain, isochrones, matrices. Each method resolves
   * to the operation's own field, with no envelope.
   */
  readonly data: ReturnType<typeof bindData>;
  /**
   * The Map Studio API's map half: itineraries, zones, collections, and their catalogs. Each
   * method resolves to the response envelope, with the payload at `data`.
   */
  readonly studio: ReturnType<typeof bindRest>["studio"];
  /** The Tile API's style specifications. Each method resolves to the response envelope. */
  readonly tiles: ReturnType<typeof bindTiles>;
  /**
   * The transport every method calls through: for a call this client binds no method for, and
   * for the openers of `@mountaya/client/events`.
   */
  readonly transport: MountayaTransport;

  /**
   * Builds a browser client over one credential and its options, checking both before anything
   * is sent.
   *
   * @throws `MountayaConfigurationError` for options that are not an object, a credential that
   *   cannot work, or an option outside its range: see {@link ClientOptions}.
   */
  constructor(options: BrowserClientOptions) {
    this.transport = new MountayaTransport(options);

    const api = bindRest(this.transport);

    this.admin = api.admin;
    this.agent = api.agent;
    this.data = bindData(this.transport);
    this.studio = api.studio;
    this.tiles = bindTiles(this.transport);
  }
}
