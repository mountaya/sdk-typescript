// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { createUiStore, type UiStoreApi, type Zone } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useCollabOrganizationId } from "./useCollabOrganizationId.js";

// Only the organization is read, so the records carry that and are cast to the full shape.
const itinerary = (organizationId: string | null): ItineraryWithDetails =>
  ({ id: "it-1", organization_id: organizationId }) as ItineraryWithDetails;

const zone = (organizationId: string | null): Zone =>
  ({ id: "zone-1", organization_id: organizationId }) as Zone;

const resolve = (store: UiStoreApi): string | null =>
  renderHook(() => useCollabOrganizationId(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ store: store }}>{children}</StudioProvider>
    ),
  }).result.current;

test("an open zone names the organization, ahead of the itinerary behind it", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("org-trips"));
  store.getState().setActiveZone(zone("org-zones"));

  expect(resolve(store)).toBe("org-zones");
});

test("a PERSONAL zone names no organization, even with an organization's itinerary open", () => {
  // A personal zone belongs to no organization. Its null is the answer, so the itinerary's
  // organization is never borrowed to name the zone's collaborators.
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("org-trips"));
  store.getState().setActiveZone(zone(null));

  expect(resolve(store)).toBeNull();
});

test("with no zone open, the itinerary decides, personal or not", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary("org-trips"));
  expect(resolve(store)).toBe("org-trips");

  store.getState().setActiveItinerary(itinerary(null));
  expect(resolve(store)).toBeNull();
});
