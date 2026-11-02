import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { EDIT_CROSS_CURSOR } from "@mountaya/elements";
import { LIVE_SEGMENT_THROTTLE_MS } from "@mountaya/elements/collab";
import type { MapClient } from "@mountaya/elements/editor";
import { DIRECTIONS_VIA_MAX } from "@mountaya/elements/geo";
import {
  buildSegmentEditCommitInput,
  type SegmentEditTooltipContent,
  type SegmentEditTooltipTexts,
  segmentEditTooltipContent,
  selectBaseMapLocked,
} from "@mountaya/studio";
import { SegmentDraftEngine } from "@mountaya/studio/engines";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useStudioEditCommitReporter } from "./useStudioEditCommitReporter.js";
import { type EditEngineConfig, useStudioEditEngine } from "./useStudioEditEngine.js";
import { type PeerDraftSink, useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["editing"] as const;

/**
 * The window a segment edit's live segment is paced to, IMPORTED rather than declared, and
 * republished so a consumer of this hook can read it without naming a second package.
 *
 * It is the default `throttleMs` of the `SegmentDraftEngine` this hook drives, and the rate a
 * `CollabEngine` sends the same live segment to a peer at: one decision seen from either end of
 * the wire, which a peer's preview advances as smoothly as the local profile only while both keep.
 */
export { LIVE_SEGMENT_THROTTLE_MS };

/** inertListener is the listener the hook's own subscription holds the engine's lifecycle with. */
const inertListener = (): void => {};

/**
 * useStudioSegmentEditing owns the live interaction layer of a segment geometry edit, active
 * only while an edit session is open. It is the human and agent shared editing surface seen from
 * the app: every effect it runs is keyed off the store's edit session (which the editBegin,
 * editCommit and editCancel tools open and close), and every action it issues (the commit,
 * cancel, undo and redo keys) dispatches through the bus, so a human dragging vertices and the
 * agent editing the same segment drive one mutation surface.
 *
 * The machine is `SegmentDraftEngine` in `@mountaya/studio/engines`. It arms the map's segment
 * editor for the open session, decides what each draft does (dropped while the co-pilot drives,
 * previewed when programmatic, recorded otherwise, one undo step per gesture), paces the routed
 * profile onto the live segment the elevation panel reads, hands the same segment to
 * `collabEngine`, falls back when no route resolves, raises the via ceiling's warning and asks
 * once about a route's hazards. It never ends an edit: the tool path that commits or cancels
 * one owns the disposal. This binding does only what React must: hold the engine for the
 * component's life, hand it the render's inputs after every render, and keep it subscribed while
 * mounted.
 *
 * What stays here is the component's own surface, run by the shared `useStudioEditEngine`
 * driver while a session is open: the editing cross as the base cursor, the two-line tooltip
 * whose primary line and tone follow the engine's via count, the Enter-to-save hint the count
 * drops once a routed draft nears the router's ceiling, and the editing keyboard, whose commit
 * reads the draft off the map (`getSegmentDraft`) and reports a refusal the way the sidenav's Save
 * does.
 *
 * Nothing is disposed on unmount: unsubscribing parks the engine, which stops reading drafts,
 * drops a pending route and clears the live segment, and which survives StrictMode tearing an
 * effect down and setting it up again with the same object.
 *
 * @param client The map the edit runs on, or null while none is mounted.
 * @param collabEngine The collaboration session the live segment is forwarded to, or null
 *   when the studio has none.
 */
export const useStudioSegmentEditing = (
  client: MapClient | null,
  collabEngine: PeerDraftSink | null,
): void => {
  const { bus, context } = useStudioMapEditSeams();
  const words = useStudioScopedStrings(SECTIONS);
  const reportCommit = useStudioEditCommitReporter(words.editing.segmentSaveFailed);

  const [engine] = useState(
    () => new SegmentDraftEngine({ bus, client, collab: collabEngine, context, strings: words }),
  );

  // After every render, with no dependency list: the engine is what knows which change arms
  // again, and an unchanged configuration costs it a comparison. Declared before the lifecycle
  // and the driver below, so a replaced client is armed before the cursor is locked on it.
  useEffect(() => {
    engine.configure({ bus, client, collab: collabEngine, context, strings: words });
  });

  // The engine's lifecycle is this subscription: the first one starts it and unsubscribing on
  // unmount parks it.
  useEffect(() => engine.subscribe(inertListener), [engine]);

  // Narrow selectors: the editing surface mounts and tears down on the locked-ness flip and on
  // the edited segment, its mode or the owning itinerary changing, never on a draft push within
  // the session. The colour and the draft name are read for the commit input the keyboard builds.
  const editActive = useUiStore(selectBaseMapLocked);
  const segmentId = useUiStore((state) => state.segmentEditSession?.segmentId ?? null);
  const mode = useUiStore((state) => state.segmentEditSession?.mode ?? null);
  const itineraryId = useUiStore((state) => state.activeItinerary?.id ?? null);
  const editColor = useUiStore((state) => state.segmentEditSession?.draftColor ?? null);
  // The draft name is set only for a from-scratch segment; it routes the commit to a create
  // rather than an update of an existing segment, the same way the Save cluster does.
  const draftName = useUiStore((state) => state.segmentEditSession?.draftName ?? null);

  // The tooltip's words, in a ref so the controller reads the current language per frame
  // without re-attaching.
  const textsRef = useRef<SegmentEditTooltipTexts>({
    addPoint: "",
    finishHint: "",
    reshape: "",
    viaCapCounter: () => "",
    viaCapReached: "",
  });
  // The controller's setHintText seam, driven by the locale effect and by the engine's count so
  // the open tooltip relabels without remounting.
  const tooltipSetHintRef = useRef<((text: string | null) => void) | null>(null);

  // What the tooltip shows for the engine's current count, read per frame rather than rendered:
  // the count moves with the draft, and a render per handle added is not a cost worth paying for
  // a line of text.
  const tooltipContent = useCallback((): SegmentEditTooltipContent => {
    const { mode: armedMode, viaCount } = engine.getSnapshot();

    return segmentEditTooltipContent(textsRef.current, viaCount, armedMode ?? "directions");
  }, [engine]);

  // Drops or restores the hint as a routed draft crosses into or out of the counter register:
  // above the threshold the tooltip is one glanceable readout, below it the Enter and Escape
  // reminder comes back.
  const syncTooltipHint = useCallback(() => {
    tooltipSetHintRef.current?.(tooltipContent().hint);
  }, [tooltipContent]);

  // Keeps the captured words current as the language changes, and relabels an open tooltip's
  // hint, without re-running the driver.
  useEffect(() => {
    // The counter's count changes with the draft, so it cannot be captured as a finished string
    // like the rest. It is captured as a formatter memoized on the last count instead, which
    // keeps the tooltip's per-frame path off the i18n runtime but for the frames where the count
    // actually changed.
    let lastCount = -1;
    let lastCounterText = "";
    const viaCapCounter = (count: number): string => {
      if (count !== lastCount) {
        lastCount = count;
        lastCounterText = words.editing.segmentViaCapCounter(count, DIRECTIONS_VIA_MAX);
      }

      return lastCounterText;
    };

    textsRef.current = {
      addPoint: words.editing.segmentAddPoint,
      finishHint: words.editing.segmentFinishHint,
      reshape: words.editing.segmentReshape,
      viaCapCounter,
      viaCapReached: words.editing.segmentViaCapReached(DIRECTIONS_VIA_MAX),
    };

    syncTooltipHint();
  }, [words, syncTooltipHint]);

  // The segment family's config for the shared driver. Rebuilt each render from the narrow
  // selectors above; the driver reads it through a ref and re-runs only on the `deps` below.
  const config = useMemo<EditEngineConfig>(
    () => ({
      // Reads the current draft off the map and shapes the commit input through the shared
      // builder: a from-scratch segment (a draft name is set) commits as a create, an existing
      // one as an update, the shape the on-map Save cluster builds, so a key press and a click
      // cannot diverge.
      buildCommitInput: () => {
        // A handle is a longitude and a latitude. A position that states fewer is none, and is
        // left out where an assertion would hand the bus an undefined.
        const coordinates: [number, number][] = [];
        for (const [lng, lat] of client?.getSegmentDraft() ?? []) {
          if (lng !== undefined && lat !== undefined) {
            coordinates.push([lng, lat]);
          }
        }
        if (!mode || !segmentId) {
          return {};
        }

        return buildSegmentEditCommitInput({
          coordinates,
          draftColor: editColor,
          draftName,
          itineraryId,
          mode,
          segmentId,
        });
      },
      bus,
      ctx: context,
      cursor: EDIT_CROSS_CURSOR,
      family: "segment",
      // Enter-to-save reports its refusal exactly as the sidenav's Save button does, and a save
      // that left the edit open as its footer does, so the two commit paths stay
      // indistinguishable to the user.
      onCommitResult: reportCommit,
      // The map's drafts are the engine's, read from the moment it arms the session. What the
      // tooltip follows is the engine's count, for as long as the tooltip is up.
      subscribeDraft: () => engine.subscribe(syncTooltipHint),
      tooltipHint: () => textsRef.current.finishHint,
      tooltipHintRef: tooltipSetHintRef,
      tooltipPrimaryText: () => tooltipContent().primary,
      tooltipTone: () => tooltipContent().tone,
    }),
    [
      bus,
      context,
      client,
      draftName,
      editColor,
      engine,
      itineraryId,
      mode,
      reportCommit,
      segmentId,
      syncTooltipHint,
      tooltipContent,
    ],
  );

  // The shared driver runs the cursor, tooltip, draft-follow and keyboard lifecycle and its
  // exact inverse. It never touches the map's editor: the engine arms it and the tool path
  // disposes it. It is enabled only while the map is live and a complete session is open,
  // re-running on the session selectors.
  const enabled = client !== null && editActive && segmentId !== null && mode !== null;
  useStudioEditEngine(client, enabled, config, [
    editActive,
    segmentId,
    mode,
    itineraryId,
    bus,
    context,
  ]);
};
