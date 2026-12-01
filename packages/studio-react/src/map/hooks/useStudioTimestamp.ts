import { useEffect, useRef } from "react";

import { useMountayaLayersManifest } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/editor";
import { DEGREES_PER_TURN } from "@mountaya/elements/units";
import {
  HILLSHADE_OVERLAY_SLUG,
  overlayInstant,
  timestampedSources,
  ZONE_TIME_REFERENCE_INTERVAL_MS,
  zoneTimeReferenceSeconds,
} from "@mountaya/studio";
import { solarPosition } from "@mountaya/studio/time";

import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioClock } from "../../headless/providers/studio.js";
import { useStudioOverlaysEntitled } from "./useStudioOverlaysEntitled.js";

/**
 * StampedTiles is the tile urls this hook wrote last, by source, with the map and the overlay
 * they were written for.
 */
interface StampedTiles {
  readonly client: MapClient;
  readonly overlay: string | null;
  /** Each source's urls as written, joined, so two writes compare as one string. */
  readonly urls: Map<string, string>;
}

/**
 * useStudioTimestamp applies the store's overlay timestamp to everything on the map that
 * depends on the time. A null timestamp means now.
 *
 * These surfaces follow the one `overlayTimestamp` value:
 *
 * - **Server-timestamped tiles.** `timestampedSources` in `@mountaya/studio` answers the
 *   active overlay's sources with tile urls for the instant, and each is swapped in place with
 *   `setSourceTiles`, so the layer refetches with no remove and add. A source handed the urls
 *   it holds would fetch every tile again, so the urls written last are kept and an unchanged
 *   set is not written: with none pinned the instant is the clock's minute, and a manifest read
 *   again or a hillshade switched inside that minute keeps the tiles. The zones are never among
 *   them: they are styled by time on the client, below.
 * - **The hillshade's light.** The sun's azimuth at the instant and at the map's center is the
 *   illumination direction, to the whole degree. It is computed again on a timestamp change, on
 *   the hillshade's switch and on every camera move, since the sun's bearing depends on where
 *   the map looks, and written when the whole degree changes.
 * - **The zone time reference.** `zoneTimeReferenceSeconds` answers the instant the zone layers
 *   evaluate each zone's window against. A pinned instant is written once and stays. With none
 *   pinned it follows the clock seam: it is asked again as each minute turns and on every
 *   camera move, and written when it differs from the last one written. A clock that stands
 *   still while its timers run is asked less and less often, down to once a minute, and a
 *   clock that reads no instant is asked once a minute.
 *
 * **A camera move writes nothing by itself.** A pan fires this hook's listeners once per frame,
 * and each write restyles layers: a zone time written per frame rewrites the zone filters for
 * as long as the camera moves, and an illumination written per frame repaints the relief for a
 * direction that has not changed. Each is compared with the last value written first.
 *
 * **One moment for the three.** `overlayInstant` of `@mountaya/studio` answers it for the tiles
 * and the light, as it does for the "as of" line of the right-click menu: a pinned instant is
 * itself, and with none pinned it is the start of the minute the clock seam reads, which is
 * the zone time reference. So a host that replays a past session shows that
 * session's weather, sun and zones together, and a clock that reads no instant shows none. The
 * tiles and the light are read when the overlay, the pin or the hillshade changes, and are not
 * moved by the minute's tick: a tile set fetched again every minute is a cost no reader asked
 * for.
 *
 * An overlay's tiles are rewritten only for a viewer who holds `map-overlays`, read live off the
 * studio's context, which states the viewer.
 *
 * The store is the source of truth: tools write it, and this hook renders it on the map. A
 * base-map switch is the map client's to handle. It replays the timestamped tiles and applies
 * the last illumination and zone reference again across the style reload, so nothing here runs
 * on a terrain change.
 *
 * @param client The map to apply the time to, or null while none is mounted.
 */
export const useStudioTimestamp = (client: MapClient | null): void => {
  const overlaysEntitled = useStudioOverlaysEntitled();
  const clock = useStudioClock();
  const { manifest: layers } = useMountayaLayersManifest();
  const { activeEnrichments, activeOverlay, overlayTimestamp } = useUiStoreShallow((state) => ({
    activeEnrichments: state.activeEnrichments,
    activeOverlay: state.activeOverlay,
    overlayTimestamp: state.overlayTimestamp,
  }));

  const hillshadeActive = activeEnrichments.includes(HILLSHADE_OVERLAY_SLUG);

  // The urls written last. Another map, or another overlay, starts from nothing: an overlay
  // switched away from and back to has its sources mounted again as the manifest states them.
  const stampedRef = useRef<StampedTiles | null>(null);

  useEffect(() => {
    if (!client || !layers) {
      return;
    }

    // One instant for the tiles and the light, so they show the same moment.
    const instant = overlayInstant(
      overlayTimestamp === null ? null : new Date(overlayTimestamp),
      clock.now(),
    );
    if (instant === null) {
      return;
    }

    if (stampedRef.current?.client !== client || stampedRef.current.overlay !== activeOverlay) {
      stampedRef.current = { client, overlay: activeOverlay, urls: new Map() };
    }

    const stamped = stampedRef.current.urls;
    for (const source of timestampedSources(
      layers,
      overlaysEntitled ? activeOverlay : null,
      instant,
    )) {
      const urls = source.tiles.join("\n");
      if (stamped.get(source.sourceId) !== urls) {
        stamped.set(source.sourceId, urls);
        client.setSourceTiles(source.sourceId, source.tiles);
      }
    }

    if (!hillshadeActive) {
      return;
    }

    // The direction last written by this run of the effect, so a new instant or a switched-on
    // hillshade always writes once and a camera move writes only a direction that changed.
    let litFrom: number | null = null;
    const applyIllumination = (): void => {
      // The azimuth is in degrees clockwise from north, which is the map-anchored direction a
      // hillshade layer is lit from (0 is north, 90 east). A whole degree is finer than the
      // shading shows, and a turn wraps to 0, the layer's own range.
      const { azimuth } = solarPosition(instant, client.getViewport().center);
      const direction = Math.round(azimuth) % DEGREES_PER_TURN;
      if (direction === litFrom) {
        return;
      }

      litFrom = direction;
      client.setHillshadeIllumination(direction);
    };

    applyIllumination();

    return client.onViewportChange(applyIllumination);
  }, [clock, client, layers, activeOverlay, overlayTimestamp, hillshadeActive, overlaysEntitled]);

  // Keyed on the client and the timestamp alone, never on the manifest: the client records the
  // reference whether or not zone layers are mounted yet, and applies it when they are.
  useEffect(() => {
    if (!client) {
      return;
    }

    let written: number | null = null;
    const apply = (): void => {
      const reference = zoneTimeReferenceSeconds(overlayTimestamp, clock.now());
      // Object.is, so a reference that is not a number (a clock that reads no instant) is
      // written once and not once per tick and per camera frame: NaN never equals itself.
      if (Object.is(reference, written)) {
        return;
      }

      written = reference;
      client.setZoneTimeReference(reference);
    };

    apply();

    // A pinned instant is the moment the reader chose, so nothing moves it: no tick, and no
    // camera listener.
    if (overlayTimestamp) {
      return;
    }

    // One tick as each minute turns, through the clock seam: "now" is the instant the zones
    // are read against, which a host replaying a session or rendering a past moment moves.
    // Each run waits out what is left of the clock's minute and then arms the next, so a timer
    // that fires a moment early is followed by one on the turn, and a slow run cannot stack.
    const untilTurn = (): number => {
      const sinceTurn = clock.now() % ZONE_TIME_REFERENCE_INTERVAL_MS;

      // A clock that reads no instant (NaN, or an infinite one) has no turn to wait for, and a
      // wait that is not a number is one a platform timer runs at once. It waits a whole minute.
      return Number.isFinite(sinceTurn)
        ? ZONE_TIME_REFERENCE_INTERVAL_MS - sinceTurn
        : ZONE_TIME_REFERENCE_INTERVAL_MS;
    };

    let cancelTick: () => void = () => undefined;
    let stopped = false;
    const armTick = (delayMs: number): void => {
      const armedAt = clock.now();

      cancelTick = clock.after(delayMs, () => {
        if (stopped) {
          return;
        }

        apply();

        // A clock that stood still while its timer ran has no turn to wait for: a host that
        // pins "now" and leaves the timers to the platform, or a replay that is paused. What is
        // left of its minute is what was left before, and waiting that out again is a timer as
        // often as the remainder is short. So a wait the clock stood still through is followed
        // by one twice as long, up to a whole minute, the rate the tick has on a clock that
        // moves. It is not a whole minute at once: a moving clock also reads the millisecond
        // it was armed in when a timer of one fires early, and its turn is then a moment away.
        const stoodStill = clock.now() === armedAt;
        armTick(stoodStill ? Math.min(delayMs * 2, ZONE_TIME_REFERENCE_INTERVAL_MS) : untilTurn());
      });
    };

    armTick(untilTurn());
    const detachMove = client.onViewportChange(apply);

    return () => {
      stopped = true;
      cancelTick();
      detachMove();
    };
  }, [clock, client, overlayTimestamp]);
};
