// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/map-client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { useAccessRestrictions } from "./useAccessRestrictions.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

test("hands the map client the embed's choice", () => {
  const client = createMapClientSpy(vi.fn);

  renderHook(() => useAccessRestrictions(client, false));

  expect(client.setAccessRestrictionsVisibility).toHaveBeenCalledWith(false);
});

test("hands it again when the choice changes", () => {
  const client = createMapClientSpy(vi.fn);

  const { rerender } = renderHook(
    ({ visible }: { visible: boolean }) => useAccessRestrictions(client, visible),
    { initialProps: { visible: false } },
  );
  rerender({ visible: true });

  expect(client.setAccessRestrictionsVisibility).toHaveBeenLastCalledWith(true);
});

test("waits for the map client, then hands it the choice once it mounts", () => {
  const client = createMapClientSpy(vi.fn);

  const { rerender } = renderHook(
    ({ mapClient }: { mapClient: MapClient | null }) => useAccessRestrictions(mapClient, false),
    { initialProps: { mapClient: null as MapClient | null } },
  );
  expect(client.setAccessRestrictionsVisibility).not.toHaveBeenCalled();

  rerender({ mapClient: client });

  expect(client.setAccessRestrictionsVisibility).toHaveBeenCalledWith(false);
});
