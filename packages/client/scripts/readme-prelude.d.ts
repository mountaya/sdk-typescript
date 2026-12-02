/**
 * Ambient scope for the README's snippets, compiled alongside them by
 * scripts/check/readme/check-readme-snippets.mjs. Nothing else reads this file.
 *
 * A README is a sequence of excerpts, and an excerpt names things the page established
 * earlier: the client from the quickstart, the id of the itinerary under discussion.
 * Rewriting each fence into a program that declares all of them would cost the reader far
 * more than it costs the gate, so they are declared here instead.
 *
 * Every type below is read out of the package's real exports. Widening any of them to
 * `any` would leave the gate green on exactly the mistakes it exists to catch: an
 * `activity_id` typed `any` accepts the enum spelling that does not exist.
 */

type ReadmeClient = import("@mountaya/client").Mountaya;
type ReadmeOptions = ConstructorParameters<typeof import("@mountaya/client").Mountaya>[0];
type ReadmeItineraries = ReadmeClient["studio"]["itineraries"];
type ReadmeOrganizations = import("@mountaya/client/admin").MountayaAdmin["organizations"];
type ReadmePublishable = import("@mountaya/client").PublishableCredential;

/** The client the quickstart constructs, which every later snippet is written as holding. */
declare const mountaya: ReadmeClient;

/** The class itself: imported once at the top of the page, used in several fences below. */
declare const Mountaya: typeof import("@mountaya/client").Mountaya;

/** The two helpers, each imported in the fence that introduces it and used in the ones after. */
declare const paginate: typeof import("@mountaya/client").paginate;
declare const decodeRestSchema: typeof import("@mountaya/client").decodeRestSchema;

/** The admin unit's door into a client, imported in the fence that introduces it. */
declare const MountayaAdmin: typeof import("@mountaya/client/admin").MountayaAdmin;

/** Path and body fields the reader supplies, typed by the operations that take them. */
declare const itinerary_id: Parameters<ReadmeItineraries["getItinerary"]>[0]["itinerary_id"];
declare const organization_id: Parameters<
  ReadmeOrganizations["getOrganizationAiProviderConfig"]
>[0]["organization_id"];
declare const activity_id: Parameters<ReadmeItineraries["postItinerary"]>[0]["body"]["activity_id"];

/**
 * The session token a session-scoped client accompanies its key with. It is the minted string,
 * never the function form the credential also takes, so a snippet that sends it as a header value
 * stays checked.
 */
declare const sessionToken: Extract<NonNullable<ReadmePublishable["sessionToken"]>, string>;

/** The user a server mints a session for, in the minting snippet. */
declare const userId: string;

/** The reader's own session engine, in the snippet that reads whom a client acts as. */
declare const session: import("@mountaya/client").SessionTokenEngine;

/** A key the reader drew for a write it may ask again itself. */
declare const idempotencyKey: string;

/** The reader's own reload of a resource by its path, in the snippet about a write that landed. */
declare const reloadFrom: (location: string) => Promise<void>;

/** The reader's own file input, in the upload snippet. */
declare const file: File;

/**
 * The reader's own stored JSON, in the decoding snippets: one itinerary as text, and a list of
 * them already parsed. Both hold what `JSON.parse` hands back, so neither is typed as a schema.
 */
declare const storedItinerary: string;
declare const storedItineraries: readonly unknown[];

/** The signing secret of the reader's webhook endpoint, in the snippet that receives a delivery. */
declare const webhookSecret: string;

/**
 * A delivery the reader recorded, its body and its `Mountaya-Signature` header, in the snippet
 * that verifies it at a stated instant.
 */
declare const recordedBody: string;
declare const recordedSignature: string;

/** The reader's own fetch, typed by the option that accepts it. */
declare const myInstrumentedFetch: NonNullable<ReadmeOptions["fetch"]>;

/**
 * The reader's own UI, in the error-handling snippet: a notice stating a refusal about the
 * agreement.
 */
declare const showAgreementNotice: (error: import("@mountaya/client").MountayaApiError) => void;
