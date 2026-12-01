import { expect, expectTypeOf, test, vi } from "vite-plus/test";

import type { MapClient } from "../../map-client/rules/mapClient.js";
import { createSearchViewport, type SearchCameraSource } from "./searchViewport.js";

/**
 * camera is the two-method slice the adapter reads, as a literal.
 *
 * A literal rather than a stand-in for the whole `MapClient`: the adapter's parameter names
 * exactly these two, so a fixture that satisfied the full interface would be answering
 * questions nothing under test asks.
 */
const camera = (overrides: Partial<SearchCameraSource> = {}): SearchCameraSource => ({
  getViewport: () => ({ center: [0, 0], zoom: 1 }),
  onViewportChange: () => () => {},
  ...overrides,
});

test("read answers the camera the client is holding right now", () => {
  const client = camera({
    getViewport: () => ({ center: [6.88, 45.85], zoom: 12.5 }),
  });

  // The engine frames an area-scoped round on this pair and biases ranking toward it on every
  // round, so it has to be the live camera rather than one captured when the adapter was made.
  expect(createSearchViewport(client).read()).toEqual({ center: [6.88, 45.85], zoom: 12.5 });
});

test("read is re-asked on every call, so a pan is visible to the next round", () => {
  let zoom = 8;
  const client = camera({ getViewport: () => ({ center: [6, 45], zoom }) });
  const viewport = createSearchViewport(client);

  expect(viewport.read()?.zoom).toBe(8);
  zoom = 14;
  expect(viewport.read()?.zoom).toBe(14);
});

test("subscribe wakes its listener on a camera move", () => {
  const listeners: Array<() => void> = [];
  const client = camera({
    onViewportChange: (cb) => {
      listeners.push(() => cb());

      return () => {};
    },
  });

  const listener = vi.fn();
  createSearchViewport(client).subscribe(listener);
  for (const emit of listeners) {
    emit();
  }

  // The listener takes nothing: the engine re-reads the camera when it acts, so the move
  // stream only has to say that something moved.
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenCalledWith();
});

test("subscribe hands back the client's own unsubscribe", () => {
  const unsubscribe = vi.fn();
  const client = camera({ onViewportChange: () => unsubscribe });

  // The engine drops the subscription whenever the results close or the scope comes off, so a
  // closed search carries no listener on the map.
  createSearchViewport(client).subscribe(() => {})();

  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

test("a map client is a camera source as it stands", () => {
  expectTypeOf<MapClient>().toExtend<SearchCameraSource>();
});
