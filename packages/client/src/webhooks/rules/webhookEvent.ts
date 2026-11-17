/**
 * The webhook event a delivery carries, typed by its `type`.
 *
 * The contract describes the envelope once, as `WebhookEvent`, whose `type` is any public type and
 * whose `data.object` is any kind of object. Which object a type carries, and which fields its
 * previous attributes can hold, is stated per type in the contract's `webhooks`, and
 * `webhookEvents.gen.ts` restates it as one member per type. The union below is those members, so
 * comparing `type` with one type narrows `data` to what that type carries.
 */

import type { WebhookEventType } from "../../rest/schema.gen.js";
import type { WebhookEventsByType } from "./webhookEvents.gen.js";

/**
 * WebhookEvent is a webhook event as Mountaya delivers it to an endpoint, typed by its `type`:
 * comparing `type` with one of the public types narrows `data.object` to the object that type
 * carries and `data.previous_attributes` to the fields its change can move.
 *
 * Name one type, `WebhookEvent<"organization.member.updated">`, for the event of that type alone,
 * and several for their union. With no argument it is every public type's event, which is what
 * {@link constructWebhookEvent} answers.
 *
 * Every event is the contract's envelope, so a value of this type is also a
 * `RestSchema.components["schemas"]["WebhookEvent"]`, the shape `getOrganizationWebhookEvents`
 * lists, where `type` and `data` are not tied together.
 *
 * @example
 * ```ts
 * declare const event: WebhookEvent;
 *
 * if (event.type === "organization.member.updated") {
 *   // The member's role now, and the role it held before the change.
 *   console.log(event.data.object.role, event.data.previous_attributes?.role);
 * }
 * ```
 */
export type WebhookEvent<Type extends WebhookEventType = WebhookEventType> =
  WebhookEventsByType[Type];
