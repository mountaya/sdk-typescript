// GENERATED FILE. DO NOT EDIT.
//
// The members a value of each Map Studio API schema, and the answer of each of its operations,
// reads null where it leaves them out, generated from the mountaya/schemas contract
// (sdk/model.json, `rest`) by scripts/generate/generate-null-masks.mjs: every member a schema types
// required whose value may be null, which the types beside this file declare as `T | null`.
//
// Edit the contract in mountaya/schemas, not this file.

import type { NullableMask } from "./nullMask.js";

/** The members of `Locales` that read null where a value leaves them out. */
export const localesNulls = { de: true, en: true, es: true, fr: true, it: true, ja: true, zh: true } as const;

/** The members of `Activity` that read null where a value leaves them out. */
export const activityNulls = { locales: localesNulls } as const;

/** The members of `AiProviderConfig` that read null where a value leaves them out. */
export const aiProviderConfigNulls = { base_url: true } as const;

/** The members of `BillingPricing` that read null where a value leaves them out. */
export const billingPricingNulls = { unit_amount: true } as const;

/** The members of `BillingProduct` that read null where a value leaves them out. */
export const billingProductNulls = { prices: [billingPricingNulls] } as const;

/** The members of `CategoryActivities` that read null where a value leaves them out. */
export const categoryActivitiesNulls = { children: [activityNulls], locales: localesNulls } as const;

/** The members of `TileLegend` that read null where a value leaves them out. */
export const tileLegendNulls = { locales: localesNulls } as const;

/** The members of `TileLayer` that read null where a value leaves them out. */
export const tileLayerNulls = { layout: true, legend: tileLegendNulls, paint: true } as const;

/** The members of `TileSource` that read null where a value leaves them out. */
export const tileSourceNulls = { layers: [tileLayerNulls] } as const;

/** The members of `Overlay` that read null where a value leaves them out. */
export const overlayNulls = { locales: localesNulls, sources: [tileSourceNulls] } as const;

/** The members of `CategoryOverlays` that read null where a value leaves them out. */
export const categoryOverlaysNulls = { children: [overlayNulls], locales: localesNulls } as const;

/** The members of `CollabCursorEvent` that read null where a value leaves them out. */
export const collabCursorEventNulls = { position: true } as const;

/** The members of `CollabCursorSignal` that read null where a value leaves them out. */
export const collabCursorSignalNulls = { position: true } as const;

/** The members of `CollabSelectionEvent` that read null where a value leaves them out. */
export const collabSelectionEventNulls = { selection: true } as const;

/** The members of `CollabSelectionSignal` that read null where a value leaves them out. */
export const collabSelectionSignalNulls = { selection: true } as const;

/** The members of `CollabSignalParams` that read null where a value leaves them out. */
export const collabSignalParamsNulls = ["type", { cursor: collabCursorSignalNulls, selection: collabSelectionSignalNulls }] as const;

/** The members of `CollabStreamEvent` that read null where a value leaves them out. */
export const collabStreamEventNulls = ["type", { cursor: collabCursorEventNulls, selection: collabSelectionEventNulls }] as const;

/** The members of `Collection` that read null where a value leaves them out. */
export const collectionNulls = { description: true, organization_id: true, sources: [tileSourceNulls] } as const;

/** The members of `CollectionEventObject` that read null where a value leaves them out. */
export const collectionEventObjectNulls = { description: true } as const;

/** The members of `Itinerary` that read null where a value leaves them out. */
export const itineraryNulls = { ascent: true, description: true, distance: true, organization_id: true } as const;

/** The members of `ItineraryDirectionsStep` that read null where a value leaves them out. */
export const itineraryDirectionsStepNulls = { exit_number: true } as const;

/** The members of `ItineraryEventObject` that read null where a value leaves them out. */
export const itineraryEventObjectNulls = { description: true } as const;

/** The members of `ProposedSegment` that read null where a value leaves them out. */
export const proposedSegmentNulls = { recommendation_reason: true } as const;

/** The members of `ItineraryImportPreview` that read null where a value leaves them out. */
export const itineraryImportPreviewNulls = { segments: [proposedSegmentNulls] } as const;

/** The members of `ItinerarySegment` that read null where a value leaves them out. */
export const itinerarySegmentNulls = { altitude_max: true, altitude_min: true, ascent: true, color: true, descent: true, description: true, distance: true, duration: true, geojson: true, gradient_max: true, gradient_min: true, group_id: true, road_access_info: true, slope_info: true, speed: true, speed_info: true, start_at: true, steps: [true, [itineraryDirectionsStepNulls]], surface_info: true, trail_difficulty_info: true, way_type_info: true } as const;

/** The members of `ItinerarySegmentGroup` that read null where a value leaves them out. */
export const itinerarySegmentGroupNulls = { speed: true } as const;

/** The members of `ItineraryWaypoint` that read null where a value leaves them out. */
export const itineraryWaypointNulls = { color: true, contact: true, description: true, geojson: true, icon: true, media: true, name: true, properties: true, timing: true } as const;

/** The members of `ItineraryWaypointEventObject` that read null where a value leaves them out. */
export const itineraryWaypointEventObjectNulls = { name: true } as const;

/** The members of `ItineraryWithDetails` that read null where a value leaves them out. */
export const itineraryWithDetailsNulls = { ascent: true, description: true, distance: true, groups: [itinerarySegmentGroupNulls], organization_id: true, published_at: true, segments: [itinerarySegmentNulls], waypoints: [itineraryWaypointNulls] } as const;

/** The members of `Terrain` that read null where a value leaves them out. */
export const terrainNulls = { locales: localesNulls } as const;

/** The members of `Layers` that read null where a value leaves them out. */
export const layersNulls = { itineraries: overlayNulls, overlays: [categoryOverlaysNulls], terrains: [terrainNulls], zones: overlayNulls } as const;

/** The members of `PaginationMetadata` that read null where a value leaves them out. */
export const paginationMetadataNulls = { next_cursor: true } as const;

/** The members of `ListMetadata` that read null where a value leaves them out. */
export const listMetadataNulls = { pagination: paginationMetadataNulls } as const;

/** The members of `NotificationPreference` that read null where a value leaves them out. */
export const notificationPreferenceNulls = { locked_reason: true } as const;

/** The members of `NotificationPreferences` that read null where a value leaves them out. */
export const notificationPreferencesNulls = { notifications: [notificationPreferenceNulls] } as const;

/** The members of `SubscriptionDiscount` that read null where a value leaves them out. */
export const subscriptionDiscountNulls = { covers_through: true, ends_at: true } as const;

/** The members of `OrganizationSubscription` that read null where a value leaves them out. */
export const organizationSubscriptionNulls = { discount: subscriptionDiscountNulls, end_reason: true, ended_at: true } as const;

/** The members of `OrganizationSubscriptionSummary` that read null where a value leaves them out. */
export const organizationSubscriptionSummaryNulls = { api: organizationSubscriptionNulls } as const;

/** The members of `Session` that read null where a value leaves them out. */
export const sessionNulls = { user_id: true } as const;

/** The members of `UsageDataPoint` that read null where a value leaves them out. */
export const usageDataPointNulls = { client_version: true } as const;

/** The members of `UsageTilePoint` that read null where a value leaves them out. */
export const usageTilePointNulls = { client_version: true } as const;

/** The members of `WebhookDelivery` that read null where a value leaves them out. */
export const webhookDeliveryNulls = { next_attempt_at: true } as const;

/** The members of `WebhookDeliveryTrigger` that read null where a value leaves them out. */
export const webhookDeliveryTriggerNulls = { delivery_id: true } as const;

/** The members of `WebhookDeliveryWithAttempts` that read null where a value leaves them out. */
export const webhookDeliveryWithAttemptsNulls = { next_attempt_at: true } as const;

/** The members of `WebhookEndpoint` that read null where a value leaves them out. */
export const webhookEndpointNulls = { created_by: true, description: true, disabled_at: true, disabled_reason: true, failing_since: true } as const;

/** The members of `WebhookEndpointEventObject` that read null where a value leaves them out. */
export const webhookEndpointEventObjectNulls = { failing_since: true } as const;

/** The members of `WebhookEndpointWithSecret` that read null where a value leaves them out. */
export const webhookEndpointWithSecretNulls = { created_by: true, description: true, disabled_at: true, disabled_reason: true, failing_since: true } as const;

/** The members of `ZoneEventObject` that read null where a value leaves them out. */
export const zoneEventObjectNulls = { description: true, end_at: true, start_at: true } as const;

/** The members of `WebhookEventObject` that read null where a value leaves them out. */
export const webhookEventObjectNulls = ["object", { collection: collectionEventObjectNulls, itinerary: itineraryEventObjectNulls, "itinerary.waypoint": itineraryWaypointEventObjectNulls, "organization.webhook_endpoint": webhookEndpointEventObjectNulls, zone: zoneEventObjectNulls }] as const;

/** The members of `WebhookEventData` that read null where a value leaves them out. */
export const webhookEventDataNulls = { object: webhookEventObjectNulls } as const;

/** The members of `WebhookEvent` that read null where a value leaves them out. */
export const webhookEventNulls = { data: webhookEventDataNulls, request: true } as const;

/** The members of `WebhookEventWithDeliveries` that read null where a value leaves them out. */
export const webhookEventWithDeliveriesNulls = { data: webhookEventDataNulls, deliveries: [webhookDeliveryNulls], request: true } as const;

/** The members of `WebhookHealthDestination` that read null where a value leaves them out. */
export const webhookHealthDestinationNulls = { eventual_success_rate: true, first_attempt_success_rate: true, last_success_at: true } as const;

/** The members of `WebhookHealthFigures` that read null where a value leaves them out. */
export const webhookHealthFiguresNulls = { availability: true, dispatch_delay_p50_ms: true, dispatch_delay_p95_ms: true, dispatched_within_60s: true, eventual_success_rate: true, first_attempt_success_rate: true, response_time_p50_ms: true, response_time_p95_ms: true } as const;

/** The members of `WebhookHealthPoint` that read null where a value leaves them out. */
export const webhookHealthPointNulls = { availability: true, dispatch_delay_p50_ms: true, dispatch_delay_p95_ms: true, dispatched_within_60s: true, eventual_success_rate: true, first_attempt_success_rate: true, response_time_p50_ms: true, response_time_p95_ms: true } as const;

/** The members of `WebhookHealth` that read null where a value leaves them out. */
export const webhookHealthNulls = { destinations: [webhookHealthDestinationNulls], series: [webhookHealthPointNulls], totals: webhookHealthFiguresNulls } as const;

/** The members of `Zone` that read null where a value leaves them out. */
export const zoneNulls = { description: true, end_at: true, organization_id: true, published_at: true, source: true, start_at: true } as const;

/**
 * restSchemaNulls names, by the schema's name, the members a value of each schema reads null
 * where it leaves them out, as a {@link NullableMask}. A schema whose values hold none is left
 * out.
 */
export const restSchemaNulls: { readonly [schema: string]: NullableMask } = {
  Activity: activityNulls,
  AiProviderConfig: aiProviderConfigNulls,
  BillingPricing: billingPricingNulls,
  BillingProduct: billingProductNulls,
  CategoryActivities: categoryActivitiesNulls,
  CategoryOverlays: categoryOverlaysNulls,
  CollabCursorEvent: collabCursorEventNulls,
  CollabCursorSignal: collabCursorSignalNulls,
  CollabSelectionEvent: collabSelectionEventNulls,
  CollabSelectionSignal: collabSelectionSignalNulls,
  CollabSignalParams: collabSignalParamsNulls,
  CollabStreamEvent: collabStreamEventNulls,
  Collection: collectionNulls,
  CollectionEventObject: collectionEventObjectNulls,
  Itinerary: itineraryNulls,
  ItineraryDirectionsStep: itineraryDirectionsStepNulls,
  ItineraryEventObject: itineraryEventObjectNulls,
  ItineraryImportPreview: itineraryImportPreviewNulls,
  ItinerarySegment: itinerarySegmentNulls,
  ItinerarySegmentGroup: itinerarySegmentGroupNulls,
  ItineraryWaypoint: itineraryWaypointNulls,
  ItineraryWaypointEventObject: itineraryWaypointEventObjectNulls,
  ItineraryWithDetails: itineraryWithDetailsNulls,
  Layers: layersNulls,
  ListMetadata: listMetadataNulls,
  Locales: localesNulls,
  NotificationPreference: notificationPreferenceNulls,
  NotificationPreferences: notificationPreferencesNulls,
  OrganizationSubscription: organizationSubscriptionNulls,
  OrganizationSubscriptionSummary: organizationSubscriptionSummaryNulls,
  Overlay: overlayNulls,
  PaginationMetadata: paginationMetadataNulls,
  ProposedSegment: proposedSegmentNulls,
  Session: sessionNulls,
  SubscriptionDiscount: subscriptionDiscountNulls,
  Terrain: terrainNulls,
  TileLayer: tileLayerNulls,
  TileLegend: tileLegendNulls,
  TileSource: tileSourceNulls,
  UsageDataPoint: usageDataPointNulls,
  UsageTilePoint: usageTilePointNulls,
  WebhookDelivery: webhookDeliveryNulls,
  WebhookDeliveryTrigger: webhookDeliveryTriggerNulls,
  WebhookDeliveryWithAttempts: webhookDeliveryWithAttemptsNulls,
  WebhookEndpoint: webhookEndpointNulls,
  WebhookEndpointEventObject: webhookEndpointEventObjectNulls,
  WebhookEndpointWithSecret: webhookEndpointWithSecretNulls,
  WebhookEvent: webhookEventNulls,
  WebhookEventData: webhookEventDataNulls,
  WebhookEventObject: webhookEventObjectNulls,
  WebhookEventWithDeliveries: webhookEventWithDeliveriesNulls,
  WebhookHealth: webhookHealthNulls,
  WebhookHealthDestination: webhookHealthDestinationNulls,
  WebhookHealthFigures: webhookHealthFiguresNulls,
  WebhookHealthPoint: webhookHealthPointNulls,
  Zone: zoneNulls,
  ZoneEventObject: zoneEventObjectNulls,
};

/**
 * responseNulls names, by operation id, the members the answer each operation succeeds with
 * reads null where it leaves them out, as a {@link NullableMask}. An operation whose answer holds
 * none is left out.
 */
export const responseNulls: { readonly [operationId: string]: NullableMask } = {
  /** DELETE /v1/collections/{collection_id} */
  deleteCollection: { data: true },
  /** DELETE /v1/collections/{collection_id}/itineraries/{itinerary_id} */
  deleteCollectionItinerary: { data: collectionNulls },
  /** DELETE /v1/collections/{collection_id}/share-link */
  deleteCollectionShareLink: { data: true },
  /** DELETE /v1/collections/{collection_id}/zones/{zone_id} */
  deleteCollectionZone: { data: collectionNulls },
  /** DELETE /v1/itineraries/{itinerary_id} */
  deleteItinerary: { data: true },
  /** DELETE /v1/itineraries/{itinerary_id}/publication */
  deleteItineraryPublication: { data: itineraryWithDetailsNulls },
  /** DELETE /v1/itineraries/{itinerary_id}/segments/{segment_id} */
  deleteItinerarySegment: { data: itineraryWithDetailsNulls },
  /** DELETE /v1/itineraries/{itinerary_id}/segment-groups/{group_id} */
  deleteItinerarySegmentGroup: { data: itineraryWithDetailsNulls },
  /** DELETE /v1/itineraries/{itinerary_id}/share-link */
  deleteItineraryShareLink: { data: true },
  /** DELETE /v1/itineraries/{itinerary_id}/waypoints/{waypoint_id} */
  deleteItineraryWaypoint: { data: itineraryWithDetailsNulls },
  /** DELETE /v1/me/invitations/{invitation_id} */
  deleteMyInvitation: { data: true },
  /** DELETE /v1/organizations/{organization_id}/ai-provider-config */
  deleteOrganizationAiProviderConfig: { data: true },
  /** DELETE /v1/organizations/{organization_id}/billing/payment-methods/{payment_method_id} */
  deleteOrganizationBillingPaymentMethod: { data: true },
  /** DELETE /v1/organizations/{organization_id}/billing/subscription */
  deleteOrganizationBillingSubscription: { data: [true, organizationSubscriptionSummaryNulls] },
  /** DELETE /v1/organizations/{organization_id}/invitations/{invitation_id} */
  deleteOrganizationInvitation: { data: true },
  /** DELETE /v1/organizations/{organization_id}/members/{user_id} */
  deleteOrganizationMember: { data: true },
  /** DELETE /v1/organizations/{organization_id}/webhook-endpoints/{webhook_endpoint_id} */
  deleteOrganizationWebhookEndpoint: { data: true },
  /** DELETE /v1/zones/{zone_id} */
  deleteZone: { data: true },
  /** DELETE /v1/zones/{zone_id}/publication */
  deleteZonePublication: { data: zoneNulls },
  /** GET /v1/activities */
  getActivities: { data: [categoryActivitiesNulls] },
  /** GET /v1/billing/products */
  getBillingProducts: { data: [billingProductNulls] },
  /** GET /v1/collections/{collection_id} */
  getCollection: { data: collectionNulls },
  /** GET /v1/collections/{collection_id}/itineraries */
  getCollectionItineraries: { data: [itineraryNulls], extensions: { metadata: listMetadataNulls } },
  /** GET /v1/collections/{collection_id}/share-link */
  getCollectionShareLink: { data: true },
  /** GET /v1/collections/{collection_id}/zones */
  getCollectionZones: { data: [zoneNulls], extensions: { metadata: listMetadataNulls } },
  /** GET /v1/collections */
  getCollections: { data: [collectionNulls], extensions: { metadata: listMetadataNulls } },
  /** GET /v1/itineraries */
  getItineraries: { data: [itineraryNulls], extensions: { metadata: listMetadataNulls } },
  /** GET /v1/itineraries/{itinerary_id} */
  getItinerary: { data: itineraryWithDetailsNulls },
  /** GET /v1/itineraries/{itinerary_id}/share-link */
  getItineraryShareLink: { data: true },
  /** GET /v1/layers */
  getLayers: { data: layersNulls },
  /** GET /v1/me/invitations */
  getMyInvitations: { extensions: { metadata: listMetadataNulls } },
  /** GET /v1/me/organizations/{organization_id}/notification-preferences */
  getMyOrganizationNotificationPreferences: { data: notificationPreferencesNulls },
  /** GET /v1/me/organizations */
  getMyOrganizations: { extensions: { metadata: listMetadataNulls } },
  /** GET /v1/organizations/{organization_id}/ai-provider-config */
  getOrganizationAiProviderConfig: { data: [true, aiProviderConfigNulls] },
  /** GET /v1/organizations/{organization_id}/billing/info */
  getOrganizationBillingInfo: { data: true },
  /** GET /v1/organizations/{organization_id}/billing/invoices */
  getOrganizationBillingInvoices: { extensions: { metadata: listMetadataNulls } },
  /** GET /v1/organizations/{organization_id}/billing/payment-methods */
  getOrganizationBillingPaymentMethods: { extensions: { metadata: listMetadataNulls } },
  /** GET /v1/organizations/{organization_id}/billing/subscription */
  getOrganizationBillingSubscription: { data: [true, organizationSubscriptionSummaryNulls] },
  /** GET /v1/organizations/{organization_id}/invitations */
  getOrganizationInvitations: { extensions: { metadata: listMetadataNulls } },
  /** GET /v1/organizations/{organization_id}/members */
  getOrganizationMembers: { extensions: { metadata: listMetadataNulls } },
  /** GET /v1/organizations/{organization_id}/publishable-keys */
  getOrganizationPublishableKeys: { extensions: { metadata: listMetadataNulls } },
  /** GET /v1/organizations/{organization_id}/usage/data */
  getOrganizationUsageData: { data: [usageDataPointNulls] },
  /** GET /v1/organizations/{organization_id}/usage/tiles */
  getOrganizationUsageTiles: { data: [usageTilePointNulls] },
  /** GET /v1/organizations/{organization_id}/webhook-deliveries */
  getOrganizationWebhookDeliveries: { data: [webhookDeliveryNulls], extensions: { metadata: listMetadataNulls } },
  /** GET /v1/organizations/{organization_id}/webhook-deliveries/{delivery_id} */
  getOrganizationWebhookDelivery: { data: webhookDeliveryWithAttemptsNulls },
  /** GET /v1/organizations/{organization_id}/webhook-endpoints/{webhook_endpoint_id} */
  getOrganizationWebhookEndpoint: { data: webhookEndpointNulls },
  /** GET /v1/organizations/{organization_id}/webhook-endpoints */
  getOrganizationWebhookEndpoints: { data: [webhookEndpointNulls], extensions: { metadata: listMetadataNulls } },
  /** GET /v1/organizations/{organization_id}/webhook-events/{event_id} */
  getOrganizationWebhookEvent: { data: webhookEventWithDeliveriesNulls },
  /** GET /v1/organizations/{organization_id}/webhook-events */
  getOrganizationWebhookEvents: { data: [webhookEventNulls], extensions: { metadata: listMetadataNulls } },
  /** GET /v1/organizations/{organization_id}/webhook-health */
  getOrganizationWebhookHealth: { data: webhookHealthNulls },
  /** GET /v1/zones/{zone_id} */
  getZone: { data: zoneNulls },
  /** GET /v1/zones */
  getZones: { data: [zoneNulls], extensions: { metadata: listMetadataNulls } },
  /** PATCH /v1/collections/{collection_id} */
  patchCollection: { data: collectionNulls },
  /** PATCH /v1/collections/{collection_id}/itineraries/{itinerary_id} */
  patchCollectionItinerary: { data: collectionNulls },
  /** PATCH /v1/itineraries/{itinerary_id} */
  patchItinerary: { data: itineraryWithDetailsNulls },
  /** PATCH /v1/itineraries/{itinerary_id}/segments/{segment_id} */
  patchItinerarySegment: { data: itineraryWithDetailsNulls },
  /** PATCH /v1/itineraries/{itinerary_id}/segment-groups/{group_id} */
  patchItinerarySegmentGroup: { data: itineraryWithDetailsNulls },
  /** PATCH /v1/itineraries/{itinerary_id}/waypoints/{waypoint_id} */
  patchItineraryWaypoint: { data: itineraryWithDetailsNulls },
  /** PATCH /v1/me/organizations/{organization_id}/notification-preferences */
  patchMyOrganizationNotificationPreferences: { data: notificationPreferencesNulls },
  /** PATCH /v1/organizations/{organization_id}/ai-provider-config */
  patchOrganizationAiProviderConfig: { data: aiProviderConfigNulls },
  /** PATCH /v1/organizations/{organization_id}/webhook-endpoints/{webhook_endpoint_id} */
  patchOrganizationWebhookEndpoint: { data: webhookEndpointNulls },
  /** PATCH /v1/zones/{zone_id} */
  patchZone: { data: zoneNulls },
  /** POST /v1/agent/runs/{run_id}/feedback */
  postAgentRunFeedback: { data: true },
  /** POST /v1/agent/runs/{run_id}/input */
  postAgentRunInput: { data: true },
  /** POST /v1/collections */
  postCollection: { data: collectionNulls },
  /** POST /v1/collections/{collection_id}/itineraries */
  postCollectionItineraries: { data: collectionNulls },
  /** POST /v1/collections/{collection_id}/zones */
  postCollectionZones: { data: collectionNulls },
  /** POST /v1/itineraries */
  postItinerary: { data: itineraryWithDetailsNulls },
  /** POST /v1/itineraries/{itinerary_id}/collab */
  postItineraryCollab: { data: true },
  /** POST /v1/itineraries/{itinerary_id}/duplicate */
  postItineraryDuplicate: { data: itineraryWithDetailsNulls },
  /** POST /v1/itineraries/import */
  postItineraryImport: { data: itineraryWithDetailsNulls },
  /** POST /v1/itineraries/preview */
  postItineraryPreview: { data: itineraryImportPreviewNulls },
  /** POST /v1/itineraries/{itinerary_id}/publication */
  postItineraryPublication: { data: itineraryWithDetailsNulls },
  /** POST /v1/itineraries/{itinerary_id}/segments */
  postItinerarySegment: { data: itineraryWithDetailsNulls },
  /** POST /v1/itineraries/{itinerary_id}/segments/{segment_id}/convert */
  postItinerarySegmentConvert: { data: itineraryWithDetailsNulls },
  /** POST /v1/itineraries/{itinerary_id}/segment-groups */
  postItinerarySegmentGroup: { data: itineraryWithDetailsNulls },
  /** POST /v1/itineraries/{itinerary_id}/segments/{segment_id}/merge */
  postItinerarySegmentMerge: { data: itineraryWithDetailsNulls },
  /** POST /v1/itineraries/{itinerary_id}/segments/{segment_id}/split */
  postItinerarySegmentSplit: { data: itineraryWithDetailsNulls },
  /** POST /v1/itineraries/{itinerary_id}/waypoints */
  postItineraryWaypoint: { data: itineraryWithDetailsNulls },
  /** POST /v1/organizations/{organization_id}/ai-provider-config */
  postOrganizationAiProviderConfig: { data: aiProviderConfigNulls },
  /** POST /v1/organizations/{organization_id}/billing/subscription */
  postOrganizationBillingSubscription: { data: organizationSubscriptionSummaryNulls },
  /** POST /v1/organizations/{organization_id}/webhook-deliveries */
  postOrganizationWebhookDelivery: { data: webhookDeliveryTriggerNulls },
  /** POST /v1/organizations/{organization_id}/webhook-endpoints */
  postOrganizationWebhookEndpoint: { data: webhookEndpointWithSecretNulls },
  /** POST /v1/sessions */
  postSession: { data: sessionNulls },
  /** POST /v1/zones */
  postZone: { data: zoneNulls },
  /** POST /v1/zones/{zone_id}/collab */
  postZoneCollab: { data: true },
  /** POST /v1/zones/{zone_id}/publication */
  postZonePublication: { data: zoneNulls },
};
