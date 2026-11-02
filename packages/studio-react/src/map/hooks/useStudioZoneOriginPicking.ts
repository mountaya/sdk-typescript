import { useEffect, useMemo, useRef } from "react";

import { EDIT_CROSS_CURSOR } from "@mountaya/elements";
import type { MapClient, PointPickChange } from "@mountaya/elements/editor";

import { useEscapeKey } from "../../headless/hooks/useEscapeKey.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { keyTakenNearer } from "../rules/nearerEscape.js";
import { type EditEngineConfig, useStudioEditEngine } from "./useStudioEditEngine.js";
import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["editing"] as const;

/**
 * useStudioZoneOriginPicking owns the live interaction layer of the zone panel's
 * reachability origin pick, active only while the store's `zoneOriginPicking` flag
 * is armed.
 *
 * It is the zone-family counterpart of {@link useStudioSuggestionPicking} and
 * {@link useStudioSplitPicking}, and it follows their shape exactly rather than
 * generalizing them: each surface owns its own store flag and its own arm/resolve/
 * cancel tools, so a pick can never be armed for one surface and resolved into
 * another's state.
 *
 * It arms the engine in its own effect and runs the cursor → tooltip → subscribe
 * lifecycle through the shared {@link useStudioEditEngine} driver, with the two
 * differences that fit a raw point pick rather than a draft edit:
 * - it passes NO `family`/`buildCommitInput`, so the driver binds no editing
 *   keyboard (a point pick has no draft to commit, undo, or redo). The one key it
 *   honors is Esc-to-cancel, bound here as a window listener so a pick is never
 *   sticky;
 * - its `disarm` disposes the engine (`client.endPointPick()`), because the
 *   point-pick engine is begun by THIS hook rather than by a tool path.
 *
 * The pick is one-shot: a click dispatches studio.zone.setOrigin, whose store
 * setter also clears the picking flag, so the driver's `enabled` gate flips false
 * and the whole lifecycle tears down with no explicit stop call.
 *
 * @param client The map to pick on, or null while none is mounted.
 */
export const useStudioZoneOriginPicking = (client: MapClient | null): void => {
  const { bus, context } = useStudioMapEditSeams();
  const words = useStudioScopedStrings(SECTIONS);

  // Narrow selector: the layer arms and tears down purely on the picking flag, so
  // no other zone-create field churns it.
  const picking = useUiStore((state) => state.zoneOriginPicking);

  // The pointer-follow tooltip's text, held in a ref so the per-frame text closure
  // reads the latest locale without re-running the lifecycle.
  const tooltipTextRef = useRef("");

  // The driver's config shape carries a hint ref even for a single-line tooltip;
  // this surface never drives it (the driver clears it on teardown).
  const tooltipHintRef = useRef<((text: string | null) => void) | null>(null);

  // Keep the captured tooltip string current as the language changes without
  // re-running the lifecycle: the controller reads the ref per frame.
  useEffect(() => {
    tooltipTextRef.current = words.editing.zonePickOrigin;
  }, [words]);

  // The arming effect: begin the point-pick engine when a pick is armed. The
  // client owns the idempotency, and the engine is disposed in the driver's
  // `disarm`, so this effect arms but never tears down directly.
  useEffect(() => {
    if (!client || !picking) {
      return;
    }

    client.beginPointPick({ target: "origin" });
  }, [client, picking]);

  // Esc cancels an armed pick. The authoring keyboard's Esc lives in the shared
  // driver, but this surface takes no `family`, so it binds its own one-key
  // listener: window-level so an Esc reaches the tool even when focus sits on the
  // map canvas, and gated on an armed pick so it is inert otherwise.
  useEscapeKey(
    (event) => {
      // A press a nearer surface took is that surface's (`keyTakenNearer`).
      if (keyTakenNearer(event)) {
        return;
      }

      event.preventDefault();
      void bus.dispatch(context, "studio.zone.cancelOriginPick", {});
    },
    client !== null && picking,
  );

  // The point-pick config for the shared driver. Rebuilt each render; the driver
  // reads it through a ref and re-runs only on the `deps` below, so an unchanged
  // pick never churns the lifecycle.
  const config = useMemo<EditEngineConfig>(
    () => ({
      // bus/ctx ride for the config shape; the driver only reads them to bind the
      // editing keyboard, which this surface omits (no `family`).
      bus,
      ctx: context,
      // The shared editing cross (the same cursor a segment edit locks) reads as
      // "click the map to place a point".
      cursor: EDIT_CROSS_CURSOR,
      // disarm disposes the engine THIS hook armed, as the driver's last teardown
      // step, so the engine comes off in lockstep with the cursor + tooltip.
      disarm: (mapClient) => {
        mapClient.endPointPick();
      },
      // The engine → store seam: each click emits a [lng, lat] the setOrigin tool
      // writes. That tool also clears the picking flag, which disarms the whole
      // lifecycle: the placement and the teardown are one event.
      subscribeDraft: (mapClient) =>
        mapClient.onPointPickChange((change: PointPickChange) => {
          void bus.dispatch(context, "studio.zone.setOrigin", { lngLat: change.lngLat });
        }),
      // Single-line tooltip: no secondary hint.
      tooltipHintRef,
      tooltipPrimaryText: () => tooltipTextRef.current,
    }),
    [bus, context],
  );

  // The shared driver runs cursor → tooltip → subscribe and its exact inverse,
  // with the engine dispose folded into `disarm`. Enabled only while the map is
  // live and a pick is armed.
  const enabled = client !== null && picking;
  useStudioEditEngine(client, enabled, config, [bus, context, picking]);
};
