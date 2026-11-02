import { useCallback, useEffect, useMemo, useRef } from "react";

import { EDIT_CROSS_CURSOR } from "@mountaya/elements";
import { groundMetersPerPixel } from "@mountaya/elements/camera";
import type { MapClient, PointPickChange, ProfileMarkerIcon } from "@mountaya/elements/editor";
import { formatDistance, type UnitFormatOptions } from "@mountaya/elements/profile";
import {
  itineraryEmphasisFor,
  SPLIT_PICK_TOLERANCE_PX,
  segmentLengthMeters,
  selectSegmentSplitPick,
  splitPickVerdict,
} from "@mountaya/studio";

import { useEscapeKey } from "../../headless/hooks/useEscapeKey.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useStudioEditorRoot } from "../../internal/providers/studioEditorRoot.js";
import { type ActivityBadgeColors, activityBadgeOf } from "../../primitives/rules/activityBadge.js";
import { keyTakenNearer } from "../rules/nearerEscape.js";
import { type EditEngineConfig, useStudioEditEngine } from "./useStudioEditEngine.js";
import { useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["editing"] as const;

/**
 * splitPinOf is the studio's own split pin in one scheme's badge colours: the scissors glyph on the
 * neutral chip the elevation chart's activity pin carries, turned a quarter clockwise so the blades
 * sit across the line they are about to cut. The glyph, not the hue, names the gesture.
 */
const splitPinOf = (badge: ActivityBadgeColors): ProfileMarkerIcon => ({
  background: badge.background,
  color: badge.color,
  glyph: "split",
  rotate: 90,
});

/** UseStudioSplitPickingOptions is what a surface states to {@link useStudioSplitPicking}. */
export interface UseStudioSplitPickingOptions {
  /**
   * The head the shared follow-marker wears while a split pick is armed.
   *
   * Hoist it rather than building one per render: the pin's dispatch is rebuilt when it changes.
   *
   * @default The studio's scissors on the activity badge's chip, in the colours of the scheme the
   *   studio's root states as the pick is armed.
   */
  readonly splitPinIcon?: ProfileMarkerIcon | undefined;
  /**
   * The units the tooltip states how far along the segment the cut lands in.
   * @default the viewer's units, `useStudioUnits()`
   */
  readonly units?: UnitFormatOptions | undefined;
}

/**
 * useStudioSplitPicking turns a map click into a segment split while a split pick is armed.
 *
 * The row menu's "Split segment" arms it on a segment; the next click anywhere on the map is
 * handed to the pick tool, which projects it onto THAT segment's line and converts the
 * projection into a fraction of its length.
 *
 * The click does not have to land ON the line. Aiming exactly at a two-pixel line is
 * a poor gesture, and the projection is what makes it unnecessary: pointing NEAR the
 * route is enough, because the fraction is derived from the nearest location on the
 * line rather than from the coordinate itself. It is near, not anywhere: the tool
 * refuses a point beyond the same reach this hook previews, and one that lands on an
 * endpoint, where the gesture has no meaning.
 *
 * The gesture is previewed rather than guessed at. While it is armed:
 * - the target segment is the only bright line on the map, so "the route" names ONE
 *   of them;
 * - the pin the elevation chart uses sits on the line at the projection, so the cut
 *   point is visible before the click rather than described after it;
 * - the tooltip reads how far along the segment the cut lands, and turns warning-toned
 *   with "move closer" the moment the pointer leaves the reach the click will be
 *   judged by.
 * All three come off together in `disarm`, so a cancelled pick leaves no paint behind,
 * and the pin also comes off when the pointer merely LEAVES the canvas, because the
 * frame loop that paints it stops there and would otherwise strand it on the route
 * while the pointer sits over a panel.
 *
 * It rides the map's point-pick engine rather than a bare click subscription, which
 * is what makes the armed state VISIBLE: the studio's shared edit-engine
 * driver locks the editing cross and mounts the pointer-following tooltip for as
 * long as the pick is armed, so the map plainly reads as waiting for a click. It is
 * the same shape the suggest flow's endpoint pick takes, with two differences that
 * belong to a raw point pick rather than a draft edit:
 * - it passes NO `family`/`buildCommitInput`, so the driver binds no editing
 *   keyboard (there is no draft to commit, undo, or redo). The one key the pick
 *   honors is Esc-to-cancel, bound here as a window-level listener so it reaches
 *   the tool even while focus sits on the map canvas;
 * - its `disarm` disposes the engine (`client.endPointPick()`), because the engine
 *   is armed by THIS hook rather than by a tool, so this hook also owns tearing it
 *   down. The driver runs `disarm` last, so the engine comes off in lockstep with
 *   the cursor + tooltip.
 *
 * The pick is one-shot: a click dispatches splitPickSet, which disarms before it
 * chains into the split's confirm prompt, so the driver's `enabled` gate flips false
 * and the whole lifecycle tears down without an explicit stop call. With nothing
 * armed the hook holds no listener, no cursor lock, and no tooltip at all, so an
 * ordinary studio session pays nothing for it.
 *
 * @param client The map to pick on, or null while none is mounted.
 * @param options The pin the pick wears, and the units its tooltip reads in. Omitted, the pick
 *   wears the studio's own pin and reads in the viewer's units.
 */
export const useStudioSplitPicking = (
  client: MapClient | null,
  options?: UseStudioSplitPickingOptions | undefined,
): void => {
  const statedPin = options?.splitPinIcon;
  const viewerUnits = useStudioUnits();
  const unitFormat = options?.units ?? viewerUnits;
  const studioRootRef = useStudioEditorRoot();
  const { bus, context } = useStudioMapEditSeams();
  const words = useStudioScopedStrings(SECTIONS);

  const reportFailure = useStudioFailureAlert();

  // Narrow selector: the lifecycle arms and tears down purely on the arm/disarm
  // flip, and reading the id (not the pick object) keeps the trigger a primitive,
  // so a store write that reseats an equal pick never churns the engine.
  const segmentId = useUiStore((state) => selectSegmentSplitPick(state)?.segmentId ?? null);

  // The armed segment itself, resolved ONCE per arm rather than per frame. The chain is
  // scanned linearly and the readout runs at the refresh rate, so leaving the lookup in
  // the frame closure walks the whole chain sixty times a second to find a row that
  // moves only when the pick is re-armed or the itinerary is replaced. The selector
  // hands back the stored segment object, whose identity is stable across unrelated
  // store writes.
  const segment = useUiStore(
    (state) => state.activeItinerary?.segments.find((entry) => entry.id === segmentId) ?? null,
  );
  // Its length is measured once per arm for the same reason. The readout's head distance scales
  // it by the verdict's fraction on every frame, and the verdict already walks the line itself.
  const armed = useMemo(
    () =>
      segment === null
        ? null
        : { geojson: segment.geojson, lengthMeters: segmentLengthMeters(segment.geojson) },
    [segment],
  );
  const armedRef = useRef(armed);
  useEffect(() => {
    armedRef.current = armed;
  }, [armed]);

  // The pointer-follow tooltip's copy, held in a ref so the per-frame text closure
  // reads the latest locale without re-running the lifecycle: the same posture the
  // suggest pick and the waypoint edit take.
  const hintRef = useRef("");

  // The last pointer position over the map, held in a ref rather than state: it
  // changes many times per frame and nothing renders on it; the tooltip's own frame
  // loop reads it when it is about to paint.
  const pointerRef = useRef<[number, number] | null>(null);

  // Whether the pointer currently sits within reach of the line, so the tooltip can
  // switch to its warning register before the click is spent finding out.
  const inReachRef = useRef(true);

  // The pin coordinate the last frame dispatched, so a frame that resolves to the same
  // place dispatches nothing. Without it the readout fires a bus dispatch on EVERY
  // animation frame (a Zod parse, a capability check, and a store write at 60 Hz),
  // including the null it would otherwise re-send for as long as the pointer sits out
  // of reach. `undefined` means nothing has been dispatched yet, which is distinct from
  // the `null` that means "the pin is off".
  const pinnedRef = useRef<[number, number] | null | undefined>(undefined);

  // The studio's own pin in the scheme its root states, resolved as a pick is armed: the root is
  // attached by then, and one arm wears one pin.
  const schemePinRef = useRef<ProfileMarkerIcon | null>(null);

  // The driver mirrors the tooltip controller's setHintText here on mount, so the
  // secondary line can be driven from the pointer-move frame.
  const tooltipHintRef = useRef<((text: string | null) => void) | null>(null);

  // Keep the captured tooltip string current as the language changes, without
  // re-running the lifecycle: the controller reads the ref per frame, so an armed
  // pick relabels on a language switch.
  useEffect(() => {
    hintRef.current = words.editing.splitPickHint;
  }, [words]);

  // The arming effect: begin the point-pick engine when a pick is armed, and bring the
  // target segment forward on the map. The click has to be aimed at ONE line, and a
  // studio can hold many; dimming the rest is what turns "click the route" into an
  // unambiguous instruction. The emphasis is set once per gesture and handed back in the
  // driver's disarm, so it never contends with the sidenav's own hover emphasis, which
  // writes on every row enter and leave.
  //
  // The client owns the pick's idempotency (a repeated begin replaces the prior pick),
  // so re-arming on a different segment reconciles in place. Disposal lives in the
  // driver's `disarm` (endPointPick), so this effect arms but never tears down directly.
  useEffect(() => {
    if (!client || segmentId === null) {
      return;
    }

    schemePinRef.current = splitPinOf(activityBadgeOf(studioRootRef));
    client.beginPointPick({ target: "split" });
    void bus.dispatch(context, "studio.itinerary.emphasis.set", { id: segmentId, mode: "segment" });
  }, [bus, client, context, segmentId, studioRootRef]);

  // Esc cancels an armed pick. The authoring keyboard's Esc lives in the shared
  // driver, but a point pick takes no `family`, so it binds its own one-key listener
  // here: window-level so the key reaches the tool even when focus sits on the map
  // canvas, and gated on an armed pick so it is inert otherwise. The cancel clears
  // the pick slot, which tears the lifecycle (and the engine) down through the
  // driver's `enabled` gate.
  useEscapeKey(
    (event) => {
      // A press a nearer surface took is that surface's (`keyTakenNearer`).
      if (keyTakenNearer(event)) {
        return;
      }

      event.preventDefault();
      void bus.dispatch(context, "studio.itinerary.segment.splitPickCancel", {});
    },
    client !== null && segmentId !== null,
  );

  // setPin moves the preview pin, and only when it moves. The readout runs once per rendered
  // frame, so an unguarded dispatch would run the bus's boundary parse and store write at the
  // refresh rate: for a pointer resting still, and for every out-of-reach frame that only
  // re-sends the same null.
  //
  // The pin is dispatched rather than written to the map directly, so the preview goes
  // through the same seam the elevation chart's own follow-marker uses and the bus
  // stays the only thing that touches the map.
  const setPin = useCallback(
    (lngLat: [number, number] | null) => {
      const previous = pinnedRef.current;
      if (
        previous !== undefined &&
        (previous === null
          ? lngLat === null
          : lngLat !== null && previous[0] === lngLat[0] && previous[1] === lngLat[1])
      ) {
        return;
      }

      pinnedRef.current = lngLat;
      // The icon rides every painting dispatch, not just the first: the marker is
      // shared with the elevation chart, so a hover there between two split frames
      // would otherwise leave this gesture wearing the activity pin. A clear carries
      // no icon: there is no head to describe once the pin is gone.
      const icon = statedPin ?? schemePinRef.current ?? splitPinOf(activityBadgeOf(studioRootRef));
      void bus.dispatch(context, "studio.itinerary.profileMarker.set", {
        icon: lngLat ? icon : null,
        lngLat,
      });
    },
    [bus, context, statedPin, studioRootRef],
  );

  // resolveReadout is the whole preview, run once per rendered frame because the
  // tooltip controller calls it from its own rAF loop: judge the last pointer position
  // against the armed segment with the verdict the pick tool gives the click, at the
  // same reach, move the preview pin onto the projection, and answer with the line to
  // show. Running it here rather than per mousemove is what keeps a thousand-coordinate
  // route cheap to hover.
  const resolveReadout = useCallback((): string => {
    const point = pointerRef.current;
    const target = armedRef.current;
    const viewport = context.map?.getViewport();
    if (!point || !target || !viewport) {
      return hintRef.current;
    }

    // Both refusals the click will meet read here while the user is still aiming: a
    // point beyond the reach, and a cut too close to either end, which leaves a half
    // nobody meant to create. The tooltip says so before a confirmation is spent on a
    // write that cannot land.
    const verdict = splitPickVerdict(
      target.geojson,
      point,
      SPLIT_PICK_TOLERANCE_PX * groundMetersPerPixel(viewport.zoom, point[1]),
    );
    if (verdict.ok === false && verdict.code === "invalid-input") {
      return hintRef.current;
    }

    inReachRef.current = verdict.ok;

    // Out of reach the pin would sit on a stretch of line the user is not pointing at,
    // which reads as an offer rather than a refusal, so it comes off entirely. A pin
    // near an end stays: it IS where they are pointing, and the tooltip is what says
    // the cut will not be taken there.
    const withinReach = verdict.ok || verdict.code === "split-on-end";
    setPin(withinReach ? verdict.projection.point : null);
    tooltipHintRef.current?.(hintRef.current);

    if (verdict.ok === false) {
      return verdict.code === "split-too-far"
        ? words.editing.splitPickTooFar
        : words.editing.splitPickOnEnd;
    }

    const headMeters = target.lengthMeters * verdict.fraction;

    return words.editing.splitPickAt(formatDistance(headMeters, unitFormat));
  }, [context, setPin, words, unitFormat]);

  // The point-pick config for the shared driver. Rebuilt each render; the driver
  // reads it through a ref and re-runs only on the `deps` below, so an unchanged
  // pick never churns the lifecycle. No `family` / `buildCommitInput`: a point
  // pick has no draft, so the driver binds no editing keyboard.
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
      // step, so the cursor, the tooltip, and the engine come off together. The two
      // paints the gesture owns go with it: the preview pin comes off, and the emphasis
      // that singled the target line out is handed back.
      disarm: (mapClient) => {
        mapClient.endPointPick();
        void bus.dispatch(context, "studio.itinerary.profileMarker.set", { lngLat: null });
        // The emphasis goes back to what the map rests on, read as the pick ends: the
        // selection, else the open itinerary. `useStudioMapSync` owns that emphasis and writes
        // it when the selection or the itinerary changes, which a cancelled pick changes
        // neither of, so clearing it here would leave the map with none.
        const state = context.ui.getState();
        void bus.dispatch(
          context,
          "studio.itinerary.emphasis.set",
          itineraryEmphasisFor(state.selection, state.activeItinerary),
        );
        pointerRef.current = null;
        inReachRef.current = true;
        // Unset, not null: the pin is unconditionally cleared above, and the next arm
        // must be free to dispatch whatever it resolves, a null included.
        pinnedRef.current = undefined;
      },
      // Three subscriptions, torn down together by the composed unsubscribe.
      //
      // The click seam: each click emits a [lng, lat] the pick tool projects onto the
      // armed segment's line and converts into a fraction. The coordinate is handed
      // over verbatim (the projection is the tool's), so a human click and an
      // agent-supplied fraction land on the same split. The result is awaited and
      // reported because this dispatch CHAINS: the pick tool resolves the fraction and
      // then dispatches the split itself, so the server's refusal comes back through
      // here. It is the only place the gesture can be answered: the confirm modal it
      // raised is gone by the time the write returns.
      //
      // The move seam: the same projection the click will make, run ahead of it, so the
      // user reads WHERE the cut lands before spending the click and sees the pin sit
      // on the line rather than under the cursor. Each move only stores the coordinate;
      // the projection itself runs at most once per frame, inside the tooltip's own
      // text callback, because a routed segment carries thousands of coordinates and a
      // raw mousemove fires far more often than the screen updates.
      //
      // The leave seam: the pin is painted from the frame loop, and the tooltip
      // controller stops that loop the moment the pointer leaves the canvas (it nulls
      // its own last point). Nothing would then take the pin off, so it would sit on
      // the route while the pointer is over a panel, reading as a placed cut rather
      // than a preview of one. The pin, the cursor, and the tooltip come off together
      // in `disarm`; this is the same rule applied to the pointer merely leaving.
      subscribeDraft: (mapClient) => {
        const detachClick = mapClient.onPointPickChange(async (change: PointPickChange) => {
          const result = await bus.dispatch(context, "studio.itinerary.segment.splitPickSet", {
            lngLat: change.lngLat,
          });

          reportFailure(result, words.editing.segmentSplitFailed);
        });

        const detachMove = mapClient.onPointerMove((move) => {
          pointerRef.current = move.lngLat;
        });

        const detachLeave = mapClient.onPointerLeave(() => {
          pointerRef.current = null;
          setPin(null);
        });

        return () => {
          detachClick();
          detachMove();
          detachLeave();
        };
      },
      // The instruction stays put on the secondary line while the primary one carries
      // the live measurement, so the gesture never loses its own explanation.
      tooltipHintRef,
      tooltipPrimaryText: () => resolveReadout(),
      // Out of reach reads as a warning: the click is about to be refused, and saying
      // so before it is spent is the whole point of the preview.
      tooltipTone: () => (inReachRef.current ? "info" : "warning"),
    }),
    [bus, context, reportFailure, resolveReadout, setPin, words],
  );

  // The shared driver runs cursor → tooltip → subscribe and its exact inverse, with
  // the engine dispose folded into `disarm`. Enabled only while the map is live and a
  // pick is armed; resolving the pick (or cancelling it) clears the slot, so
  // `enabled` flips false and the lifecycle, engine included, tears down.
  const enabled = client !== null && segmentId !== null;
  useStudioEditEngine(client, enabled, config, [bus, context, segmentId]);
};
