import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import type { BoundingBox } from "@mountaya/elements/editor";
import type { ReadyMessage } from "@mountaya/studio";
import {
  type EmbedReadyConfig,
  EmbedReadyEngine,
  type EmbedReadySnapshot,
} from "@mountaya/studio/engines";

import { useStudioClock } from "../../headless/providers/studio.js";

/**
 * UseEmbedReadyOptions carry the live surface state the ready payload is assembled from, plus the
 * host callback and the cover's deadline.
 *
 * `activeItineraryId` is the itinerary currently mirrored into the store (null when none is
 * activated), reported verbatim as the settled content id.
 *
 * `activeTerrain` is the live store terrain slug; `configTerrain` is the embed config's resolved
 * slug, reported while the store's is still empty, before the display seed lands, so the payload
 * never carries an empty terrain.
 *
 * `configuredItineraryId` is the itinerary the config asked for (null for a base-map-only embed)
 * and `itineraryFailed` is whether its detail failed to load: together they map to the
 * "not_found" ready error when a configured itinerary never resolves.
 *
 * `onReady` is the host callback (an iframe's bridge, which posts the event to the parent page);
 * absent on the share surface, which posts no ready. One that throws stops nothing: the cover
 * has lifted by then, and the engine raises its fault on a microtask. `timeoutMs` is the
 * deadline after which the cover lifts whatever the framing reports, read once, when the hook
 * mounts: `EMBED_COVER_MAX_MS` is the studio's own.
 */
interface UseEmbedReadyOptions {
  activeItineraryId: string | null;
  activeTerrain: string;
  configTerrain: string;
  configuredItineraryId: string | null;
  itineraryFailed: boolean;
  onReady?: ((payload: Omit<ReadyMessage, "type">) => void) | undefined;
  timeoutMs: number;
}

/**
 * UseEmbedReadyResult is the cover flag the surface renders and the framing-settle handler it
 * threads to the constraints hook. The handler is one function for the hook's life.
 */
interface UseEmbedReadyResult {
  covered: boolean;
  onFramed: (bounds: BoundingBox | null) => void;
}

/**
 * coveredOnServer is the answer a server render reads: the cover up, since nothing paints there.
 * One object, so React reads one identity for every call.
 */
const coveredOnServer: EmbedReadySnapshot = { covered: true };

/** serverSnapshot hands a server render {@link coveredOnServer}. */
const serverSnapshot = (): EmbedReadySnapshot => coveredOnServer;

/**
 * useEmbedReady owns the embed's cold-load cover and the outbound ready event. It holds the
 * opaque loading cover until the initial view settles, then lifts it and posts a ready payload
 * to the host (via onReady) carrying the framed bounds, the active content id, the resolved
 * terrain and the settle's error. It posts on EVERY framing settle, the cold load's and each
 * content switch's, so a host gets a fresh ready per switch. A deadline lifts the cover
 * regardless, `timeoutMs` after the hook mounts, and reports "timeout" only when nothing settled
 * (a stalled tile fetch or a failure the framing cannot observe), never contradicting a settle
 * that already posted. The share surface passes no onReady, so it reuses the cover while posting
 * nothing.
 *
 * The machine is `EmbedReadyEngine` in `@mountaya/studio/engines`, which holds the cover, the
 * deadline and the payload rules. The deadline is a duration the product chose, so it waits on
 * the studio's clock seam (`useStudioClock`): a host rendering an embed frame by frame moves it,
 * and a re-render never pushes it back. This binding does only what React must: hold the engine
 * for the component's life, hand it the props after every render, and re-render when the cover
 * lifts. A server render reads the cover up.
 *
 * Nothing is disposed on unmount: unsubscribing parks the engine, which drops the deadline and
 * survives StrictMode tearing an effect down and setting it up again with the same object.
 *
 * @throws {MountayaElementsError} When `timeoutMs` is not a number of milliseconds from 0 to
 * 2,147,483,647.
 */
export const useEmbedReady = ({
  activeItineraryId,
  activeTerrain,
  configTerrain,
  configuredItineraryId,
  itineraryFailed,
  onReady,
  timeoutMs,
}: UseEmbedReadyOptions): UseEmbedReadyResult => {
  const clock = useStudioClock();

  const [engine] = useState(
    () =>
      new EmbedReadyEngine({
        activeItineraryId,
        activeTerrain,
        clock,
        configTerrain,
        configuredItineraryId,
        itineraryFailed,
        onReady,
        timeoutMs,
      }),
  );

  // Both arguments are stable for the engine's life. `useSyncExternalStore` subscribes to the
  // function it is handed, so a fresh closure per render would park and resume on every one, and
  // the subscription is the engine's lifecycle.
  const { covered } = useSyncExternalStore(
    useCallback((listener: () => void) => engine.subscribe(listener), [engine]),
    useCallback(() => engine.getSnapshot(), [engine]),
    serverSnapshot,
  );

  // After every render, with no dependency list: the configuration is read when a ready is
  // posted, so handing it over costs an assignment.
  useEffect(() => {
    const config: EmbedReadyConfig = {
      activeItineraryId,
      activeTerrain,
      configTerrain,
      configuredItineraryId,
      itineraryFailed,
      onReady,
    };
    engine.configure(config);
  });

  const onFramed = useCallback((bounds: BoundingBox | null) => engine.settle(bounds), [engine]);

  return { covered, onFramed };
};
