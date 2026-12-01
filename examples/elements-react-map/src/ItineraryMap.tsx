import { useEffect, useState } from "react";

import { useSessionToken } from "@mountaya/client-react";
import { Mountaya } from "@mountaya/client/browser";
import { MapControls, MapView, useMountayaMap } from "@mountaya/elements-react";

/**
 * Mints the session token. Minting takes the secret key, so your server does it: this endpoint
 * calls `POST /v1/sessions` with `{ publishable_key }` and returns the
 * `{ token, expires_at, user_id }` it receives. The hook asks again before the token expires, and after a mint that rejects.
 */
const mintSession = async () => {
  const response = await fetch("/api/mountaya-session");
  if (!response.ok) {
    throw new Error(`The session endpoint answered ${response.status}.`);
  }

  return response.json();
};

/** What a rejected call says, as a sentence the page can show. */
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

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
    // and with no ease, since this is where the itinerary opens and not a move a reader asked
    // for. The call is yours and rejects as calls do: `onError` and `onAccessRequired` on the map
    // carry only what no call of yours could reject.
    const drawing = new AbortController();
    map
      .setItinerary(itineraryId, {
        fit: { duration: 0, maxZoom: 15, padding: 48 },
        signal: drawing.signal,
      })
      .catch((error: unknown) => {
        // Aborting withdraws the call, which then rejects with the abort: an itinerary that is
        // not the one on screen is neither drawn nor framed, and says nothing about this one.
        if (!drawing.signal.aborted) {
          onError({ itineraryId, message: messageOf(error) });
        }
      });

    return () => drawing.abort();
  }, [itineraryId, map, onError]);

  return null;
};

interface ItineraryMapProps {
  readonly itineraryId: string;
  readonly publishableKey: string;
}

/**
 * The itinerary's map, under a session token that rotates.
 *
 * One client for the component's life, built over `session`: a request made before the first
 * token waits for it, so the itinerary's first read is the token's: the draft for a token naming
 * a member, and the last publication for one minted without `user_id`. A refresh reaches the next
 * tile and the next read with no client and no map rebuilt. The map mounts at once, and its
 * children render on it once it is ready, under a provider that states it.
 */
export const ItineraryMap = ({ itineraryId, publishableKey }: ItineraryMapProps) => {
  const { error, session } = useSessionToken({ mint: mintSession });
  const [mountaya] = useState(
    () => new Mountaya({ credential: { publishableKey, sessionToken: session } }),
  );
  // A call for the itinerary on screen rejects, and the map reports a request of its own. The
  // first is about one itinerary and goes with it; the second stays until the map reports again.
  const [rejection, setRejection] = useState<Rejection | null>(null);
  const [report, setReport] = useState<string | null>(null);

  // A mint that fails is tried again on a schedule, and says so until one lands.
  const problem =
    (rejection?.itineraryId === itineraryId ? rejection.message : null) ??
    report ??
    (error === undefined ? null : messageOf(error));

  return (
    <>
      <MapView
        client={mountaya}
        onAccessRequired={({ status, url }) => setReport(`The API answered ${status} for ${url}.`)}
        onError={(failure) => setReport(failure.message)}
      >
        <MapControls compass geolocate layers preferences zoom />
        <DrawnItinerary itineraryId={itineraryId} onError={setRejection} />
      </MapView>
      {problem === null ? null : <p role="alert">{problem}</p>}
    </>
  );
};
