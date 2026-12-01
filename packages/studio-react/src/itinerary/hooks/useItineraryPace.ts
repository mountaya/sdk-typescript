import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import type { ItinerarySurface, StudioToolContext } from "@mountaya/studio";
import {
  type ItineraryPaceConfig,
  ItineraryPaceEngine,
  type ItineraryPaceResult,
} from "@mountaya/studio/engines";

import { useStudioToolContext } from "../../headless/providers/studio.js";

/**
 * serverSnapshot is the answer a server render reads: none, because nothing subscribes and no
 * request is made there. A constant, so React reads one identity for every call.
 */
const serverSnapshot = (): null => null;

/**
 * PaceRoute is the route a pace answer is for: the client asked, the itinerary, the state of it
 * the answer was asked about and the surface it is read on. The rate is no part of it, since an
 * answer is kept on screen across a rate step.
 */
type PaceRoute = Pick<ItineraryPaceConfig, "client" | "itineraryId" | "revision" | "surface">;

/**
 * sameRoute says whether two routes ask about one state of one itinerary, through one client, on
 * one surface.
 */
const sameRoute = (a: PaceRoute, b: PaceRoute): boolean =>
  a.client === b.client &&
  a.itineraryId === b.itineraryId &&
  a.revision === b.revision &&
  a.surface === b.surface;

/**
 * useItineraryPace resolves the reader's OWN pace into the re-timed figures the profile
 * overlays: the itinerary's total at that rate, and every segment's duration and resolved speed
 * band, keyed by the segment's own id. It answers null while no rate is set, which restores the
 * author's committed figures with no request.
 *
 * The machine is `ItineraryPaceEngine` in `@mountaya/studio/engines`, which holds the debounce,
 * the answers already given and the rule for what shows while the next one is asked for. This
 * binding does only what React must: hold the engine for the component's life, hand it the
 * props, and re-render when its answer changes.
 *
 * `configure` runs after every render with no dependency list, because the engine is what knows
 * which change is a new question; an unchanged one costs a comparison. The route the engine was
 * last handed is state the same effect writes, so a render reads it as React does any state. The
 * render that carries a change comes before that effect, so it answers for its own props rather
 * than the engine's previous question: across a rate step it shows the previous answer, as the
 * engine goes on to, and across a change of itinerary, surface or client it shows null until the
 * new answer lands. A server render answers null.
 *
 * Nothing is disposed on unmount: unsubscribing parks the engine, which is the teardown that
 * survives StrictMode tearing an effect down and setting it up again with the same object.
 */
export const useItineraryPace = (
  itineraryId: string | null,
  speedKmh: number | null,
  surface?: ItinerarySurface,
  revision?: string | number,
): ItineraryPaceResult | null => {
  const context = useStudioToolContext<StudioToolContext>();
  const client = context.api?.client;

  const [engine] = useState(
    () => new ItineraryPaceEngine({ client, itineraryId, revision, speedKmh, surface }),
  );
  // The route the engine was last handed: the one it was built with, then the one the effect
  // below hands it.
  const [configured, setConfigured] = useState<PaceRoute>(() => ({
    client,
    itineraryId,
    revision,
    surface,
  }));

  // Both arguments are stable for the engine's life. `useSyncExternalStore` subscribes to the
  // function it is handed, so a fresh closure per render would park and resume on every one,
  // and the subscription is the engine's lifecycle.
  const pace = useSyncExternalStore(
    useCallback((listener: () => void) => engine.subscribe(listener), [engine]),
    useCallback(() => engine.getSnapshot(), [engine]),
    serverSnapshot,
  );

  // oxlint-disable-next-line react/exhaustive-deps -- it runs after every render on purpose, and an equal route writes nothing.
  useEffect(() => {
    engine.configure({ client, itineraryId, revision, speedKmh, surface });
    // The state answers the previous route while it stands, so a rate step writes nothing.
    setConfigured((previous) => {
      const next: PaceRoute = { client, itineraryId, revision, surface };

      return sameRoute(previous, next) ? previous : next;
    });
  });

  // The engine's answer is for the route it was last asked about. A render asking about that
  // route at another rate reads it, as the engine keeps it on screen across a rate step; a render
  // asking about another route, or about none, reads null.
  const asked = sameRoute(configured, { client, itineraryId, revision, surface });

  return asked && speedKmh !== null ? pace : null;
};
