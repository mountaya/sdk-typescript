import { useEffect, useState } from "react";

import type { MapClient } from "@mountaya/elements/map-client";

/** A client's answer as the hook holds it, with the client it belongs to. */
interface TilesAccess {
  readonly client: MapClient | null;
  readonly required: boolean;
}

/** What a client answers now: its standing refusal, and none for no client. */
const standingFor = (client: MapClient | null): TilesAccess => ({
  client,
  required: client?.isTilesAccessRequired() ?? false,
});

/**
 * useTilesAccessRequired reports whether the Tile API is refusing the map's tile fetches for
 * want of access.
 *
 * It subscribes to the client's two tiles-access signals. The map raises the first for a refusal
 * alone: a 401 for a credential the API does not accept, a 402 when the organization's agreement
 * does not include the Tile API, a 403 for a resource the credential may not read. A transient
 * tile failure never raises it. The map fetches tiles outside the REST client, so a refusal is
 * observable only on the renderer's error stream, and this hook is the application's end of that
 * seam: it flips the boolean an application reads to render its own access notice. The signal
 * carries no status, so an application that words a sign-in apart from a missing agreement
 * listens to `accessrequired` on the `MountayaMap` instead, which reports every refusal.
 *
 * The flag starts from the client's standing answer, `isTilesAccessRequired`, read in the
 * render that first holds the client and again as the hook subscribes, and follows the two
 * signals from there. The client keeps that answer from its construction, so a refusal among
 * the map's first requests, which go out before a host is handed the client, raises the flag
 * at once where a subscription alone would have missed it. A refusal raises the flag, and it
 * comes down when the client reports them over, which is when every source the API was
 * refusing has since loaded a tile. So a 401 on one tile sent with a session token that had
 * just expired clears with the next tile sent with the fresh one, and an account whose every
 * tile is refused keeps the flag up, steady between refused fetches.
 *
 * The subscriptions end on unmount and when the client changes, and a client passed next, or
 * passed again, starts from its own standing answer.
 *
 * @param client The map's command surface, or `null` while no map is mounted.
 * @returns `true` while a refusal of access stands for this client, and `false` while none
 *   does and while `client` is `null`.
 */
export const useTilesAccessRequired = (client: MapClient | null): boolean => {
  // The answer with the client it belongs to, where a bare boolean would be read by whichever
  // client is passed next.
  const [held, setHeld] = useState(() => standingFor(client));
  // Adjusted during render rather than in an effect, so the first render that holds a client
  // reads that client's standing answer and never the one before it.
  const access = held.client === client ? held : standingFor(client);
  if (access !== held) {
    setHeld(access);
  }

  useEffect(() => {
    if (client === null) {
      return;
    }

    const settle = (required: boolean) => () =>
      setHeld((current) =>
        current.client === client && current.required === required ? current : { client, required },
      );

    // The first signal fires each time the Tile API refuses a fetch for want of access, so the
    // flag stays up between refused fetches. The second fires once they are over.
    const offRequired = client.onTilesAccessRequired(settle(true));
    const offRestored = client.onTilesAccessRestored(settle(false));
    // Read once more, now that the signals are heard: a refusal that began or ended between
    // the render and this effect was reported to nobody.
    settle(client.isTilesAccessRequired())();

    return () => {
      offRequired();
      offRestored();
    };
  }, [client]);

  return client !== null && access.required;
};
