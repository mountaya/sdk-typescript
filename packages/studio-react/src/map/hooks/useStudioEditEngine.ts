import { type DependencyList, type RefObject, useEffect } from "react";

import { useLatestRef } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/editor";
import type { EditFamily, EditTooltipTone, ToolBusDispatch, ToolResult } from "@mountaya/studio";

import { useStudioEditorRoot } from "../../internal/providers/studioEditorRoot.js";
import { EDITOR_ROOT_ATTRIBUTE } from "../../internal/rules/editorRoot.js";
import { buildEditKeydownHandler } from "../rules/editKeyboard.js";
import { attachEditTooltip, type EditTooltipController } from "../rules/editTooltip.js";
import { watchNearerEscape } from "../rules/nearerEscape.js";
import type { StudioMapContext } from "./useStudioMapEditSeams.js";

/**
 * EditEngineConfig describes the per-surface differences the shared editing
 * driver needs and nothing else. The lifecycle the driver runs (lock the
 * cursor, mount the following tooltip, subscribe to the engine's draft seam,
 * optionally bind the editing keyboard, and tear all of it down in the exact
 * inverse order) is identical across every interaction that locks the cursor +
 * a tooltip while subscribing to a map seam, so it lives once in
 * {@link useStudioEditEngine}; this config supplies only what genuinely differs:
 * the locked cursor, the tooltip text, the draft subscription, the optional
 * editing keyboard, and the optional `disarm` step.
 *
 * Two shapes ride this one config. The segment and waypoint authoring families
 * pass `family` + `buildCommitInput`, so the driver binds the editing keyboard
 * (Enter/Cmd-S commit, Esc cancel, undo/redo). The suggestion point-pick passes
 * neither (it has no draft to commit or undo), so the driver skips the keyboard
 * entirely and runs only the cursor + tooltip + subscription layer; that surface
 * binds its own one-key Esc handler in its wrapper.
 *
 * The driver never touches the engine: each surface arms its engine in a
 * SEPARATE effect in its wrapper, and disposal is the wrapper's `disarm` (the
 * point pick) or the tool path (the authoring families). The driver is a pure
 * cursor + tooltip + subscription + (optional) keyboard layer over an engine
 * someone else owns.
 */
export interface EditEngineConfig {
  /**
   * bus is the dispatch seam the editing keyboard issues tools through: the
   * same bus a sidebar Save/Cancel click uses, so a key press and a click drive
   * the one mutation surface the agent shares. Read only when `family` is set;
   * a keyboard-less surface (the point pick) still passes it for the shape.
   */
  bus: ToolBusDispatch<StudioMapContext>;
  /**
   * buildCommitInput shapes the editCommit tool input the keyboard dispatches.
   * The segment family reads the draft off the map (`getSegmentDraft`); the
   * waypoint family packages the session's persistence args (the bus reads the
   * draft off the store). Kept narrow so a key press and a sidebar Save build
   * the same input. Optional and paired with `family`: a surface with no
   * editing keyboard (the point pick) omits both, and the driver skips the
   * keyboard binding entirely.
   */
  buildCommitInput?: (() => unknown) | undefined;
  /**
   * ctx is the tool context the keyboard dispatches against.
   */
  ctx: StudioMapContext;
  /**
   * cursor is the CSS cursor the lifecycle locks for the whole interaction: the
   * blue editing cross for a segment edit or a point pick, `"none"` for a
   * waypoint edit whose engine paints its own DOM pointer cursor. Unlocked on
   * teardown.
   */
  cursor: string;
  /**
   * disarm runs as the LAST step of teardown, after the keyboard, draft
   * subscription, tooltip, and cursor have come off. The zone and waypoint
   * families use it only to reset their own per-frame flags (the tool path owns
   * engine disposal), and the segment family passes none, since its
   * SegmentDraftEngine holds that state; the point pick, which owns the engine
   * it armed in its wrapper, disposes it here (`client.endPointPick()`), the one
   * surface whose `disarm` touches its engine.
   */
  disarm?: ((client: MapClient) => void) | undefined;
  /**
   * family selects the tool surface the editing keyboard dispatches into
   * (`studio.itinerary.<family>.*`). The keymap is identical across families;
   * only the dispatched tool names differ. Optional: when absent, the surface
   * has no editing keyboard and the driver binds none. Paired with
   * `buildCommitInput`: both present (authoring) or both absent (point pick).
   */
  family?: EditFamily | undefined;
  /**
   * onCommitResult receives the structured result of the editing keyboard's
   * Enter / Cmd-S commit, so the surface can report a server refusal the same
   * way its sidebar Save does: a commit the backend rejects leaves the session
   * open and the map unchanged, which from the keyboard alone reads as the key
   * never having registered. Optional: a family with no failure copy supplies
   * none and the press stays silent. Only read when `family` is set.
   */
  onCommitResult?: ((result: ToolResult) => void) | undefined;
  /**
   * subscribeDraft attaches the surface's draft subscription on the client and
   * returns its detach. The segment family follows its SegmentDraftEngine's
   * snapshot, since the engine reads the map's drafts itself; the zone family
   * records each change into the store's edit session and forwards it to
   * collaborators; the waypoint family dispatches
   * `studio.itinerary.waypoint.editSetPosition` on each placement; the point pick
   * dispatches `setStart`/`setEnd` on each click. Whatever it attaches, it
   * detaches through the returned function as part of the inverse teardown.
   */
  subscribeDraft: (client: MapClient) => () => void;
  /**
   * tooltipHint answers the secondary tooltip line, read once as the lifecycle
   * mounts, after the effects declared ahead of the driver have run. The segment
   * and zone families pass their Enter-to-finish hint; a surface that omits it
   * draws a single line.
   */
  tooltipHint?: (() => string | null) | undefined;
  /**
   * tooltipHintRef receives the controller's setHintText after mount so a locale
   * change can refresh the open tooltip's hint without re-running the lifecycle.
   * The driver mirrors setHintText onto it on mount and clears it on teardown.
   */
  tooltipHintRef: RefObject<((text: string | null) => void) | null>;
  /**
   * tooltipPrimaryText is called per animation frame to pick the primary line:
   * the segment family reads the cursor-lock + via-count, the waypoint family
   * reads the mode + draft + POI-under-cursor signals. Pure text selection; the
   * shared controller owns the DOM mechanics.
   */
  tooltipPrimaryText: () => string;
  /**
   * tooltipTone is called per animation frame to pick the tooltip's colour
   * register. Only the segment family supplies one (a routed draft nearing the
   * router's via cap turns orange, then red at the cap); every other family omits
   * it and stays on the instructional blue.
   */
  tooltipTone?: (() => EditTooltipTone) | undefined;
}

/**
 * useStudioEditEngine runs the cursor + tooltip + subscription lifecycle every
 * cursor-locking map interaction shares, parameterized by an
 * {@link EditEngineConfig}. It is the single home for the lock → tooltip →
 * subscribe → (optional keyboard) sequence and its exact inverse, so the
 * segment-edit, waypoint-edit, and point-pick layers stay in lockstep by
 * construction rather than as parallel copies that can drift.
 *
 * It never touches the map engine: each surface arms its engine in its own
 * effect and disposes it through `disarm` (the point pick) or the tool path (the
 * authoring families), so this driver is a pure cursor + tooltip + subscription +
 * (optional) keyboard layer over an engine someone else owns. While `enabled`
 * and `deps` hold a session open it:
 * - locks the base map cursor to the surface's cursor;
 * - mounts the cursor-following tooltip through the shared `attachEditTooltip`
 *   controller, driving its per-frame primary text from the surface closure and
 *   its secondary hint from the surface ref;
 * - attaches the surface draft subscription;
 * - binds the editing keyboard (Enter / Cmd-Ctrl+S commit, Esc cancel,
 *   Cmd-Ctrl+Z undo, Cmd-Ctrl+Y or Cmd-Ctrl+Shift+Z redo) through the shared
 *   `buildEditKeydownHandler` ONLY when the config carries a `family`: the
 *   authoring families do; the point pick, which has no draft to commit or undo,
 *   omits `family`/`buildCommitInput` and so gets no keyboard from the driver
 *   (it binds its own Esc-to-cancel in its wrapper).
 *
 * Teardown is the exact inverse, encoded ONCE: the keyboard (if bound) comes
 * off, the draft subscription detaches, the tooltip node is removed and its hint
 * ref cleared, the cursor unlocks, and finally the surface's optional `disarm`
 * step runs.
 *
 * The wrapper passes `deps` (the same narrow store selectors that gate its own
 * arming) as the lifecycle's re-run trigger, and the config is read through a
 * ref so the effect never closes over a stale surface closure while still
 * re-running on exactly the wrapper's own triggers. `enabled` is the wrapper's
 * one-line gate (`client != null && session-complete`); when false the lifecycle
 * stays torn down.
 */
export const useStudioEditEngine = (
  client: MapClient | null,
  enabled: boolean,
  config: EditEngineConfig,
  deps: DependencyList,
): void => {
  // The config is read through a ref so the lifecycle effect never closes over a
  // stale family closure: the wrapper rebuilds the config each render from its
  // own selectors, and the ref always holds the latest. The effect re-runs on
  // the wrapper's `deps` (its arming selectors) plus `client`/`enabled`, not on
  // the config identity, so an unchanged session never churns the cursor lock,
  // the subscription, or the tooltip.
  const configRef = useLatestRef(config);

  // The root of the studio this driver runs under, where one of this package is mounted above.
  const studioRootRef = useStudioEditorRoot();

  useEffect(() => {
    if (!client || !enabled) {
      return;
    }

    const { cursor, disarm, family, subscribeDraft, tooltipHint, tooltipHintRef } =
      configRef.current;

    // Lock the base editing cursor for the whole edit. A segment edit holds the
    // blue cross (the adapter layers the "+" insert cursor over it on
    // routed-line hover as a transient override); a waypoint edit hides the OS
    // cursor so the engine's own DOM pointer cursor is the only one visible.
    // Unlocking on teardown drops whatever was held. The engine itself is armed
    // by the family's own effect, not here: this driver never touches it.
    client.lockCursor(cursor);
    // The keymap and the Escape a point pick binds read a press a nearer surface took, which
    // the window's capture phase marks once this has run.
    watchNearerEscape();

    // Mount the pointer-following tooltip onto the studio root through the shared
    // controller. The per-frame text closure reads the latest family signals
    // through the ref so the copy follows the cursor without re-attaching.
    //
    // The root is the one the studio above states. The document's first marked element answers
    // only where no studio of this package is mounted above the driver, since on a page that
    // holds two studios it is the other one's as often as this one's.
    const root =
      studioRootRef?.current ?? document.querySelector<HTMLElement>(`[${EDITOR_ROOT_ATTRIBUTE}]`);
    const tooltipController: EditTooltipController | null = root
      ? attachEditTooltip({
          client,
          getText: () => configRef.current.tooltipPrimaryText(),
          getTone: () => configRef.current.tooltipTone?.() ?? "info",
          hintText: tooltipHint?.() ?? null,
          root,
        })
      : null;
    tooltipHintRef.current = tooltipController?.setHintText ?? null;

    // Attach the surface draft subscription (segment: its SegmentDraftEngine's
    // snapshot; zone: the recorded draft and the forward to collaborators;
    // waypoint: editSetPosition dispatch; point pick: setStart/setEnd dispatch).
    const detachDraft = subscribeDraft(client);

    // The editing keyboard, window-level so a key reaches a tool even when focus
    // sits on the map canvas. Bound ONLY for a surface that names a `family` (the
    // authoring families): the keymap commits/cancels/undoes a draft, which a
    // keyboard-less point pick has no notion of, so it omits `family` and gets no
    // keyboard here. The shared builder keeps the keymap identical across the
    // families that do have one; only the dispatched tool names differ.
    // buildCommitInput and onCommitResult are both read through the ref so the
    // latest draft source (and the latest reporter, which closes over the current
    // translation function) are used at key time.
    const onKeyDown = family
      ? buildEditKeydownHandler({
          buildCommitInput: () => configRef.current.buildCommitInput?.() ?? {},
          bus: configRef.current.bus,
          ctx: configRef.current.ctx,
          family,
          onCommitResult: (result) => configRef.current.onCommitResult?.(result),
        })
      : null;
    if (onKeyDown) {
      window.addEventListener("keydown", onKeyDown);
    }

    return () => {
      // The exact inverse, encoded once: keyboard off (when bound), draft
      // detached, tooltip removed + its hint ref cleared, cursor unlocked, then
      // the surface's optional disarm step (a shape or draft flag reset, or, for
      // the point pick, disposing the engine it armed).
      if (onKeyDown) {
        window.removeEventListener("keydown", onKeyDown);
      }

      detachDraft();
      tooltipController?.detach();
      tooltipHintRef.current = null;
      client.unlockCursor();
      disarm?.(client);
    };
    // oxlint-disable-next-line react/exhaustive-deps -- the caller's list is part of this one, as the hook's contract says.
  }, [client, configRef, enabled, studioRootRef, ...deps]);
};
