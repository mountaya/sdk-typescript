// GENERATED FILE. DO NOT EDIT.
//
// Where the JSON body each operation of the Map Studio API takes holds a web address,
// generated from the mountaya/schemas contract (sdk/model.json, `rest.operations`) by
// scripts/generate/generate-web-addresses.mjs: every member its request body types `format: uri`.
//
// Edit the contract in mountaya/schemas, not this file.

import type { WebAddressMask } from "./webAddress.js";

/**
 * requestWebAddresses names, by operation id, where the JSON body a caller builds holds a web
 * address, as a {@link WebAddressMask}. An operation whose body holds none is left out.
 */
export const requestWebAddresses: { readonly [operationId: string]: WebAddressMask } = {
  /** PATCH /v1/itineraries/{itinerary_id}/waypoints/{waypoint_id} */
  patchItineraryWaypoint: { contact: { booking_url: true, website: true }, media: { links: [{ url: true }], photos: [{ url: true }] } },
  /** PATCH /v1/organizations/{organization_id}/ai-provider-config */
  patchOrganizationAiProviderConfig: { base_url: true },
  /** PATCH /v1/organizations/{organization_id}/webhook-endpoints/{webhook_endpoint_id} */
  patchOrganizationWebhookEndpoint: { url: true },
  /** POST /v1/itineraries/{itinerary_id}/waypoints */
  postItineraryWaypoint: { contact: { booking_url: true, website: true }, media: { links: [{ url: true }], photos: [{ url: true }] } },
  /** POST /v1/organizations */
  postOrganization: { website: true },
  /** POST /v1/organizations/{organization_id}/ai-provider-config */
  postOrganizationAiProviderConfig: { base_url: true },
  /** POST /v1/organizations/{organization_id}/webhook-endpoints */
  postOrganizationWebhookEndpoint: { url: true },
};
