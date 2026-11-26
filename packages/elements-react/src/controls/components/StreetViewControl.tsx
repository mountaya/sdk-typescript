import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from "react";

import { metersToRoute } from "@mountaya/elements";
import { STREETVIEW_MIN_ZOOM } from "@mountaya/elements/layers";

import { useMountayaMap } from "../../headless/providers/MountayaElementsProvider.js";
import { useZoomAtLeast } from "../../hooks/useCamera.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { ControlTooltip } from "../../primitives/components/ControlTooltip.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";
import { useCorridorBand } from "../hooks/useCorridorBand.js";
import { ghostTransform, useStreetViewDrag } from "../hooks/useStreetViewDrag.js";
import type { StreetViewBounds } from "../rules/streetViewCorridor.js";
import { askStreetViewCoverage, writeMissingPeerOnce } from "../rules/streetViewLoader.js";

/** How long the miss bounce runs, and how long the notice stays up with it. */
const BOUNCE_MS = 1_800;

/** The size of the glyph in hand, larger than the one in the stack so it reads as lifted. */
const GHOST_SIZE = 28;

/**
 * The ghost is fixed to the viewport and follows the pointer by transform alone.
 *
 * Hoisted because the pointer stream is high-frequency: a fresh object here would be a new
 * style prop on every move, and the transform itself is written to the node directly rather
 * than through React for the same reason.
 */
const ghostStyle: CSSProperties = { insetBlockStart: 0, insetInlineStart: 0, position: "fixed" };

/** Why a drop was refused, for an application that surfaces its own message. */
export type StreetViewMiss = "outsideRoute" | "unavailable";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls", "streetView", "tooltips"] as const;

/** An override of the words {@link StreetViewControl} renders. */
export type StreetViewControlStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

interface StreetViewControlBaseProps {
  readonly className?: string | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: StreetViewControlStrings | undefined;
  readonly style?: ElementStyle | undefined;
  /**
   * The zoom below which the handle is inert.
   *
   * Left out, it is `STREETVIEW_MIN_ZOOM` from `@mountaya/elements/layers`, the zoom below which
   * the coverage tiles are too coarse to aim a drop at.
   *
   * @default 13
   */
  readonly minZoom?: number | undefined;
  /**
   * The Maps JS API key the coverage check is made with.
   *
   * Never ours: Street View is Google's product billed to whoever asks for it, so the key
   * belongs to the application. Without one, and without an `onDrop` of your own, the
   * control renders nothing at all, because a handle whose every drop must fail is worse
   * than an absent one.
   */
  readonly googleMapsApiKey?: string | undefined;
  /**
   * Bounds the droppable area to an itinerary, and draws that corridor for the length of a drag.
   */
  readonly bounds?: StreetViewBounds | undefined;
  /**
   * Overrides what a grab does. Unset, the map shows Street View coverage and the corridor.
   *
   * Paired with `onDragEnd`, which is called on EVERY path that ends a drag: a release, a
   * pointer cancel, a capture the browser took back, a zoom falling below the threshold with the
   * handle still held, and the control leaving the page mid-drag. An override that shows
   * something has to be told to take it down again by every one of them.
   *
   * This is also the pair that makes the handle live with **no map in context**, where every
   * other control here is made live by whichever single handler replaces its default. The
   * asymmetry is the drop: unprojecting a screen point into a coordinate is the map's own
   * measurement, so a mapless handle can be dragged and can tell an application about the
   * drag, but the drop itself resolves to nothing. Presentational Street View is therefore
   * the drag overrides, and `onDrop`/`onOpen` never fire without a canvas to aim at.
   */
  readonly onDragStart?: (() => void) | undefined;
  /** Overrides what the end of a drag does, on the terms {@link onDragStart} states. */
  readonly onDragEnd?: (() => void) | undefined;
  /**
   * Called when a drop is refused, for an application raising its own message. Only the latest
   * drop is answered: a check a later drop replaced reports nothing, and neither does one that
   * answers after the control was disabled or unmounted.
   */
  readonly onUnavailable?: ((reason: StreetViewMiss) => void) | undefined;
  /**
   * Called when a drop's coverage check failed rather than found no imagery: the optional peer
   * `@googlemaps/js-api-loader` is not installed, Google's own library failed to load, or Google
   * failed the request (a key it does not accept, a quota spent, the network). The drop is
   * refused as `unavailable` all the same, since nothing can be opened.
   *
   * A reader cannot tell this from a place with no imagery, so it is the developer's signal.
   * Without it, a missing peer is written once to the console of a development build, and a
   * failed load or a failed request is reported nowhere.
   */
  readonly onError?: ((error: Error) => void) | undefined;
  /**
   * Replaces the glyph in the handle and in the ghost.
   *
   * For an application with artwork of its own, such as a pegman image its users already
   * recognise.
   */
  readonly children?: ReactNode;
}

/**
 * StreetViewControlProps require exactly one of the two handlers, and the choice is which
 * half of the pipeline you are taking.
 *
 * `onOpen` keeps the default pipeline (unproject, corridor gate, coverage check) and takes
 * the point that survived it, because what a covered drop OPENS is a surface that belongs to
 * the application and cannot be guessed. `onDrop` replaces the pipeline outright and answers
 * for the drop itself: `false` bounces the handle, on whatever grounds the application had.
 */
export type StreetViewControlProps =
  | (StreetViewControlBaseProps & {
      readonly onDrop: (lngLat: [number, number]) => boolean;
      readonly onOpen?: undefined;
    })
  | (StreetViewControlBaseProps & {
      readonly onDrop?: undefined;
      readonly onOpen: (lngLat: [number, number]) => void;
    });

/**
 * StreetViewControl is the handle a user drags onto the map to look around.
 *
 * Street View opens AT a place, so the gesture that opens it names one. Pressing the handle
 * captures the pointer, turns on Google's coverage raster so the user can see where imagery
 * exists, and lifts a ghost that follows the cursor; releasing over the map unprojects the drop,
 * gates it on the corridor when there is one, asks Google whether a panorama is there, and either
 * hands the point to `onOpen` or bounces the handle with a notice. A press that does not drag,
 * and Enter or Space on the focused handle, runs the same pipeline at the map's centre, so a
 * reader who cannot drag opens Street View too. Escape while the handle is held ends the drag
 * with no drop.
 *
 * **The corridor gate runs before the coverage check, always.** The check is a billed request
 * against the application's own key, so an off-itinerary drop must never reach it.
 *
 * Below `minZoom` the handle is inert rather than absent (dimmed, undraggable, and carrying
 * a tooltip that names the reason), so the affordance stays discoverable and its return on
 * zoom-in is obvious. A zoom that falls below the threshold with the handle still held ends
 * the drag then and there, so a drop can never land from a view where it is disabled. A map
 * the provider replaces under the held handle ends it too: the coverage raster and the corridor
 * come down over the map the drag began on, and the release that follows resolves no drop.
 *
 * @example
 * ```tsx
 * declare const openPanorama: (lngLat: [number, number]) => void;
 *
 * <StreetViewControl googleMapsApiKey="YOUR_MAPS_KEY" onOpen={openPanorama} />;
 * ```
 */
export const StreetViewControl = ({
  bounds,
  children,
  className,
  disabled = false,
  googleMapsApiKey,
  minZoom = STREETVIEW_MIN_ZOOM,
  onDragEnd,
  onDragStart,
  onDrop,
  onError,
  onOpen,
  onUnavailable,
  strings,
  style,
}: StreetViewControlProps) => {
  const map = useMountayaMap();
  const { controls, streetView, tooltips } = useMountayaScopedStrings(SECTIONS, strings);
  // The comparison rather than the zoom: whether a drop can be aimed from here is all the camera
  // decides, so the handle re-renders when the zoom crosses the threshold and not on every frame
  // of a pinch.
  const zoomedIn = useZoomAtLeast(minZoom);
  const instructionId = useId();
  const rootStyle = useMountayaTokenStyle(style);

  // A refused drop bounces the handle, and says why when it has a reason to give. The two are
  // one piece of state because they share a lifetime: an application that answered for the
  // drop through `onDrop` gets the bounce with no notice, because the reason was not ours.
  const [refused, setRefused] = useState<{ readonly notice: StreetViewMiss | null } | null>(null);
  const bounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The drop the next coverage answer belongs to. A later drop, a disabled control and an
  // unmount each move it on, so an answer to anything else finds another number and stops.
  const dropSeqRef = useRef(0);
  // Whether a key or a drop handler is there to resolve a drop with. Without either the control
  // renders nothing, so a drag open at that moment has to end first.
  const resolvable = googleMapsApiKey !== undefined || onDrop !== undefined;
  // The control's root, where the band reads the accent in effect.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const band = useCorridorBand(map, bounds, rootRef);

  // With a map, the threshold decides: below it the coverage tiles are too coarse to aim
  // from. Without one there is no zoom to read, only the identity pose's, so what decides
  // instead is whether the drag has been taken over, which is the only mode a mapless handle
  // has.
  const enabled = !disabled && (map !== null ? zoomedIn : onDragStart !== undefined);

  useEffect(
    () => () => {
      if (bounceTimerRef.current !== null) {
        clearTimeout(bounceTimerRef.current);
      }
    },
    [],
  );

  // A host that disables the control, as a run lock does, withdraws the drops still being
  // checked: a panorama opened by one would be the reader acting under the lock. The control
  // leaving the page withdraws them too.
  useEffect(() => {
    if (disabled) {
      dropSeqRef.current += 1;
    }
  }, [disabled]);
  useEffect(
    () => () => {
      dropSeqRef.current += 1;
    },
    [],
  );

  const bounce = (notice: StreetViewMiss | null) => {
    setRefused({ notice });
    if (bounceTimerRef.current !== null) {
      clearTimeout(bounceTimerRef.current);
    }

    bounceTimerRef.current = setTimeout(() => setRefused(null), BOUNCE_MS);
  };

  const resolve = (lngLat: [number, number]) => {
    if (onDrop !== undefined) {
      // The application answered for the drop, including for why it refused: bounce without a
      // notice of ours, which would be this package guessing at a reason it was not given.
      if (!onDrop(lngLat)) {
        bounce(null);
      }

      return;
    }

    if (bounds !== undefined) {
      const within =
        bounds.lines.length > 0 && metersToRoute(lngLat, bounds.lines) <= bounds.radiusMeters;

      if (!within) {
        bounce("outsideRoute");
        onUnavailable?.("outsideRoute");

        return;
      }
    }

    if (googleMapsApiKey === undefined) {
      return;
    }

    dropSeqRef.current += 1;
    const drop = dropSeqRef.current;

    void askStreetViewCoverage(lngLat, googleMapsApiKey).then((answer) => {
      // Google answers in its own order, and the first check of a page waits on its script. An
      // answer to a drop that is no longer the latest opens nothing and bounces nothing.
      if (drop !== dropSeqRef.current) {
        return;
      }

      if (answer.covered) {
        onOpen?.(lngLat);

        return;
      }

      if (answer.loadFailure !== undefined) {
        if (onError !== undefined) {
          onError(answer.loadFailure);
        } else if (answer.peerMissing) {
          writeMissingPeerOnce(answer.loadFailure);
        }
      }

      if (answer.requestFailure !== undefined) {
        onError?.(answer.requestFailure);
      }

      bounce("unavailable");
      onUnavailable?.("unavailable");
    });
  };

  const drag = useStreetViewDrag({
    live: enabled && resolvable,
    map,
    // A drop is measured against the map's own container, which is what `unproject` measures
    // from, rather than against whatever positioned ancestor the control sits in.
    onDrop: (clientX, clientY) => {
      if (map === null) {
        return;
      }

      const rect = map.raw.getContainer().getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;

      // A drop outside the canvas is discarded rather than clamped: there is nothing to look
      // at past the edge, and clamping would open a panorama the user did not aim at.
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
        return;
      }

      resolve(map.unproject([x, y]));
    },
    onDragEnd: (began) => {
      if (onDragEnd !== undefined) {
        onDragEnd();

        return;
      }

      began?.setStreetviewCoverage(false);
      band.hide();
    },
    // A press with no drag aims at the place the map shows: its centre.
    onClick: () => {
      if (map !== null) {
        resolve([...map.getCamera().center]);
      }
    },
    onDragStart: () => {
      if (onDragStart !== undefined) {
        onDragStart();

        return;
      }

      map?.setStreetviewCoverage(true);
      band.show();
    },
  });
  const { dragging, ghostRef, handlers, pressPoint } = drag;

  if (googleMapsApiKey === undefined && onDrop === undefined) {
    // Nothing to render: the default pipeline ends in a coverage check that needs a key, so
    // without one, and without an application taking the drop itself, every drag would end
    // in silence. Returned after the hooks, so the control keeps a stable hook order while a
    // key resolves, and so it renders nothing rather than throwing on a server.
    return null;
  }

  const description = zoomedIn
    ? tooltips.streetView.description
    : tooltips.streetView.unavailableDescription;

  return (
    <ElementTokenScope>
      {/* The same anchor a panel button uses, and for the same reason: the notice is a
          floating thing positioned beside the button that raised it. */}
      <div className={cx("mtya-panel-anchor", className)} ref={rootRef} style={rootStyle}>
        <ControlTooltip description={description} title={tooltips.streetView.title}>
          <button
            aria-describedby={instructionId}
            aria-disabled={!enabled}
            aria-label={controls.streetView}
            className="mtya-control-button mtya-pegman"
            data-bouncing={refused === null ? undefined : "true"}
            data-dragging={dragging ? "true" : undefined}
            data-mtya-control="streetview"
            onClick={handlers.onClick}
            onLostPointerCapture={handlers.onLostPointerCapture}
            onPointerCancel={handlers.onPointerCancel}
            onPointerDown={handlers.onPointerDown}
            onPointerMove={handlers.onPointerMove}
            onPointerUp={handlers.onPointerUp}
            type="button"
          >
            {children ?? <Glyph name="streetview" />}
          </button>
        </ControlTooltip>

        {/* The gesture, written out for a reader who cannot see the handle lift. The label
            names the control; this says the thing about it that is not obvious: that it is
            dragged, or pressed to look around the map's centre. */}
        <span className="mtya-visually-hidden" id={instructionId}>
          {streetView.pegman}
        </span>

        {refused?.notice === undefined || refused.notice === null ? null : (
          <p className="mtya-streetview-notice" role="status">
            <strong>{streetView.title}</strong>{" "}
            {refused.notice === "outsideRoute" ? streetView.outsideRoute : streetView.unavailable}
          </p>
        )}
      </div>

      {dragging ? (
        <div
          className="mtya-pegman-ghost"
          ref={ghostRef}
          style={{
            ...ghostStyle,
            transform:
              pressPoint.current === null
                ? undefined
                : ghostTransform(pressPoint.current[0], pressPoint.current[1]),
          }}
        >
          {children ?? <Glyph name="streetview" size={GHOST_SIZE} />}
        </div>
      ) : null}
    </ElementTokenScope>
  );
};
