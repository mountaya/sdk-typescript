import { useEffect, useState, useSyncExternalStore } from "react";

import type { MountayaMap, MountayaMapOptions } from "@mountaya/elements";
import { MountayaElementsError } from "@mountaya/elements/errors";
import type { ElevationSource, ElevationTile } from "@mountaya/elements/geo";
import { ReadoutEngine, type ReadoutOpen } from "@mountaya/elements/layers";

/** The edge of an elevation tile where the layers catalogue has not answered yet, in pixels. */
const DEFAULT_TILE_SIZE = 512;

/** What {@link useMapReadout} answers: the readout open, and the command that closes it. */
interface MapReadoutState {
  /** The readout the map holds open, or `null`. */
  readonly open: ReadoutOpen | null;
  /** Closes the readout open, on a press of Escape or of the readout's own close. */
  readonly close: () => void;
}

/** The transport the map's client reads the elevation tiles through. */
type ReadoutTransport = MountayaMapOptions["client"]["transport"];

/** Never subscribed: the snapshot of a map with no readout. */
const subscribeToNothing = () => () => {};

/** The snapshot of a map with no readout. */
const noReadout = (): ReadoutOpen | null => null;

/**
 * The elevation source as the map reads it: the tile edge the layers catalogue states and the
 * encoding and deepest zoom its TileJSON names. A TileJSON is free-form on the wire, so each
 * member is narrowed where it is read; one naming no deepest zoom reads no terrain.
 */
const readSource = async (
  map: MountayaMap,
  transport: ReadoutTransport,
): Promise<ElevationSource | null> => {
  const [layers, tileJson] = await Promise.all([
    map.loadLayers(),
    transport.request<Readonly<Record<string, unknown>>>({
      acceptsShareToken: true,
      idempotent: true,
      method: "GET",
      operationId: "getElevationTileJson",
      path: "/v1/elevation/tiles.json",
      surface: "tiles",
    }),
  ]);
  const { encoding, maxzoom } = tileJson;

  return typeof maxzoom === "number"
    ? {
        encoding: typeof encoding === "string" ? encoding : null,
        tileSize: layers.elevation.tile_size,
        zoom: maxzoom,
      }
    : null;
};

/** The pixels of an elevation tile, decoded by the browser into four channels a pixel. */
const decodedPixels = async (
  bytes: ArrayBuffer,
  contentType: string | undefined,
  size: number,
): Promise<Uint8ClampedArray> => {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: contentType ?? "image/png" }));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) {
      throw new MountayaElementsError(
        "The map's readout could not decode an elevation tile: the browser drew it on no canvas.",
      );
    }

    context.drawImage(bitmap, 0, 0, size, size);

    return context.getImageData(0, 0, size, size).data;
  } finally {
    bitmap.close();
  }
};

/**
 * useMapReadout drives the readout a right-click or a long press opens on a map, through a
 * {@link ReadoutEngine}: it opens at the point pressed, and a camera move or a click closes it.
 * The terrain is read off the Tile API's elevation tiles through the map's client, under the
 * credential the map draws its base map with.
 *
 * @param map The map, or `null` before it exists.
 * @param client The client the map was built with.
 * @param enabled Whether the host leaves the readout on.
 */
export const useMapReadout = (
  map: MountayaMap | null,
  client: MountayaMapOptions["client"] | null | undefined,
  enabled: boolean,
): MapReadoutState => {
  const [engine, setEngine] = useState<ReadoutEngine | null>(null);
  // A client that holds no transport, a test's stand-in, reads no terrain and still opens.
  const transport = client?.transport ?? null;

  useEffect(() => {
    if (map === null || !enabled) {
      return;
    }

    let tileSize = DEFAULT_TILE_SIZE;
    // Read once a readout first needs it, and again after a read that failed.
    let source: Promise<ElevationSource | null> | null = null;
    const created = new ReadoutEngine({
      readTile: async (tile, signal): Promise<ElevationTile> => {
        if (transport === null) {
          throw new MountayaElementsError(
            "The map's readout reads no elevation tile: the map's client holds no transport.",
          );
        }

        const body = await transport.requestBinary({
          accept: "image/webp, image/png",
          acceptsShareToken: true,
          idempotent: true,
          method: "GET",
          operationId: "getElevationTile",
          path: `/v1/elevation/${tile.z}/${tile.x}/${tile.y}`,
          signal,
          surface: "tiles",
        });

        return { ...tile, rgba: await decodedPixels(body.bytes, body.contentType, tileSize) };
      },
      source: () => {
        if (transport === null) {
          return Promise.resolve(null);
        }

        source ??= readSource(map, transport).then(
          (read) => {
            tileSize = read?.tileSize ?? tileSize;

            return read;
          },
          () => {
            source = null;

            return null;
          },
        );

        return source;
      },
    });
    const releases = [
      map.on("contextmenu", ({ lngLat }) => created.open(lngLat, map.getCamera().zoom)),
      map.on("move", () => created.close()),
      map.on("click", () => created.close()),
    ];
    setEngine(created);

    return () => {
      for (const release of releases) {
        release();
      }

      created.destroy();
      setEngine(null);
    };
  }, [enabled, map, transport]);

  const open = useSyncExternalStore(
    engine === null ? subscribeToNothing : (listener) => engine.subscribe(listener),
    engine === null ? noReadout : () => engine.getSnapshot(),
    noReadout,
  );

  return { close: () => engine?.close(), open };
};
