import { useEffect, useState } from "react";

import type { MountayaMap, MountayaMapOptions } from "@mountaya/elements";
import { OrganizationReadEngine, type OrganizationReadState } from "@mountaya/elements/style";

/** The organization a map is drawn for, as the read of it answered. */
type Organization = NonNullable<ReturnType<MountayaMap["getOrganization"]>>;

/** Where the read of a map's organization stands, and the organization once it answered. */
interface MountayaOrganizationRead {
  readonly read: OrganizationReadState;
  readonly organization: Organization | null;
}

/** The read of a client holding no publishable key, which reads nothing. */
const noKey: MountayaOrganizationRead = { organization: null, read: "no-key" };

/** A read sent and not yet answered. */
const waiting: MountayaOrganizationRead = { organization: null, read: "waiting" };

/** A read that failed or reached the transport's time budget, which no map waits past. */
const failed: MountayaOrganizationRead = { organization: null, read: "failed" };

/**
 * useMountayaOrganization reads the organization a map is drawn for, which its watermark, its
 * defaults and its accent are drawn from, once per publishable key and shared with every map of
 * that key (`map.organization.read`).
 *
 * A map that holds a `MountayaMap` reads through it, so the map holds the answer as its host reads
 * it; a surface that draws its map another way, as the studio's viewer does, reads through the
 * client's own key. A client holding no publishable key reads nothing.
 *
 * @param client The client the map draws its tiles with, where the surface holds no map.
 * @param map The map, where the surface holds one, which reads through its own client.
 * @returns Where the read stands, and the organization once it answered.
 */
export const useMountayaOrganization = (
  client: MountayaMapOptions["client"] | null | undefined,
  map?: MountayaMap | null | undefined,
): MountayaOrganizationRead => {
  // A stand-in client that projects no credential holds no key, and reads nothing.
  const publishableKey = client?.transport?.mapCredential?.publishableKey;
  // Waiting until the effect reads, which a map whose organization is held answers at once.
  const [state, setState] = useState<MountayaOrganizationRead>(waiting);

  useEffect(() => {
    let read: Promise<Organization>;
    if (map != null) {
      // The map reads through its own client, and refuses where that client holds no key. A load
      // that throws rather than refuses fails the read as a refusal does.
      try {
        read = map.loadOrganization();
      } catch {
        setState(failed);

        return;
      }
    } else if (client == null) {
      return;
    } else if (publishableKey === undefined || publishableKey === "") {
      setState(noKey);

      return;
    } else {
      read = OrganizationReadEngine.shared.read(client, publishableKey);
    }

    let live = true;
    read.then(
      (organization) => {
        if (live) {
          setState({ organization, read: "answered" });
        }
      },
      () => {
        if (live) {
          setState(failed);
        }
      },
    );

    return () => {
      live = false;
    };
  }, [client, map, publishableKey]);

  return state;
};
