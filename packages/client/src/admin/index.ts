/**
 * The admin unit of `@mountaya/client`: what only a server that manages an organization, mints
 * session tokens or receives webhooks needs, apart from the client an application draws a map,
 * edits an itinerary or reads the Data API with.
 *
 * ```ts
 * import { Mountaya } from "@mountaya/client";
 * import { MountayaAdmin } from "@mountaya/client/admin";
 *
 * const mountaya = new Mountaya({ credential: { publishableKey: "pk_…", sessionToken } });
 *
 * // A method resolves to the response envelope: the payload is at `data`.
 * const { data: keys } = await new MountayaAdmin(mountaya).keys.getOrganizationPublishableKeys({
 *   organization_id,
 * });
 * ```
 *
 * It holds the operations of the contract's `admin` group (billing, organizations, webhooks, the
 * acting user's own memberships and preferences, keys, invitations, members, and minting a session
 * token), the schemas only those and the webhook events reach, and webhook receiving. Which unit an
 * operation or a schema belongs to is the contract's to say, so every language's client divides
 * the same way.
 *
 * It takes the client the core builds, of `@mountaya/client` or of `@mountaya/client/browser`,
 * and calls through that client's transport: the credential, the retries and the error classes
 * are the core's. A browser bundle imports it beside the browser entry, and the secret key stays
 * out of it as it does there.
 */

// The admin unit's operations as free functions, each taking the transport first, as `rest` of
// the default entry holds the core's.
export * as rest from "../rest/adminOperations.gen.js";
// Every schema only the admin unit's operations and webhook events reach, under the contract's
// name, so a caller names what one of them hands it without reaching through a namespace.
export type * from "../rest/adminResources.gen.js";
// A webhook delivery, verified and read as the event it carries, typed by its `type`. The
// verification takes an endpoint's signing secret, so it runs where a delivery arrives, on a
// server. `WebhookEvent` shadows the contract's envelope of the same name, which ties no `type` to
// its `data`; `RestSchema` of the default entry keeps the envelope.
export {
  type ConstructWebhookEventOptions,
  constructWebhookEvent,
  MountayaWebhookSignatureError,
  type WebhookSignatureFailure,
} from "../webhooks/rules/constructWebhookEvent.js";
export type { WebhookEvent } from "../webhooks/rules/webhookEvent.js";
export { MountayaAdmin } from "./rules/mountayaAdmin.js";
