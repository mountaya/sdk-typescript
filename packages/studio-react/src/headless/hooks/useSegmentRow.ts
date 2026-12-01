import { type FocusEvent, type RefObject, useCallback, useEffect, useMemo, useState } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";
import { displayNameSchema } from "@mountaya/studio";
import type { StudioPluginTarget } from "@mountaya/studio/plugins";

import { useAgentDriving } from "./useAgentDriving.js";
import { useBeginSegmentEdit } from "./useBeginSegmentEdit.js";
import { type InlineRename, useDeferredClick, useInlineRename } from "./useInlineRename.js";
import { useMapHoveredRow } from "./useMapHoveredRow.js";
import { useRowEmphasis } from "./useRowEmphasis.js";
import type { SegmentRowActions, SegmentRowFailure } from "./useSegmentRowActions.js";
import { useSegmentRowActions } from "./useSegmentRowActions.js";

/**
 * SegmentRowPostureState is what a row is allowed to BE, as one closed choice.
 *
 * A renderer branches on this rather than on a set of booleans, because the answers are
 * ordered and the order is load-bearing. Unsaved wins outright, ahead even of an open rename:
 * nothing about a row the server has never seen can be renamed, locked or driven, so the other
 * questions do not arise. After that, renaming wins over a lock that lands mid-rename (the
 * rename is already being discarded), and a peer's hold outranks a run's, because it can name
 * a person.
 */
export type SegmentRowPostureState =
  | { readonly kind: "agentDriving"; readonly reason: string }
  | { readonly kind: "interactive" }
  | { readonly kind: "peerLocked"; readonly reason: string }
  | { readonly kind: "renaming" }
  | { readonly kind: "unsaved"; readonly reason: string };

/**
 * isDisplayName is the rule a rename field marks itself invalid by, as the gate of the row's
 * commit: a name it refuses holds the field open on what was typed. The waypoint row's layout
 * gates its own commit by the same schema.
 */
const isDisplayName = (name: string): boolean => displayNameSchema.safeParse(name).success;

/**
 * UseSegmentRowOptions are what a row cannot derive for itself.
 *
 * The three hints are RESOLVED SENTENCES, and each is what its posture says on screen. A peer
 * lock names a person, which means a directory read the host owns; an unsaved row and a driven
 * one are static copy. Passing null for any of them means that state cannot arise on this
 * surface: a read-only list has no unsaved rows, a single-player one no peers.
 *
 * `onEditGeometry` overrides how the row opens an edit. Absent, it opens the persisted chain's
 * edit for `segmentId` through the published assembler, so a row dropped into a studio works
 * without wiring; a surface whose chain lives somewhere else (an import draft, a proposal)
 * supplies its own.
 *
 * `activitySlug` is what a directions edit routes under, and the one thing neither the row nor
 * the assembler beneath it can resolve: which activity an itinerary belongs to, and what the
 * router calls it, is the host's catalog to answer. Without it a directions edit opens and
 * draws no line, so a surface that grants the edit at all supplies it.
 */
export interface UseSegmentRowOptions {
  /** The router profile a directions edit routes under. */
  readonly activitySlug?: string | undefined;
  /** The sentence a row shows while a run drives the studio, or null where none can. */
  readonly agentLockHint?: string | null | undefined;
  /** The itinerary the row belongs to. Undefined for a draft's row, whose id is on no tile. */
  readonly itineraryId?: string | undefined;
  /** Opens the row's edit in place of the persisted chain's. */
  readonly onEditGeometry?: (() => void) | undefined;
  /**
   * A refusal of one of the row's verbs, with the verb it came from. Read through a ref, so a
   * handler written inline is safe.
   */
  readonly onFailure?: ((failure: SegmentRowFailure) => void) | undefined;
  /** The sentence a row shows while a peer holds the segment, or null where none can. */
  readonly peerLockHint?: string | null | undefined;
  /** The segment the row stands for. */
  readonly segmentId: string;
  /** The segment's current name, which the rename opens on. */
  readonly segmentName: string;
  /** The sentence a row shows while its segment is not saved yet, or null where none can be. */
  readonly unsavedHint?: string | null | undefined;
}

/**
 * SegmentRow is everything a segment row is, minus the markup.
 *
 * `active` and `menuOpen` are the row's transient chrome: the `…` trigger reveals on hover or
 * keyboard focus and pins visible while its menu is open. Neither belongs in a shared store: a
 * pointer crossing a long list would otherwise write once per row it crosses.
 */
export interface SegmentRow<TElement extends HTMLElement = HTMLDivElement> {
  /** True while the pointer or the keyboard is on the row, or its menu is open. */
  readonly active: boolean;
  /** The row's verbs, each bound to its itinerary and segment. */
  readonly actions: SegmentRowActions;
  /** Opens the geometry editor, deferred so a double-click can cancel it. */
  readonly editGeometry: () => void;
  /** True while the pointer is over THIS segment's line on the map. */
  readonly mapHovered: boolean;
  /** Whether the row's menu is open, which pins its trigger visible. */
  readonly menuOpen: boolean;
  /**
   * What a `segment.menu` plugin contribution acts on, held stable.
   *
   * Memoized HERE rather than built at the call site, because every consumer of it is a
   * memoized row: an object literal inside the list's `.map` would compare unequal on every
   * render of the list and defeat the memo on the row, the action cluster and the menu at once,
   * which is the shape `memoPolicy.test.ts` refuses.
   *
   * `itineraryId` is nullable because the same row renders for an import DRAFT, whose chain has
   * no server-side itinerary behind it yet.
   */
  readonly pluginTarget: StudioPluginTarget<"segment.menu">;
  /** What the row is allowed to be, as one closed choice. */
  readonly posture: SegmentRowPostureState;
  /**
   * The inline rename of the segment's name. Its commit is gated by the display name's rule
   * (`displayNameSchema` of `@mountaya/studio`): a name the rule refuses leaves `editing` true
   * and `value` as typed, and nothing is dispatched.
   */
  readonly rename: InlineRename;
  /** Spread onto the row element: hover, focus and the ref the map hover scrolls. */
  readonly rowProps: {
    /** Hides the trigger once focus leaves the row's subtree. */
    readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
    /** Reveals the trigger for a keyboard user. */
    readonly onFocus: () => void;
    /** Reveals the trigger and emphasises the segment on the map. */
    readonly onMouseEnter: () => void;
    /** Hides the trigger and gives the itinerary its emphasis back. */
    readonly onMouseLeave: () => void;
    /** The ref the map hover scrolls into view. */
    readonly ref: RefObject<TElement | null>;
  };
  /** Opens or closes the row's menu. */
  readonly setMenuOpen: (open: boolean) => void;
  /** Opens the inline rename, cancelling the geometry edit the first click scheduled. */
  readonly startRename: () => void;
}

/** UseSegmentGeometryEditOptions are what the deferred open of a segment's edit is bound to. */
interface UseSegmentGeometryEditOptions {
  readonly activitySlug: string | undefined;
  /** The row's `onFailure`, read at the moment a begin is refused. */
  readonly failureRef: RefObject<((failure: SegmentRowFailure) => void) | undefined>;
  readonly onEditGeometry: (() => void) | undefined;
  readonly segmentId: string;
}

/** SegmentGeometryEdit is the deferred open of a segment's edit, and its cancel. */
interface SegmentGeometryEdit {
  /** Drops an open the single click scheduled. */
  readonly cancel: () => void;
  /** Opens the geometry editor once the double-click window has passed. */
  readonly editGeometry: () => void;
}

/**
 * useSegmentGeometryEdit is the row's open of the geometry editor, held for the double-click
 * window, with the cancel a rename that arrives instead takes.
 *
 * A hook of the module's own, apart from {@link useSegmentRow}, which holds what the row reads
 * and derives.
 */
const useSegmentGeometryEdit = ({
  activitySlug,
  failureRef,
  onEditGeometry,
  segmentId,
}: UseSegmentGeometryEditOptions): SegmentGeometryEdit => {
  const deferredEdit = useDeferredClick();
  const beginSegmentEdit = useBeginSegmentEdit(activitySlug);

  // A refused begin is handed on like the row's other refusals rather than swallowed: the
  // one-edit-at-a-time gate declines this while another engine is armed, and a click that
  // silently does nothing reads as the studio having missed it. A null answer is not a
  // refusal: nothing was dispatched, because the chain does not carry the id.
  //
  // A begin that throws before it dispatches (a stored geometry the seed cannot read) is handed
  // on the same way: nobody awaits this promise, so its rejection would be nobody's.
  const editGeometry = useCallback(() => {
    deferredEdit.schedule(() => {
      if (onEditGeometry) {
        onEditGeometry();

        return;
      }

      void beginSegmentEdit(segmentId).then(
        (result) => {
          if (result !== null && !result.ok) {
            failureRef.current?.({ result, verb: "editBegin" });
          }
        },
        (reason: unknown) => {
          failureRef.current?.({
            result: {
              code: "internal",
              error: `The edit of segment ${segmentId} could not begin: ${reason instanceof Error ? reason.message : String(reason)}`,
              ok: false,
            },
            verb: "editBegin",
          });
        },
      );
    });
    // oxlint-disable-next-line react/exhaustive-deps -- the method is the dependency, and the object it is read off is a new one on every render.
  }, [beginSegmentEdit, deferredEdit.schedule, failureRef, onEditGeometry, segmentId]);

  return { cancel: deferredEdit.cancel, editGeometry };
};

/**
 * useSegmentRow is the whole of a segment row that is not markup: its verbs, the rename state
 * machine, the hover surfaces of the row and of the map, and the posture the renderer branches
 * on.
 *
 * **Hovering the row emphasises its segment on the map, and leaving restores the itinerary's.**
 * That pairing is the reason it lives here rather than at a call site: a row that emphasised on
 * enter and forgot to restore on leave leaves the map dimmed around one segment forever, and
 * the bug is invisible until a user moves the pointer away. A row unmounted under the pointer
 * restores it too. A row with no `itineraryId` is a draft's, whose id is on no tile: it sends
 * the map no emphasis, since one that lights nothing dims every line.
 *
 * Everything is derived from the store and the provider except the three sentences and the
 * optional edit override: see {@link UseSegmentRowOptions}.
 *
 * @returns The {@link SegmentRow} a renderer draws from.
 */
export const useSegmentRow = <TElement extends HTMLElement = HTMLDivElement>({
  activitySlug,
  agentLockHint = null,
  itineraryId,
  onEditGeometry,
  onFailure,
  peerLockHint = null,
  segmentId,
  segmentName,
  unsavedHint = null,
}: UseSegmentRowOptions): SegmentRow<TElement> => {
  const emphasis = useRowEmphasis({ id: segmentId, itineraryId, mode: "segment" });
  const agentDriving = useAgentDriving();
  const actions = useSegmentRowActions({ itineraryId: itineraryId ?? "", segmentId });
  const { hovered: mapHovered, rowRef } = useMapHoveredRow<TElement>("segment", segmentId);

  const [active, setActive] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const locked = peerLockHint !== null || agentDriving;
  const rename = useInlineRename({
    locked,
    name: segmentName,
    onCommit: actions.rename,
    validate: isDisplayName,
  });

  // The failure the row's verbs report is handed on rather than raised: where a refusal belongs
  // on screen is a rendering decision, and phrasing one is copy. An EFFECT rather than a call
  // inside the verb, because `lastFailure` is state: reporting it during render would run on
  // every render the row does for anything else.
  //
  // Read through a ref, and the effect depends on the FAILURE alone. `onFailure` is the most
  // natural inline arrow a consumer will ever write (`onFailure={(f) => notify(t(f.verb))}`),
  // and an inline arrow has a new identity every render, so depending on it re-runs this
  // effect on every render the row does for any reason while a failure stands. One refusal
  // then raises one toast per keystroke somewhere else on the page, and the consumer's own
  // code looks like the cause.
  const failureRef = useLatestRef(onFailure);
  const lastFailure = actions.lastFailure;
  useEffect(() => {
    if (lastFailure !== null) {
      failureRef.current?.(lastFailure);
    }
  }, [failureRef, lastFailure]);

  const { cancel: cancelEdit, editGeometry } = useSegmentGeometryEdit({
    activitySlug,
    failureRef,
    onEditGeometry,
    segmentId,
  });

  const startRename = useCallback(() => {
    cancelEdit();
    rename.start();
    // oxlint-disable-next-line react/exhaustive-deps -- the method is the dependency, and the object it is read off is a new one on every render.
  }, [cancelEdit, rename.start]);

  const onMouseEnter = useCallback(() => {
    setActive(true);
    emphasis.emphasise();
    // oxlint-disable-next-line react/exhaustive-deps -- the method is the dependency, and the object it is read off is a new one on every render.
  }, [emphasis.emphasise]);

  const onMouseLeave = useCallback(() => {
    setActive(false);
    emphasis.restore();
    // oxlint-disable-next-line react/exhaustive-deps -- the method is the dependency, and the object it is read off is a new one on every render.
  }, [emphasis.restore]);

  // Focus moving into the row reveals the `…` trigger; focus leaving the whole row (the
  // related target is outside its subtree) hides it again, so a keyboard user can always tab
  // to the menu and it fades back out on the way past.
  const onBlur = useCallback((event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setActive(false);
    }
  }, []);

  const posture = useMemo<SegmentRowPostureState>(() => {
    if (unsavedHint !== null) {
      return { kind: "unsaved", reason: unsavedHint };
    }

    if (rename.editing) {
      return { kind: "renaming" };
    }

    if (peerLockHint !== null) {
      return { kind: "peerLocked", reason: peerLockHint };
    }

    if (agentDriving && agentLockHint !== null) {
      return { kind: "agentDriving", reason: agentLockHint };
    }

    return { kind: "interactive" };
  }, [agentDriving, agentLockHint, peerLockHint, rename.editing, unsavedHint]);

  const rowProps = useMemo(
    () => ({
      onBlur,
      onFocus: () => setActive(true),
      onMouseEnter,
      onMouseLeave,
      ref: rowRef,
    }),
    [onBlur, onMouseEnter, onMouseLeave, rowRef],
  );

  const pluginTarget = useMemo<StudioPluginTarget<"segment.menu">>(
    () => ({ itineraryId: itineraryId ?? null, segmentId }),
    [itineraryId, segmentId],
  );

  return useMemo(
    () => ({
      active,
      actions,
      editGeometry,
      mapHovered,
      menuOpen,
      pluginTarget,
      posture,
      rename,
      rowProps,
      setMenuOpen,
      startRename,
    }),
    [
      active,
      actions,
      editGeometry,
      mapHovered,
      menuOpen,
      pluginTarget,
      posture,
      rename,
      rowProps,
      startRename,
    ],
  );
};
