// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/map-client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { useSegmentColor } from "./useSegmentColor.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

test("asserts the resolved color on the map client", () => {
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useSegmentColor(client, "#ff6b00"));

  expect(client.setItinerarySegmentColor).toHaveBeenCalledWith("#ff6b00");
});

test("an empty color asserts the untinted default", () => {
  // Empty is the wire's "unset" sentinel; the client speaks null, so the hook is the
  // seam that translates one to the other.
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useSegmentColor(client, ""));

  expect(client.setItinerarySegmentColor).toHaveBeenCalledWith(null);
});

test("re-asserts when the color changes", () => {
  const client = createMapClientSpy(vi.fn);

  const { rerender } = renderHook(
    ({ color }: { color: string }) => useSegmentColor(client, color),
    { initialProps: { color: "#ff6b00" } },
  );
  rerender({ color: "#00aa55" });

  expect(client.setItinerarySegmentColor).toHaveBeenLastCalledWith("#00aa55");
});

test("waits for the map client, then asserts once it mounts", () => {
  // The surface renders before the map client exists, so the first pass must be a
  // no-op and the color must land as soon as the client arrives.
  const client = createMapClientSpy(vi.fn);

  const { rerender } = renderHook(
    ({ mapClient }: { mapClient: MapClient | null }) => useSegmentColor(mapClient, "#ff6b00"),
    { initialProps: { mapClient: null as MapClient | null } },
  );
  expect(client.setItinerarySegmentColor).not.toHaveBeenCalled();

  rerender({ mapClient: client });

  expect(client.setItinerarySegmentColor).toHaveBeenCalledWith("#ff6b00");
});
