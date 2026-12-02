// GENERATED FILE. DO NOT EDIT.
//
// The event each public webhook event type is delivered as, generated from the
// mountaya/schemas contract (sdk/model.json, `rest.webhooks`) by
// scripts/generate/generate-webhook-events.mjs.
//
// Edit the contract in mountaya/schemas, not this file.

import type { components } from "../../rest/schema.gen.js";

/** The schemas the Map Studio contract declares, by the name the contract gives each. */
type Schemas = components["schemas"];

/** What every webhook event carries beside its `type` and its `data`. */
type Envelope = Omit<Schemas["WebhookEvent"], "data" | "type">;

/**
 * WebhookEventsByType is the event each public webhook event type is delivered as: its `type`,
 * the object it carries at `data.object`, and at `data.previous_attributes` the former value of
 * each field the change moved, which a type that names no such field never carries.
 */
export interface WebhookEventsByType {
  /** A collection was created. */
  "collection.created": Envelope & {
    type: "collection.created";
    data: {
      object: Schemas["CollectionEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A collection was deleted. */
  "collection.deleted": Envelope & {
    type: "collection.deleted";
    data: {
      object: Schemas["CollectionEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An itinerary was added to a collection. */
  "collection.itinerary.added": Envelope & {
    type: "collection.itinerary.added";
    data: {
      object: Schemas["CollectionItineraryEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An itinerary moved within a collection. */
  "collection.itinerary.moved": Envelope & {
    type: "collection.itinerary.moved";
    data: {
      object: Schemas["CollectionItineraryEventObject"];
      previous_attributes?:
        | {
            position?: Schemas["CollectionItineraryEventObject"]["position"] | undefined;
          }
        | undefined;
    };
  };
  /** An itinerary left a collection. */
  "collection.itinerary.removed": Envelope & {
    type: "collection.itinerary.removed";
    data: {
      object: Schemas["CollectionItineraryEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A collection's share link was created. */
  "collection.share_link.created": Envelope & {
    type: "collection.share_link.created";
    data: {
      object: Schemas["CollectionShareLinkEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A collection's share link was removed. */
  "collection.share_link.deleted": Envelope & {
    type: "collection.share_link.deleted";
    data: {
      object: Schemas["CollectionShareLinkEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A collection's share link was rotated. */
  "collection.share_link.rotated": Envelope & {
    type: "collection.share_link.rotated";
    data: {
      object: Schemas["CollectionShareLinkEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A collection's name, description or privacy changed. */
  "collection.updated": Envelope & {
    type: "collection.updated";
    data: {
      object: Schemas["CollectionEventObject"];
      previous_attributes?:
        | {
            name?: Schemas["CollectionEventObject"]["name"] | undefined;
            description?: Schemas["CollectionEventObject"]["description"] | undefined;
            is_private?: Schemas["CollectionEventObject"]["is_private"] | undefined;
          }
        | undefined;
    };
  };
  /** A zone was added to a collection. */
  "collection.zone.added": Envelope & {
    type: "collection.zone.added";
    data: {
      object: Schemas["CollectionZoneEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A zone left a collection. */
  "collection.zone.removed": Envelope & {
    type: "collection.zone.removed";
    data: {
      object: Schemas["CollectionZoneEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An itinerary was created. */
  "itinerary.created": Envelope & {
    type: "itinerary.created";
    data: {
      object: Schemas["ItineraryEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An itinerary was deleted. */
  "itinerary.deleted": Envelope & {
    type: "itinerary.deleted";
    data: {
      object: Schemas["ItineraryEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An itinerary was published. */
  "itinerary.published": Envelope & {
    type: "itinerary.published";
    data: {
      object: Schemas["ItineraryEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A segment's mode changed. */
  "itinerary.segment.converted": Envelope & {
    type: "itinerary.segment.converted";
    data: {
      object: Schemas["ItinerarySegmentEventObject"];
      previous_attributes?:
        | {
            mode?: Schemas["ItinerarySegmentEventObject"]["mode"] | undefined;
          }
        | undefined;
    };
  };
  /** A segment was added to an itinerary. */
  "itinerary.segment.created": Envelope & {
    type: "itinerary.segment.created";
    data: {
      object: Schemas["ItinerarySegmentEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A segment was removed from an itinerary. */
  "itinerary.segment.deleted": Envelope & {
    type: "itinerary.segment.deleted";
    data: {
      object: Schemas["ItinerarySegmentEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A segment absorbed the one after it. */
  "itinerary.segment.merged": Envelope & {
    type: "itinerary.segment.merged";
    data: {
      object: Schemas["ItinerarySegmentEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A segment was cut in two. */
  "itinerary.segment.split": Envelope & {
    type: "itinerary.segment.split";
    data: {
      object: Schemas["ItinerarySegmentEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A segment changed. */
  "itinerary.segment.updated": Envelope & {
    type: "itinerary.segment.updated";
    data: {
      object: Schemas["ItinerarySegmentEventObject"];
      previous_attributes?:
        | {
            name?: Schemas["ItinerarySegmentEventObject"]["name"] | undefined;
          }
        | undefined;
    };
  };
  /** A segment group was created. */
  "itinerary.segment_group.created": Envelope & {
    type: "itinerary.segment_group.created";
    data: {
      object: Schemas["ItinerarySegmentGroupEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A segment group was dissolved. */
  "itinerary.segment_group.deleted": Envelope & {
    type: "itinerary.segment_group.deleted";
    data: {
      object: Schemas["ItinerarySegmentGroupEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A segment group changed. */
  "itinerary.segment_group.updated": Envelope & {
    type: "itinerary.segment_group.updated";
    data: {
      object: Schemas["ItinerarySegmentGroupEventObject"];
      previous_attributes?:
        | {
            name?: Schemas["ItinerarySegmentGroupEventObject"]["name"] | undefined;
            color?: Schemas["ItinerarySegmentGroupEventObject"]["color"] | undefined;
          }
        | undefined;
    };
  };
  /** An itinerary's share link was created. */
  "itinerary.share_link.created": Envelope & {
    type: "itinerary.share_link.created";
    data: {
      object: Schemas["ItineraryShareLinkEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An itinerary's share link was removed. */
  "itinerary.share_link.deleted": Envelope & {
    type: "itinerary.share_link.deleted";
    data: {
      object: Schemas["ItineraryShareLinkEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An itinerary's share link was rotated. */
  "itinerary.share_link.rotated": Envelope & {
    type: "itinerary.share_link.rotated";
    data: {
      object: Schemas["ItineraryShareLinkEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An itinerary was taken down. */
  "itinerary.unpublished": Envelope & {
    type: "itinerary.unpublished";
    data: {
      object: Schemas["ItineraryEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An itinerary's name, description or privacy changed. */
  "itinerary.updated": Envelope & {
    type: "itinerary.updated";
    data: {
      object: Schemas["ItineraryEventObject"];
      previous_attributes?:
        | {
            name?: Schemas["ItineraryEventObject"]["name"] | undefined;
            description?: Schemas["ItineraryEventObject"]["description"] | undefined;
            is_private?: Schemas["ItineraryEventObject"]["is_private"] | undefined;
          }
        | undefined;
    };
  };
  /** A waypoint was added to an itinerary. */
  "itinerary.waypoint.created": Envelope & {
    type: "itinerary.waypoint.created";
    data: {
      object: Schemas["ItineraryWaypointEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A waypoint was removed from an itinerary. */
  "itinerary.waypoint.deleted": Envelope & {
    type: "itinerary.waypoint.deleted";
    data: {
      object: Schemas["ItineraryWaypointEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A waypoint changed. */
  "itinerary.waypoint.updated": Envelope & {
    type: "itinerary.waypoint.updated";
    data: {
      object: Schemas["ItineraryWaypointEventObject"];
      previous_attributes?:
        | {
            name?: Schemas["ItineraryWaypointEventObject"]["name"] | undefined;
            mode?: Schemas["ItineraryWaypointEventObject"]["mode"] | undefined;
          }
        | undefined;
    };
  };
  /** An AI provider was configured. */
  "organization.ai_provider_config.created": Envelope & {
    type: "organization.ai_provider_config.created";
    data: {
      object: Schemas["AiProviderConfigEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An AI provider configuration was deleted. */
  "organization.ai_provider_config.deleted": Envelope & {
    type: "organization.ai_provider_config.deleted";
    data: {
      object: Schemas["AiProviderConfigEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An AI provider configuration changed. */
  "organization.ai_provider_config.updated": Envelope & {
    type: "organization.ai_provider_config.updated";
    data: {
      object: Schemas["AiProviderConfigEventObject"];
      previous_attributes?:
        | {
            model?: Schemas["AiProviderConfigEventObject"]["model"] | undefined;
            credential_hint?: Schemas["AiProviderConfigEventObject"]["credential_hint"] | undefined;
          }
        | undefined;
    };
  };
  /** An organization's billing information changed. */
  "organization.billing.info.updated": Envelope & {
    type: "organization.billing.info.updated";
    data: {
      object: Schemas["BillingInfoEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An invoice was paid. */
  "organization.billing.invoice.paid": Envelope & {
    type: "organization.billing.invoice.paid";
    data: {
      object: Schemas["InvoiceEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An invoice's payment needs the payer's action. */
  "organization.billing.invoice.payment_action_required": Envelope & {
    type: "organization.billing.invoice.payment_action_required";
    data: {
      object: Schemas["InvoiceEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An invoice's payment failed. */
  "organization.billing.invoice.payment_failed": Envelope & {
    type: "organization.billing.invoice.payment_failed";
    data: {
      object: Schemas["InvoiceEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A payment method was saved. */
  "organization.billing.payment_method.attached": Envelope & {
    type: "organization.billing.payment_method.attached";
    data: {
      object: Schemas["PaymentMethodEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A payment method was removed. */
  "organization.billing.payment_method.detached": Envelope & {
    type: "organization.billing.payment_method.detached";
    data: {
      object: Schemas["PaymentMethodEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A payment method became, or stopped being, the default. */
  "organization.billing.payment_method.updated": Envelope & {
    type: "organization.billing.payment_method.updated";
    data: {
      object: Schemas["PaymentMethodEventObject"];
      previous_attributes?:
        | {
            is_default?: Schemas["PaymentMethodEventObject"]["is_default"] | undefined;
          }
        | undefined;
    };
  };
  /** A Data API subscription ended. */
  "organization.billing.subscription.canceled": Envelope & {
    type: "organization.billing.subscription.canceled";
    data: {
      object: Schemas["OrganizationSubscriptionEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A Data API subscription was opened. */
  "organization.billing.subscription.created": Envelope & {
    type: "organization.billing.subscription.created";
    data: {
      object: Schemas["OrganizationSubscriptionEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A Data API subscription was paused. */
  "organization.billing.subscription.paused": Envelope & {
    type: "organization.billing.subscription.paused";
    data: {
      object: Schemas["OrganizationSubscriptionEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A Data API subscription was resumed. */
  "organization.billing.subscription.resumed": Envelope & {
    type: "organization.billing.subscription.resumed";
    data: {
      object: Schemas["OrganizationSubscriptionEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A Data API subscription changed. */
  "organization.billing.subscription.updated": Envelope & {
    type: "organization.billing.subscription.updated";
    data: {
      object: Schemas["OrganizationSubscriptionEventObject"];
      previous_attributes?:
        | {
            status?: Schemas["OrganizationSubscriptionEventObject"]["status"] | undefined;
            cancel_at_period_end?: Schemas["OrganizationSubscriptionEventObject"]["cancel_at_period_end"] | undefined;
            current_period_end_at?: Schemas["OrganizationSubscriptionEventObject"]["current_period_end_at"] | undefined;
          }
        | undefined;
    };
  };
  /** An organization was created. */
  "organization.created": Envelope & {
    type: "organization.created";
    data: {
      object: Schemas["OrganizationEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** What an organization holds changed. */
  "organization.entitlements.updated": Envelope & {
    type: "organization.entitlements.updated";
    data: {
      object: Schemas["OrganizationEntitlementsEventObject"];
      previous_attributes?:
        | {
            capabilities?: Schemas["OrganizationEntitlementsEventObject"]["capabilities"] | undefined;
            studio_entitlements?: Schemas["OrganizationEntitlementsEventObject"]["studio_entitlements"] | undefined;
          }
        | undefined;
    };
  };
  /** An invitation was accepted. */
  "organization.invitation.accepted": Envelope & {
    type: "organization.invitation.accepted";
    data: {
      object: Schemas["OrganizationInvitationEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** Somebody was invited to an organization. */
  "organization.invitation.created": Envelope & {
    type: "organization.invitation.created";
    data: {
      object: Schemas["OrganizationInvitationEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An invitation was declined. */
  "organization.invitation.declined": Envelope & {
    type: "organization.invitation.declined";
    data: {
      object: Schemas["OrganizationInvitationEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An invitation was superseded. */
  "organization.invitation.deleted": Envelope & {
    type: "organization.invitation.deleted";
    data: {
      object: Schemas["OrganizationInvitationEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An invitation lapsed unanswered. */
  "organization.invitation.expired": Envelope & {
    type: "organization.invitation.expired";
    data: {
      object: Schemas["OrganizationInvitationEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An invitation was withdrawn. */
  "organization.invitation.revoked": Envelope & {
    type: "organization.invitation.revoked";
    data: {
      object: Schemas["OrganizationInvitationEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** Somebody joined an organization. */
  "organization.member.created": Envelope & {
    type: "organization.member.created";
    data: {
      object: Schemas["OrganizationMemberEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A member left an organization or was removed from it. */
  "organization.member.deleted": Envelope & {
    type: "organization.member.deleted";
    data: {
      object: Schemas["OrganizationMemberEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A member's role changed. */
  "organization.member.updated": Envelope & {
    type: "organization.member.updated";
    data: {
      object: Schemas["OrganizationMemberEventObject"];
      previous_attributes?:
        | {
            role?: Schemas["OrganizationMemberEventObject"]["role"] | undefined;
          }
        | undefined;
    };
  };
  /** A publishable key was created. */
  "organization.publishable_key.created": Envelope & {
    type: "organization.publishable_key.created";
    data: {
      object: Schemas["PublishableKeyEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A publishable key was revoked. */
  "organization.publishable_key.revoked": Envelope & {
    type: "organization.publishable_key.revoked";
    data: {
      object: Schemas["PublishableKeyEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A publishable key's name or scopes changed. */
  "organization.publishable_key.updated": Envelope & {
    type: "organization.publishable_key.updated";
    data: {
      object: Schemas["PublishableKeyEventObject"];
      previous_attributes?:
        | {
            name?: Schemas["PublishableKeyEventObject"]["name"] | undefined;
            scopes?: Schemas["PublishableKeyEventObject"]["scopes"] | undefined;
          }
        | undefined;
    };
  };
  /** A secret key was created. */
  "organization.secret_key.created": Envelope & {
    type: "organization.secret_key.created";
    data: {
      object: Schemas["SecretKeyEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A secret key was revoked. */
  "organization.secret_key.revoked": Envelope & {
    type: "organization.secret_key.revoked";
    data: {
      object: Schemas["SecretKeyEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A secret key was renamed. */
  "organization.secret_key.updated": Envelope & {
    type: "organization.secret_key.updated";
    data: {
      object: Schemas["SecretKeyEventObject"];
      previous_attributes?:
        | {
            name?: Schemas["SecretKeyEventObject"]["name"] | undefined;
          }
        | undefined;
    };
  };
  /** An organization's Map Publishing settings changed. */
  "organization.settings.updated": Envelope & {
    type: "organization.settings.updated";
    data: {
      object: Schemas["OrganizationSettingsEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** An organization's name changed. */
  "organization.updated": Envelope & {
    type: "organization.updated";
    data: {
      object: Schemas["OrganizationEventObject"];
      previous_attributes?:
        | {
            name?: Schemas["OrganizationEventObject"]["name"] | undefined;
          }
        | undefined;
    };
  };
  /** A webhook endpoint was created. */
  "organization.webhook_endpoint.created": Envelope & {
    type: "organization.webhook_endpoint.created";
    data: {
      object: Schemas["WebhookEndpointEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A webhook endpoint was deleted. */
  "organization.webhook_endpoint.deleted": Envelope & {
    type: "organization.webhook_endpoint.deleted";
    data: {
      object: Schemas["WebhookEndpointEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A webhook endpoint was disabled. */
  "organization.webhook_endpoint.disabled": Envelope & {
    type: "organization.webhook_endpoint.disabled";
    data: {
      object: Schemas["WebhookEndpointEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A webhook endpoint was enabled. */
  "organization.webhook_endpoint.enabled": Envelope & {
    type: "organization.webhook_endpoint.enabled";
    data: {
      object: Schemas["WebhookEndpointEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A webhook endpoint has failed for 24 hours. */
  "organization.webhook_endpoint.failing": Envelope & {
    type: "organization.webhook_endpoint.failing";
    data: {
      object: Schemas["WebhookEndpointEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A webhook endpoint reported failing succeeded again. */
  "organization.webhook_endpoint.recovered": Envelope & {
    type: "organization.webhook_endpoint.recovered";
    data: {
      object: Schemas["WebhookEndpointEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A webhook endpoint's secret was rotated. */
  "organization.webhook_endpoint.secret_rotated": Envelope & {
    type: "organization.webhook_endpoint.secret_rotated";
    data: {
      object: Schemas["WebhookEndpointEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A webhook endpoint changed. */
  "organization.webhook_endpoint.updated": Envelope & {
    type: "organization.webhook_endpoint.updated";
    data: {
      object: Schemas["WebhookEndpointEventObject"];
      previous_attributes?:
        | {
            host?: Schemas["WebhookEndpointEventObject"]["host"] | undefined;
          }
        | undefined;
    };
  };
  /** A zone was created. */
  "zone.created": Envelope & {
    type: "zone.created";
    data: {
      object: Schemas["ZoneEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A zone was deleted. */
  "zone.deleted": Envelope & {
    type: "zone.deleted";
    data: {
      object: Schemas["ZoneEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A zone was published. */
  "zone.published": Envelope & {
    type: "zone.published";
    data: {
      object: Schemas["ZoneEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A zone was taken down. */
  "zone.unpublished": Envelope & {
    type: "zone.unpublished";
    data: {
      object: Schemas["ZoneEventObject"];
      previous_attributes?: undefined;
    };
  };
  /** A zone changed. */
  "zone.updated": Envelope & {
    type: "zone.updated";
    data: {
      object: Schemas["ZoneEventObject"];
      previous_attributes?:
        | {
            name?: Schemas["ZoneEventObject"]["name"] | undefined;
            description?: Schemas["ZoneEventObject"]["description"] | undefined;
            level?: Schemas["ZoneEventObject"]["level"] | undefined;
            mode?: Schemas["ZoneEventObject"]["mode"] | undefined;
            is_private?: Schemas["ZoneEventObject"]["is_private"] | undefined;
            start_at?: Schemas["ZoneEventObject"]["start_at"] | undefined;
            end_at?: Schemas["ZoneEventObject"]["end_at"] | undefined;
          }
        | undefined;
    };
  };
}
