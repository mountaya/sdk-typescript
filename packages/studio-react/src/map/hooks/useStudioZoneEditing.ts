import { useEffect, useMemo, useRef } from "react";

import { ZONE_CREATE_CURSOR } from "@mountaya/elements";
import type { MapClient, ZoneDraft } from "@mountaya/elements/editor";
import { zoneLevelColors } from "@mountaya/elements/layers";
import { useLatestRef } from "@mountaya/elements-react";
import {
  DEFAULT_ZONE_LEVEL,
  recordZoneDraftChange,
  selectBaseMapLocked,
  type ZoneEditTooltipTexts,
  zoneEditTooltipText,
} from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { type EditEngineConfig, useStudioEditEngine } from "./useStudioEditEngine.js";
import { type PeerDraftSink, useStudioMapEditSeams } from "./useStudioMapEditSeams.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["editing"] as const;

/**
 * useStudioZoneEditing owns the live interaction layer of a zone geometry edit, active only
 * while the store's zoneEditSession slot is open.
 *
 * It is the human + agent shared editing surface seen from the app: every effect it runs is
 * keyed off the store session (which the studio.zone.editBegin / editPropose / editCommit /
 * editCancel tools open and close), and every action it issues (the commit/cancel/undo/redo
 * keys) dispatches through the bus, so a human drawing a zone and the agent proposing one
 * drive the one mutation surface.
 *
 * It arms the TerraDraw zone engine in its own effect and supplies the zone
 * family's config to the shared `useStudioEditEngine` driver, which runs the
 * cursor → tooltip → subscribe → keyboard lifecycle and its exact inverse the
 * three authoring families share. The pieces that are the zone family's own:
 * - the arming effect begins the per-mode engine (`beginZoneEdit`) off the
 *   (client, session-identity) inputs, in the level color resolved through
 *   zoneLevelColors; the tool path (editCommit / editCancel / the cross-family
 *   teardown) disposes it, so the effect arms but never tears the engine down;
 * - the base cursor is the "+" create cross (ZONE_CREATE_CURSOR), locked by the
 *   shared driver for the whole gesture: the editBegin tool deliberately does
 *   NOT lock the cursor (it is a pure store write), so this hook owns the lock,
 *   the same split the segment edit cross takes;
 * - the draft subscription hands every change to `recordZoneDraftChange` from
 *   `@mountaya/studio`, which records a person's change (not a programmatic
 *   applyZoneDraft echo, and not one made while the co-pilot drives) into the store
 *   edit-session history one gesture at a time: a `live` frame of a drag only moves
 *   the draft, and the `settled` draft closing it records the step. The hook
 *   forwards every change that is not dropped to collaborators, and tracks whether
 *   a shape exists yet so the tooltip can switch its primary line;
 * - the tooltip is two-line ("click to draw the zone" / "drag the handles to
 *   reshape the zone", plus an Enter-to-finish hint) and its primary line follows
 *   the draft-present signal;
 * - the commit input the keyboard dispatches carries the session's intent + zone
 *   id. A reshape (edit) commits fully from this: the geometry is read off the
 *   map and the level off the session. A create's metadata (description, window,
 *   organization) lives in the zone PANEL's form, so the panel's Save dispatches
 *   the full create input; the keyboard Enter is the parallel affordance the
 *   panel layers its form metadata onto.
 *
 * @param client The map the edit runs on, or null while none is mounted.
 * @param collabEngine The zone's collaboration session the drafts are forwarded to, or null
 *   for a personal zone.
 */
export const useStudioZoneEditing = (
  client: MapClient | null,
  collabEngine: PeerDraftSink | null,
): void => {
  const { bus, context } = useStudioMapEditSeams();
  const words = useStudioScopedStrings(SECTIONS);

  // The live zone collaboration session (null when the zone is not collaborative),
  // read through a ref so the draft subscriber below forwards to the CURRENT session
  // without re-subscribing on a session change: a personal zone keeps it null and the
  // forward is a no-op.
  const collabEngineRef = useLatestRef(collabEngine);

  // Narrow selectors: the editing layer mounts and tears down on the locked-ness flip
  // and arms again when the edited zone or its mode change, never on a draft push
  // (the draft lives on the map and in the store slice, read at arm time) nor on a
  // level recolor (the level reaches the engine through setZoneDraftStyle).
  const editActive = useUiStore(selectBaseMapLocked);
  const zoneId = useUiStore((state) => state.zoneEditSession?.zoneId ?? null);
  const mode = useUiStore((state) => state.zoneEditSession?.mode ?? null);
  const intent = useUiStore((state) => state.zoneEditSession?.intent ?? null);
  const level = useUiStore((state) => state.zoneEditSession?.level ?? null);

  // The pointer-follow tooltip's mutable surface, all in refs so the controller
  // writes the node directly without a React render. hasShapeRef tracks whether a
  // shape exists yet so the per-frame text closure can switch the primary line;
  // textsRef holds the latest locale words.
  const textsRef = useRef<ZoneEditTooltipTexts>({ draw: "", finishHint: "", reshape: "" });
  const hasShapeRef = useRef(false);
  // The tooltip controller's setHintText seam, driven by the locale-refresh effect
  // so a language switch relabels the open tooltip's hint without remounting.
  const tooltipSetHintRef = useRef<((text: string | null) => void) | null>(null);

  // Keep the captured tooltip strings current as the language changes, without
  // re-running the subscription effect: the controller reads textsRef per frame,
  // and the live node's secondary hint is refreshed here too so an open edit
  // relabels on a language switch.
  useEffect(() => {
    textsRef.current = {
      draw: words.editing.zoneDraw,
      finishHint: words.editing.zoneFinishHint,
      reshape: words.editing.zoneReshape,
    };

    tooltipSetHintRef.current?.(textsRef.current.finishHint);
  }, [words]);

  // The arming effect: drive the engine off the (client, session-identity) inputs.
  // The client owns the idempotency (re-arming the same {zoneId, mode} is a no-op),
  // so a re-render with an unchanged session never churns the engine, and the
  // next session that swaps in fires a single arming call. The tool path
  // (editCommit / editCancel / the cross-family teardown) is responsible for
  // disposal, so this effect never tears the engine down. It re-arms only on the
  // session IDENTITY (zone id, mode), deliberately NOT on the level or the live
  // draft: a level recolor reaches the engine through setZoneDraftStyle and a draw
  // reaches it through its own interaction, while the seed (the level's colour and
  // the draft the engine paints its first frame from) is read off the store as a
  // session arms: an edit opens seeded, a create opens with no draft.
  useEffect(() => {
    const session = context.ui.getState().zoneEditSession;
    const seedGeometry = session?.draft ?? null;
    hasShapeRef.current = seedGeometry !== null;

    if (!client || !editActive || zoneId === null || mode === null) {
      return;
    }

    client.beginZoneEdit({
      color: zoneLevelColors[session?.level ?? DEFAULT_ZONE_LEVEL],
      featureId: zoneId,
      mode,
      seedGeometry: seedGeometry ?? undefined,
    });
  }, [client, context, editActive, mode, zoneId]);

  // The live level recolor: a mid-edit severity change re-styles the engine's
  // drawn area/line + handles. The zone's tile copy is hidden during the edit, so
  // the editable render cannot rely on a tile refresh to pick up the recolor; this
  // is the seam. It runs on the level selector alone, separate from the arming
  // effect, so it never disposes the engine.
  useEffect(() => {
    if (!client || !editActive || level === null) {
      return;
    }

    client.setZoneDraftStyle({ color: zoneLevelColors[level] });
  }, [client, editActive, level]);

  // The zone family's config for the shared driver. Rebuilt each render from the
  // narrow selectors above; the driver reads it through a ref and re-arms only on
  // the `deps` below, so an unchanged session never churns the lifecycle.
  const config = useMemo<EditEngineConfig>(
    () => ({
      // buildCommitInput shapes the editCommit tool input the keyboard dispatches.
      // It carries the session intent + zone id; a reshape commits fully from this
      // (the geometry is read off the map, the level off the session). A create's
      // form metadata (description / window / organization) is layered on by the
      // zone panel's own Save dispatch: the keyboard Enter is the parallel
      // affordance, so this stays the minimal session-identity input.
      buildCommitInput: () => {
        if (zoneId === null || intent === null) {
          return {};
        }

        return { intent, zoneId };
      },
      bus,
      ctx: context,
      cursor: ZONE_CREATE_CURSOR,
      // disarm is the zone family's teardown that does NOT touch the engine (the
      // tool path owns disposal): it only resets the per-frame shape flag so a
      // re-open of the panel reads a clean state.
      disarm: () => {
        hasShapeRef.current = false;
      },
      // The keymap reads the bound zone at key time: Escape is the panel's while a saved zone
      // is bound, and cancels the draw while one is being created.
      family: "zone",
      // The draft seam: `recordZoneDraftChange` writes each change into the store's edit
      // session by its disposition and phase (a person's reshape while the co-pilot drives is
      // dropped, a programmatic echo is never recorded, a live frame moves the draft and the
      // settled draft records one undo step). The engine renders its own drawn shape, so what
      // stays here is the shape flag the tooltip reads and the forward to collaborators.
      subscribeDraft: (mapClient) =>
        mapClient.onZoneDraftChange((draft: ZoneDraft) => {
          if (recordZoneDraftChange(context.ui, draft) === "drop") {
            return;
          }

          hasShapeRef.current = true;
          // Every draft that is not dropped reaches collaborators while a session is live, so a
          // peer previews the reshape on their map ghost as it is drawn; the session paces what
          // it sends at its own rate. The tools clear the peer draft on cancel and on
          // navigating away through context.collab, so this hook never sends a draft-clear.
          // Inert on a personal zone, which has no session.
          if (zoneId) {
            collabEngineRef.current?.sendDraft({ id: zoneId, kind: "zone" }, draft.geometry);
          }
        }),
      // The zone tooltip carries the Enter-to-finish hint, refreshed live by the
      // locale effect.
      tooltipHint: () => textsRef.current.finishHint,
      tooltipHintRef: tooltipSetHintRef,
      tooltipPrimaryText: () => zoneEditTooltipText(textsRef.current, hasShapeRef.current),
    }),
    [bus, collabEngineRef, context, intent, zoneId],
  );

  // The shared driver runs the cursor → tooltip → subscribe → keyboard lifecycle
  // and its exact inverse (the cursor unlock, the subscription detach, the tooltip
  // removal, then the zone family's non-engine `disarm`). The engine itself is
  // armed by the effect above and disposed by the tool path, so the driver never
  // touches it. The lifecycle is enabled only while the map is live and a session
  // is open, re-running on the session selectors. Mutual exclusion across families
  // is enforced at the tool layer (the editBegin handler via guardEditBegin), so
  // the hook trusts it has the canvas.
  const enabled = client !== null && editActive && zoneId !== null && mode !== null;
  useStudioEditEngine(client, enabled, config, [editActive, zoneId, mode, bus, context]);
};
