import { useEffect, useMemo, useRef } from "react";

import { EDIT_CROSS_CURSOR } from "@mountaya/elements";
import { useLatestRef } from "@mountaya/elements-react";
import type { MapClient, PointPickChange } from "@mountaya/elements/editor";
import { selectSuggestionSession } from "@mountaya/studio";

import { useEscapeKey } from "../../headless/hooks/useEscapeKey.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { keyTakenNearer } from "../rules/nearerEscape.js";
import { type EditEngineConfig, useStudioEditEngine } from "./useStudioEditEngine.js";
import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["editing"] as const;

/**
 * SuggestPickingTexts are the localized one-liners the picking tooltip shows,
 * captured once per locale so the high-frequency pointer-move path writes text
 * without touching the i18n runtime each frame. The two entries cover the two
 * endpoints a pick can be arming: the start point (always pickable) and the end
 * point (a point-to-point route only).
 */
interface SuggestPickingTexts {
  setEnd: string;
  setStart: string;
}

/**
 * useStudioSuggestionPicking owns the live interaction layer of the suggest flow's start/end
 * point pick, active only while the open suggest session's `picking` slot names an endpoint.
 *
 * It is the human + agent shared surface seen from the app: it arms off `session.picking`
 * (which the beginPick / cancelPick / setStart / setEnd tools open and close), and every
 * coordinate it captures dispatches through the bus, so a human clicking the map and the
 * agent setting a point drive one mutation surface.
 *
 * It splits the same way the waypoint hook does (arm the engine in its own effect, run the
 * cursor → tooltip → subscribe lifecycle through the shared {@link useStudioEditEngine}
 * driver), with two differences that fit a raw point pick rather than a draft edit:
 * - it passes NO `family`/`buildCommitInput`, so the driver binds no editing
 *   keyboard (a point pick has no draft to commit, undo, or redo). The one key
 *   the pick honors is Esc-to-cancel, bound here as a small window listener that
 *   dispatches `cancelPick`, so a pick is never sticky;
 * - its `disarm` disposes the engine (`client.endPointPick()`). UNLIKE the
 *   authoring families, whose engine the tool path disposes, the point-pick
 *   engine is begun by THIS hook's arming effect, so this hook also owns tearing
 *   it down. The driver runs `disarm` as the last teardown step, so the engine
 *   comes off in lockstep with the cursor + tooltip.
 *
 * The pick is one-shot: a click dispatches setStart/setEnd, which clear
 * `session.picking`, so the driver's `enabled` gate flips false and the whole lifecycle
 * (including the engine dispose) tears down with no explicit "stop picking" call on
 * placement.
 *
 * @param client The map to pick on, or null while none is mounted.
 */
export const useStudioSuggestionPicking = (client: MapClient | null): void => {
  const { bus, context } = useStudioMapEditSeams();
  const words = useStudioScopedStrings(SECTIONS);

  // Narrow selector: the layer arms/tears down purely on the picking slot, which
  // beginPick sets and setStart/setEnd/cancelPick clear. No other session field
  // gates the pick, so a candidate select or a distance edit never churns it.
  const picking = useUiStore((state) => selectSuggestionSession(state)?.picking ?? null);

  // The pointer-follow tooltip's text, held in a ref so the per-frame text
  // closure reads the latest locale without re-running the lifecycle. The
  // waypoint hook keeps its texts the same way.
  const textsRef = useRef<SuggestPickingTexts>({ setEnd: "", setStart: "" });

  // The live target, read by the tooltip's per-frame text closure and the draft
  // subscription's dispatch branch through a ref, so each reads the target of the
  // render that committed. A flip of start and end arms the pick again under the new
  // target, and the lifecycle with it.
  const pickingRef = useLatestRef(picking);

  // The waypoint hook holds a hint ref to satisfy the driver's config shape even
  // though its tooltip is single-line; the picking tooltip is single-line too, so
  // its hint ref is likewise never driven (the driver clears it on teardown).
  const tooltipHintRef = useRef<((text: string | null) => void) | null>(null);

  // Keep the captured tooltip strings current as the language changes, without
  // re-running the lifecycle: the controller reads textsRef per frame. An armed
  // pick relabels on a language switch.
  useEffect(() => {
    textsRef.current = {
      setEnd: words.editing.suggestPickEnd,
      setStart: words.editing.suggestPickStart,
    };
  }, [words]);

  // The arming effect: begin the point-pick engine when a pick is armed. The
  // client owns the idempotency (re-arming a live pick is a no-op), so a flip
  // start↔end re-fires a single beginPointPick that the engine reconciles
  // in place. The engine is disposed in the driver's `disarm` (endPointPick), so
  // this effect arms but never tears it down directly. It keys off (client,
  // picking): a fresh target re-arms, a cleared slot triggers the driver's
  // teardown (which disposes the engine) rather than a dispose here.
  useEffect(() => {
    if (!client || picking === null) {
      return;
    }

    client.beginPointPick({ target: picking });
  }, [client, picking]);

  // Esc cancels an armed pick. The authoring keyboard's Esc lives in the shared
  // driver, but the point pick takes no `family`, so it binds its own one-key
  // listener here: window-level so an Esc reaches the tool even when focus sits
  // on the map canvas, and gated on an armed pick so it is inert otherwise.
  // cancelPick clears the picking slot, which tears the lifecycle (and the
  // engine) down through the driver's `enabled` gate.
  useEscapeKey(
    (event) => {
      // A press a nearer surface took is that surface's (`keyTakenNearer`).
      if (keyTakenNearer(event)) {
        return;
      }

      event.preventDefault();
      void bus.dispatch(context, "studio.itinerary.suggest.cancelPick", {});
    },
    client !== null && picking !== null,
  );

  // The point-pick config for the shared driver. Rebuilt each render; the driver
  // reads it through a ref and re-runs only on the `deps` below (the picking
  // slot), so an unchanged pick never churns the lifecycle. No `family` /
  // `buildCommitInput`: a point pick has no draft, so the driver binds no
  // editing keyboard.
  const config = useMemo<EditEngineConfig>(
    () => ({
      // bus/ctx ride for the config shape; the driver only reads them to bind the
      // editing keyboard, which this surface omits (no `family`).
      bus,
      ctx: context,
      // The shared editing cross (the same cursor a segment edit locks) reads as
      // "click the map to place a point".
      cursor: EDIT_CROSS_CURSOR,
      // disarm disposes the engine THIS hook armed. The authoring families leave
      // disposal to the tool path; the point-pick engine has no tool that disposes
      // it, so the hook that began it tears it down here, as the driver's last
      // teardown step.
      disarm: (mapClient) => {
        mapClient.endPointPick();
      },
      // The engine → session seam: each click emits a [lng, lat]; dispatch the
      // setter for the endpoint the pick is arming, read through the ref so a
      // start↔end flip routes the next click without re-attaching. The setter
      // clears the picking slot (one-shot), which disarms the whole lifecycle.
      subscribeDraft: (mapClient) =>
        mapClient.onPointPickChange((change: PointPickChange) => {
          void bus.dispatch(
            context,
            pickingRef.current === "end"
              ? "studio.itinerary.suggest.setEnd"
              : "studio.itinerary.suggest.setStart",
            { lngLat: change.lngLat },
          );
        }),
      // Single-line tooltip: no secondary hint.
      tooltipHintRef,
      tooltipPrimaryText: () =>
        pickingRef.current === "end" ? textsRef.current.setEnd : textsRef.current.setStart,
    }),
    [bus, context, pickingRef],
  );

  // The shared driver runs cursor → tooltip → subscribe and its exact inverse,
  // with the engine dispose folded into `disarm`. Enabled only while the map is
  // live and a pick is armed, re-running on the picking slot. A placement clears
  // the slot (setStart/setEnd), so `enabled` flips false and the lifecycle,
  // engine included, tears down.
  const enabled = client !== null && picking !== null;
  useStudioEditEngine(client, enabled, config, [bus, context, picking]);
};
