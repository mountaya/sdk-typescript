import {
  type ElevationSource,
  type ElevationTile,
  elevationTilesAt,
  type TerrainReading,
  terrainFromElevationTiles,
} from "../../geo/rules/elevationTiles.js";
import { notifyListeners } from "../../rules/listeners.js";
import { READOUT_DETAIL_ZOOM } from "../rules/readout.js";

/** The readout a map holds open: the point it was pressed at, and the terrain read there. */
export interface ReadoutOpen {
  /** The point, `[longitude, latitude]`. */
  readonly position: readonly [number, number];
  /** The camera's zoom when it opened, which decides the rows it states. */
  readonly zoom: number;
  /** The terrain read off the elevation tiles, or `null` until every tile it needs answered. */
  readonly terrain: TerrainReading | null;
}

/** What the engine reads the terrain through: the map's elevation source and its tiles. */
export interface ReadoutEngineOptions {
  /**
   * The elevation source the terrain is read off, as the map read it, or `null` where the map
   * reads none. Asked once a readout opens at the detail zoom.
   */
  readonly source: () => Promise<ElevationSource | null>;
  /**
   * Reads one elevation tile, decoded into its pixels, through the client's tile transport and
   * under the credential the map draws its base map with. The signal aborts once the readout it
   * was asked for closes or moves.
   */
  readonly readTile: (
    tile: Pick<ElevationTile, "x" | "y" | "z">,
    signal: AbortSignal,
  ) => Promise<ElevationTile>;
}

/**
 * ReadoutEngine holds the readout a right-click or a long press opens on a map, and reads the
 * terrain it states.
 *
 * {@link ReadoutEngine.open} opens it at a point, in place of one already open: at once, with no
 * terrain, and at the detail zoom, 13 and above, it reads the elevation tiles the terrain at the
 * point needs, at the source's deepest zoom. The terrain joins it once every tile has answered; a
 * tile that fails leaves it without terrain, and an answer to a readout since closed or replaced
 * lands nowhere. Below the detail zoom nothing is read. A camera move or a tap closes it, which the
 * binding tells {@link ReadoutEngine.close}; a host that turned the readout off opens none.
 */
export class ReadoutEngine {
  private readonly listeners = new Set<() => void>();

  private snapshot: ReadoutOpen | null = null;

  /** The reads of the readout open, aborted once it closes or moves. */
  private reads: AbortController | null = null;

  constructor(private readonly options: ReadoutEngineOptions) {}

  /** getSnapshot answers the readout open, by reference and stable between changes, or `null`. */
  getSnapshot(): ReadoutOpen | null {
    return this.snapshot;
  }

  /** subscribe registers a listener for every change, and returns its own unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * open opens the readout at a point, in place of one already open, and at the detail zoom reads
   * the terrain there.
   *
   * @param position The point pressed, `[longitude, latitude]`.
   * @param zoom The camera's zoom.
   */
  open(position: readonly [number, number], zoom: number): void {
    this.reads?.abort();
    const reads = new AbortController();
    this.reads = reads;
    this.set({ position, terrain: null, zoom });

    if (zoom < READOUT_DETAIL_ZOOM) {
      return;
    }

    void this.readTerrain(position, reads).catch(() => {
      // A tile that fails leaves the readout without terrain, which it already shows.
    });
  }

  /** close closes the readout, on a camera move or a tap. An answer still on its way lands nowhere. */
  close(): void {
    this.reads?.abort();
    this.reads = null;
    this.set(null);
  }

  /** destroy closes the readout and lets go of every listener. */
  destroy(): void {
    this.close();
    this.listeners.clear();
  }

  private async readTerrain(position: readonly [number, number], reads: AbortController) {
    const source = await this.options.source();
    if (source === null || reads.signal.aborted) {
      return;
    }

    const tiles = await Promise.all(
      elevationTilesAt(position, source).map((tile) =>
        this.options.readTile({ x: tile.x, y: tile.y, z: tile.z }, reads.signal),
      ),
    );
    if (reads.signal.aborted || this.snapshot === null) {
      return;
    }

    this.set({ ...this.snapshot, terrain: terrainFromElevationTiles(position, source, tiles) });
  }

  private set(next: ReadoutOpen | null): void {
    this.snapshot = next;
    notifyListeners(this.listeners);
  }
}
