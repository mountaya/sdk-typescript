"use client";

import { useEffect, useState } from "react";

import { useItinerary, useMountaya } from "@mountaya/client-react";
import { MapControls, MapView, useMountayaMap } from "@mountaya/elements-react";

/** A call for one itinerary that rejected, and what it said. */
interface Rejection {
  readonly itineraryId: string;
  readonly message: string;
}

interface DrawnItineraryProps {
  readonly itineraryId: string;
  /** Hears the call for `itineraryId` reject. */
  readonly onError: (rejection: Rejection) => void;
}

/** Draws the itinerary on the map it is placed in, and frames it. */
const DrawnItinerary = ({ itineraryId, onError }: DrawnItineraryProps) => {
  const map = useMountayaMap();

  useEffect(() => {
    if (map === null) {
      return;
    }

    // One call draws the itinerary and frames it: no closer than `maxZoom` however short it is,
    // and with no ease, since this is where the map opens and not a move a reader asked for. It
    // is a call of this component's own, so its failure rejects the call: `onError` and
    // `onAccessRequired` on the map carry only what no call could reject.
    const drawing = new AbortController();
    map
      .setItinerary(itineraryId, {
        fit: { duration: 0, maxZoom: 15, padding: 48 },
        signal: drawing.signal,
      })
      .catch((failure: unknown) => {
        // Aborting withdraws the call, which then rejects with the abort: a rejection that
        // arrives once the component has moved on says nothing about the itinerary on screen.
        if (!drawing.signal.aborted) {
          onError({
            itineraryId,
            message: failure instanceof Error ? failure.message : String(failure),
          });
        }
      });

    return () => drawing.abort();
  }, [itineraryId, map, onError]);

  return null;
};

/**
 * The itinerary's name over a map of it.
 *
 * `useItinerary` finds the read the server prefetched, so the server's render of this component
 * prints the name and the browser's first render requests nothing. The map is the part that
 * waits for the browser: `MapView` builds its canvas in an effect, and renders its controls and
 * the drawn itinerary on it once it is ready.
 */
export const ItineraryMap = ({ itineraryId }: { readonly itineraryId: string }) => {
  const mountaya = useMountaya();
  const { data: itinerary, error } = useItinerary(itineraryId);
  // A call for the itinerary on screen rejects, and the map reports a request of its own. The
  // first is about one itinerary and goes with it; the second stays until the map reports again.
  const [rejection, setRejection] = useState<Rejection | null>(null);
  const [report, setReport] = useState<string | null>(null);

  const problem =
    (rejection?.itineraryId === itineraryId ? rejection.message : null) ??
    report ??
    error?.message ??
    null;

  return (
    <main style={{ blockSize: "100dvh", display: "grid", gridTemplateRows: "auto 1fr" }}>
      <header>
        <h1>{itinerary?.name ?? "Loading…"}</h1>
        {problem === null ? null : <p role="alert">{problem}</p>}
      </header>
      <div style={{ position: "relative" }}>
        <MapView
          client={mountaya}
          onAccessRequired={({ status, url }) =>
            setReport(`The API answered ${status} for ${url}.`)
          }
          onError={(failure) => setReport(failure.message)}
        >
          <MapControls compass layers zoom />
          <DrawnItinerary itineraryId={itineraryId} onError={setRejection} />
        </MapView>
      </div>
    </main>
  );
};
