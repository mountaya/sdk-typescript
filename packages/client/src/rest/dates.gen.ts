// GENERATED FILE. DO NOT EDIT.
//
// The instants each schema on the public 'api' surface declares, generated from
// the mountaya/schemas contract (openapi/api.yaml): every property typed
// `format: date-time`, which the types beside this file declare as a Date. A response
// decodes a string to a Date only where one of these masks names it, so a field's type and
// its decoded value come from one declaration.
//
// Edit the spec in mountaya/schemas, not this file.

/** The instants in `AgentRun`. */
export const agentRunDates = { created_at: true } as const;

/** The instants in `CollabCollectionChangedEvent`. */
export const collabCollectionChangedEventDates = { occurred_at: true } as const;

/** The instants in `CollabItineraryChangedEvent`. */
export const collabItineraryChangedEventDates = { occurred_at: true } as const;

/** The instants in `CollabMember`. */
export const collabMemberDates = { connected_at: true } as const;

/** The instants in `CollabPresenceJoinEvent`. */
export const collabPresenceJoinEventDates = { connected_at: true } as const;

/** The instants in `CollabPresenceSnapshotEvent`. */
export const collabPresenceSnapshotEventDates = { members: [collabMemberDates] } as const;

/** The instants in `CollabSegmentChangedEvent`. */
export const collabSegmentChangedEventDates = { occurred_at: true } as const;

/** The instants in `CollabStreamEvent`. */
export const collabStreamEventDates = { connected_at: true, members: [collabMemberDates], occurred_at: true } as const;

/** The instants in `CollabWaypointChangedEvent`. */
export const collabWaypointChangedEventDates = { occurred_at: true } as const;

/** The instants in `CollabZoneChangedEvent`. */
export const collabZoneChangedEventDates = { occurred_at: true } as const;

/** The instants in `Collection`. */
export const collectionDates = { created_at: true, updated_at: true } as const;

/** The instants in `CollectionEventObject`. */
export const collectionEventObjectDates = { created_at: true, updated_at: true } as const;

/** The instants in `CollectionShareLinkEventObject`. */
export const collectionShareLinkEventObjectDates = { created_at: true } as const;

/** The instants in `Invoice`. */
export const invoiceDates = { created_at: true } as const;

/** The instants in `InvoiceEventObject`. */
export const invoiceEventObjectDates = { created_at: true } as const;

/** The instants in `Itinerary`. */
export const itineraryDates = { created_at: true, updated_at: true } as const;

/** The instants in `ItineraryEventObject`. */
export const itineraryEventObjectDates = { created_at: true, updated_at: true } as const;

/** The instants in `ItinerarySegment`. */
export const itinerarySegmentDates = { created_at: true, start_at: true } as const;

/** The instants in `ItinerarySegmentEventObject`. */
export const itinerarySegmentEventObjectDates = { created_at: true } as const;

/** The instants in `ItinerarySegmentGroup`. */
export const itinerarySegmentGroupDates = { created_at: true } as const;

/** The instants in `ItinerarySegmentGroupEventObject`. */
export const itinerarySegmentGroupEventObjectDates = { created_at: true } as const;

/** The instants in `ItineraryShareLinkEventObject`. */
export const itineraryShareLinkEventObjectDates = { created_at: true } as const;

/** The instants in `WaypointTiming`. */
export const waypointTimingDates = { cutoff_at: true } as const;

/** The instants in `ItineraryWaypoint`. */
export const itineraryWaypointDates = { created_at: true, timing: waypointTimingDates } as const;

/** The instants in `ItineraryWaypointEventObject`. */
export const itineraryWaypointEventObjectDates = { created_at: true } as const;

/** The instants in `ItineraryWithDetails`. */
export const itineraryWithDetailsDates = { created_at: true, groups: [itinerarySegmentGroupDates], published_at: true, segments: [itinerarySegmentDates], updated_at: true, waypoints: [itineraryWaypointDates] } as const;

/** The instants in `Membership`. */
export const membershipDates = { joined_at: true } as const;

/** The instants in `Organization`. */
export const organizationDates = { created_at: true, updated_at: true } as const;

/** The instants in `OrganizationEventObject`. */
export const organizationEventObjectDates = { created_at: true, updated_at: true } as const;

/** The instants in `OrganizationInvitation`. */
export const organizationInvitationDates = { created_at: true, expires_at: true } as const;

/** The instants in `OrganizationInvitationEventObject`. */
export const organizationInvitationEventObjectDates = { created_at: true, expires_at: true } as const;

/** The instants in `OrganizationMember`. */
export const organizationMemberDates = { joined_at: true } as const;

/** The instants in `OrganizationMemberEventObject`. */
export const organizationMemberEventObjectDates = { joined_at: true } as const;

/** The instants in `SubscriptionDiscount`. */
export const subscriptionDiscountDates = { ends_at: true } as const;

/** The instants in `OrganizationSubscription`. */
export const organizationSubscriptionDates = { current_period_end_at: true, discount: subscriptionDiscountDates, ended_at: true } as const;

/** The instants in `OrganizationSubscriptionEventObject`. */
export const organizationSubscriptionEventObjectDates = { current_period_end_at: true } as const;

/** The instants in `OrganizationSubscriptionSummary`. */
export const organizationSubscriptionSummaryDates = { api: organizationSubscriptionDates } as const;

/** The instants in `PublishableKey`. */
export const publishableKeyDates = { created_at: true, last_used_at: true, revoked_at: true } as const;

/** The instants in `PublishableKeyEventObject`. */
export const publishableKeyEventObjectDates = { created_at: true, revoked_at: true } as const;

/** The instants in `SecretKeyEventObject`. */
export const secretKeyEventObjectDates = { created_at: true, revoked_at: true } as const;

/** The instants in `SegmentCreateParams`. */
export const segmentCreateParamsDates = { start_at: true } as const;

/** The instants in `SegmentUpdateParams`. */
export const segmentUpdateParamsDates = { start_at: true } as const;

/** The instants in `Session`. */
export const sessionDates = { expires_at: true } as const;

/** The instants in `ShareLink`. */
export const shareLinkDates = { created_at: true } as const;

/** The instants in `UserInvitation`. */
export const userInvitationDates = { created_at: true, expires_at: true } as const;

/** The instants in `WaypointCreateParams`. */
export const waypointCreateParamsDates = { timing: waypointTimingDates } as const;

/** The instants in `WaypointUpdateParams`. */
export const waypointUpdateParamsDates = { timing: waypointTimingDates } as const;

/** The instants in `WebhookDelivery`. */
export const webhookDeliveryDates = { created_at: true, last_attempt_at: true, next_attempt_at: true } as const;

/** The instants in `WebhookDeliveryAttempt`. */
export const webhookDeliveryAttemptDates = { attempted_at: true, scheduled_at: true } as const;

/** The instants in `WebhookDeliveryCreateParams`. */
export const webhookDeliveryCreateParamsDates = { since: true } as const;

/** The instants in `WebhookDeliveryTrigger`. */
export const webhookDeliveryTriggerDates = { created_at: true, since: true } as const;

/** The instants in `WebhookDeliveryWithAttempts`. */
export const webhookDeliveryWithAttemptsDates = { attempts: [webhookDeliveryAttemptDates], created_at: true, last_attempt_at: true, next_attempt_at: true } as const;

/** The instants in `WebhookEndpoint`. */
export const webhookEndpointDates = { created_at: true, disabled_at: true, failing_since: true, updated_at: true } as const;

/** The instants in `WebhookEndpointEventObject`. */
export const webhookEndpointEventObjectDates = { created_at: true, failing_since: true, updated_at: true } as const;

/** The instants in `WebhookEndpointWithSecret`. */
export const webhookEndpointWithSecretDates = webhookEndpointDates;

/** The instants in `WebhookEventObject`. */
export const webhookEventObjectDates = { created_at: true, current_period_end_at: true, end_at: true, expires_at: true, failing_since: true, joined_at: true, revoked_at: true, start_at: true, updated_at: true } as const;

/** The instants in `WebhookEventData`. */
export const webhookEventDataDates = { object: webhookEventObjectDates } as const;

/** The instants in `WebhookEvent`. */
export const webhookEventDates = { created_at: true, data: webhookEventDataDates } as const;

/** The instants in `WebhookEventWithDeliveries`. */
export const webhookEventWithDeliveriesDates = { created_at: true, data: webhookEventDataDates, deliveries: [webhookDeliveryDates] } as const;

/** The instants in `WebhookHealthDestination`. */
export const webhookHealthDestinationDates = { failing_since: true, last_success_at: true } as const;

/** The instants in `WebhookHealthPoint`. */
export const webhookHealthPointDates = { start_at: true } as const;

/** The instants in `WebhookHealth`. */
export const webhookHealthDates = { destinations: [webhookHealthDestinationDates], end_at: true, series: [webhookHealthPointDates], start_at: true } as const;

/** The instants in `Zone`. */
export const zoneDates = { created_at: true, end_at: true, published_at: true, start_at: true, updated_at: true } as const;

/** The instants in `ZoneCreateParams`. */
export const zoneCreateParamsDates = { end_at: true, start_at: true } as const;

/** The instants in `ZoneEventObject`. */
export const zoneEventObjectDates = { created_at: true, end_at: true, start_at: true, updated_at: true } as const;

/** The instants in `ZoneUpdateParams`. */
export const zoneUpdateParamsDates = { end_at: true, start_at: true } as const;

/** The instants in each `CollabStreamEvent` event, by the `type` that names it. */
export const collabStreamEventDatesByType = { "collection.changed": collabCollectionChangedEventDates, "itinerary.changed": collabItineraryChangedEventDates, "presence.join": collabPresenceJoinEventDates, "presence.snapshot": collabPresenceSnapshotEventDates, "segment.changed": collabSegmentChangedEventDates, "waypoint.changed": collabWaypointChangedEventDates, "zone.changed": collabZoneChangedEventDates } as const;

/**
 * The instants in each schema that declares one, by the name the contract gives the schema.
 * Each value is that schema's mask above, the same object and never a copy. A schema with no
 * entry declares no instant, so nothing in its JSON decodes to a Date.
 */
export const restSchemaDates = { AgentRun: agentRunDates, CollabCollectionChangedEvent: collabCollectionChangedEventDates, CollabItineraryChangedEvent: collabItineraryChangedEventDates, CollabMember: collabMemberDates, CollabPresenceJoinEvent: collabPresenceJoinEventDates, CollabPresenceSnapshotEvent: collabPresenceSnapshotEventDates, CollabSegmentChangedEvent: collabSegmentChangedEventDates, CollabStreamEvent: collabStreamEventDates, CollabWaypointChangedEvent: collabWaypointChangedEventDates, CollabZoneChangedEvent: collabZoneChangedEventDates, Collection: collectionDates, CollectionEventObject: collectionEventObjectDates, CollectionShareLinkEventObject: collectionShareLinkEventObjectDates, Invoice: invoiceDates, InvoiceEventObject: invoiceEventObjectDates, Itinerary: itineraryDates, ItineraryEventObject: itineraryEventObjectDates, ItinerarySegment: itinerarySegmentDates, ItinerarySegmentEventObject: itinerarySegmentEventObjectDates, ItinerarySegmentGroup: itinerarySegmentGroupDates, ItinerarySegmentGroupEventObject: itinerarySegmentGroupEventObjectDates, ItineraryShareLinkEventObject: itineraryShareLinkEventObjectDates, ItineraryWaypoint: itineraryWaypointDates, ItineraryWaypointEventObject: itineraryWaypointEventObjectDates, ItineraryWithDetails: itineraryWithDetailsDates, Membership: membershipDates, Organization: organizationDates, OrganizationEventObject: organizationEventObjectDates, OrganizationInvitation: organizationInvitationDates, OrganizationInvitationEventObject: organizationInvitationEventObjectDates, OrganizationMember: organizationMemberDates, OrganizationMemberEventObject: organizationMemberEventObjectDates, OrganizationSubscription: organizationSubscriptionDates, OrganizationSubscriptionEventObject: organizationSubscriptionEventObjectDates, OrganizationSubscriptionSummary: organizationSubscriptionSummaryDates, PublishableKey: publishableKeyDates, PublishableKeyEventObject: publishableKeyEventObjectDates, SecretKeyEventObject: secretKeyEventObjectDates, SegmentCreateParams: segmentCreateParamsDates, SegmentUpdateParams: segmentUpdateParamsDates, Session: sessionDates, ShareLink: shareLinkDates, SubscriptionDiscount: subscriptionDiscountDates, UserInvitation: userInvitationDates, WaypointCreateParams: waypointCreateParamsDates, WaypointTiming: waypointTimingDates, WaypointUpdateParams: waypointUpdateParamsDates, WebhookDelivery: webhookDeliveryDates, WebhookDeliveryAttempt: webhookDeliveryAttemptDates, WebhookDeliveryCreateParams: webhookDeliveryCreateParamsDates, WebhookDeliveryTrigger: webhookDeliveryTriggerDates, WebhookDeliveryWithAttempts: webhookDeliveryWithAttemptsDates, WebhookEndpoint: webhookEndpointDates, WebhookEndpointEventObject: webhookEndpointEventObjectDates, WebhookEndpointWithSecret: webhookEndpointWithSecretDates, WebhookEvent: webhookEventDates, WebhookEventData: webhookEventDataDates, WebhookEventObject: webhookEventObjectDates, WebhookEventWithDeliveries: webhookEventWithDeliveriesDates, WebhookHealth: webhookHealthDates, WebhookHealthDestination: webhookHealthDestinationDates, WebhookHealthPoint: webhookHealthPointDates, Zone: zoneDates, ZoneCreateParams: zoneCreateParamsDates, ZoneEventObject: zoneEventObjectDates, ZoneUpdateParams: zoneUpdateParamsDates } as const;
