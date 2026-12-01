// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { expect, test } from "vite-plus/test";

import type { TileLayer, TileSource, TileSpecification } from "@mountaya/elements";
import type { MapClient } from "@mountaya/elements/map-client";

import { useSpecificationLayers } from "./useSpecificationLayers.js";

/** What the hook adds and removes, so a test can assert what was drawn and what cleanup took. */
interface Recorder {
  added: TileSource[][];
  removed: string[][];
}

/**
 * A map client whose tile add and remove record their arguments. The hook touches no other
 * command, so the rest of the surface is cast through unknown.
 */
const fakeClient = (recorder: Recorder): MapClient =>
  ({
    addTileSources: (sources: TileSource[]) => {
      recorder.added.push(sources);
    },
    removeTileSources: (ids: string[]) => {
      recorder.removed.push(ids);
    },
  }) as unknown as MapClient;

/** A minimal vector tile layer carrying the source layer it draws. */
const tileLayer = (id: string, sourceLayer: string): TileLayer =>
  ({
    id,
    source_layer: sourceLayer,
    type: "line",
    zoom_max: 18,
    zoom_min: 5,
  }) as TileLayer;

/** A specification whose one source carries an itinerary line, a zone fill and a layer of neither. */
const specification = (id: string): TileSpecification =>
  ({
    sources: [
      {
        id,
        layers: [
          tileLayer(`collection/${id}/future`, "future_lines"),
          tileLayer(`itineraries/${id}/lines`, "itinerary_lines"),
          tileLayer(`zones/${id}/fills`, "fills"),
        ],
        tiles: [`https://tiles.test/v1/collections/${id}/{z}/{x}/{y}`],
        type: "vector",
        zoom_max: 18,
        zoom_min: 5,
      },
    ],
  }) as TileSpecification;

const newRecorder = (): Recorder => ({ added: [], removed: [] });

/** The source layer of every layer across one recorded add. */
const sourceLayersOf = (sources: TileSource[]): string[] =>
  sources.flatMap((source) => source.layers.map((layer) => layer.source_layer));

test("every layer the specification carries draws in one source", () => {
  // What a specification exposes is decided where it is answered, so the hook draws what it is
  // served rather than deciding again.
  const recorder = newRecorder();

  renderHook(() => useSpecificationLayers(fakeClient(recorder), specification("col-1")));

  expect(recorder.added).toHaveLength(1);
  expect(recorder.added[0]?.[0]?.id).toBe("col-1");
  expect(sourceLayersOf(recorder.added[0] ?? [])).toEqual([
    "future_lines",
    "itinerary_lines",
    "fills",
  ]);
});

test("nothing is drawn when there is no client yet", () => {
  const recorder = newRecorder();

  renderHook(() => useSpecificationLayers(null, specification("col-1")));

  expect(recorder.added).toEqual([]);
});

test("nothing is drawn while there is no specification", () => {
  const recorder = newRecorder();

  renderHook(() => useSpecificationLayers(fakeClient(recorder), undefined));

  expect(recorder.added).toEqual([]);
});

test("the added source is removed on unmount", () => {
  const recorder = newRecorder();
  const served = specification("col-1");

  const { unmount } = renderHook(() => useSpecificationLayers(fakeClient(recorder), served));
  unmount();

  // Cleanup removes exactly the id it added, so a remount adds a clean set again.
  expect(recorder.removed).toEqual([["col-1"]]);
});

test("a specification that changes removes the old source and adds the new one", () => {
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  const { rerender } = renderHook(({ served }) => useSpecificationLayers(client, served), {
    initialProps: { served: specification("col-1") as TileSpecification | undefined },
  });

  rerender({ served: specification("col-2") });

  expect(recorder.removed).toEqual([["col-1"]]);
  expect(recorder.added[1]?.[0]?.id).toBe("col-2");
});

test("a specification taken away removes its source and adds nothing", () => {
  const recorder = newRecorder();
  const client = fakeClient(recorder);

  const { rerender } = renderHook(({ served }) => useSpecificationLayers(client, served), {
    initialProps: { served: specification("col-1") as TileSpecification | undefined },
  });

  rerender({ served: undefined });

  expect(recorder.removed).toEqual([["col-1"]]);
  expect(recorder.added).toHaveLength(1);
});

test("a source two hooks hold stays on the map until the second one lets go", () => {
  // A viewer mounts an itinerary's specification and a collection's, and the two may name one
  // source id. Each hook removing what it added, whoever else holds it, would take the source
  // off the map under the hook that is still mounted.
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const shared = specification("shared");

  const collection = renderHook(() => useSpecificationLayers(client, shared));
  const itinerary = renderHook(() => useSpecificationLayers(client, shared));

  // Each hold states its source, and the client skips the one it already holds as stated.
  expect(recorder.added.map((sources) => sources.map((source) => source.id))).toEqual([
    ["shared"],
    ["shared"],
  ]);

  collection.unmount();
  expect(recorder.removed).toEqual([]);

  itinerary.unmount();
  expect(recorder.removed).toEqual([["shared"]]);
});

test("a source that changed under an id two hooks hold is restated to the client", () => {
  // Restating a source is how it is updated: the client mounts a changed source again under
  // its id and skips one it already holds as stated.
  const recorder = newRecorder();
  const client = fakeClient(recorder);
  const first = specification("shared");
  const changed: TileSpecification = {
    ...first,
    sources: first.sources.map((source) => ({
      ...source,
      tiles: ["https://tiles.test/v2/collections/shared/{z}/{x}/{y}"],
    })),
  };
  renderHook(() => useSpecificationLayers(client, first));
  const collection = renderHook(({ served }) => useSpecificationLayers(client, served), {
    initialProps: { served: first },
  });

  collection.rerender({ served: changed });

  expect(recorder.added.at(-1)?.[0]?.tiles).toEqual([
    "https://tiles.test/v2/collections/shared/{z}/{x}/{y}",
  ]);
  // The other hook still holds the id, so nothing was taken down between the two.
  expect(recorder.removed).toEqual([]);
});

test("a hold is the client's: the same id on another client is another source", () => {
  const first = newRecorder();
  const second = newRecorder();
  const shared = specification("shared");

  const one = renderHook(() => useSpecificationLayers(fakeClient(first), shared));
  renderHook(() => useSpecificationLayers(fakeClient(second), shared));

  expect(second.added).toHaveLength(1);

  one.unmount();

  expect(first.removed).toEqual([["shared"]]);
  expect(second.removed).toEqual([]);
});
