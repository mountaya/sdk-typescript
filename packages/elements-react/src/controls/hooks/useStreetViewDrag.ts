import {
  type ComponentProps,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

import type { MountayaMap } from "@mountaya/elements";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";

/**
 * How far a press may travel, in CSS pixels, and still be a press rather than a drag. A pointer
 * jitters as it is pressed and released, and a drop a few pixels from the handle is no aim.
 */
const DRAG_THRESHOLD_PX = 4;

/** What the handle's drag answers to. */
interface StreetViewDragOptions {
  /**
   * Whether a drag may begin and may go on. A drag open as it turns false ends then and there,
   * with no drop: a zoom falling below the threshold, a key withdrawn, a control disabled.
   */
  readonly live: boolean;
  /** The map the drag is aimed at, or null where there is none. */
  readonly map: MountayaMap | null;
  /** Called as a drag begins: once a press has moved past the distance a press may travel. */
  readonly onDragStart: () => void;
  /** Called on every path that ends a drag, with the map the drag began over. */
  readonly onDragEnd: (began: MountayaMap | null) => void;
  /** Called with the viewport point a drag that moved was released at. */
  readonly onDrop: (clientX: number, clientY: number) => void;
  /** Called for a press that did not drag: a click that did not move, Enter or Space. */
  readonly onClick: () => void;
}

/** The handlers the handle's `<button>` takes, under React's own names. */
type StreetViewDragHandlers = Required<
  Pick<
    ComponentProps<"button">,
    | "onClick"
    | "onLostPointerCapture"
    | "onPointerCancel"
    | "onPointerDown"
    | "onPointerMove"
    | "onPointerUp"
  >
>;

/** The pointer handlers the handle takes, and what the ghost in hand is drawn from. */
interface StreetViewDrag {
  /** Whether a drag is open. */
  readonly dragging: boolean;
  /** The ghost's node, which each pointer move places without a render. */
  readonly ghostRef: RefObject<HTMLDivElement | null>;
  /** Where the press began, so the ghost's first frame paints under the pointer. */
  readonly pressPoint: RefObject<readonly [number, number] | null>;
  /** The handlers the handle's `<button>` takes. */
  readonly handlers: StreetViewDragHandlers;
}

/** Centres the ghost on the pointer, one place, shared by the first paint and every move. */
export const ghostTransform = (clientX: number, clientY: number): string =>
  `translate(${clientX}px, ${clientY}px) translate(-50%, -100%)`;

/**
 * useStreetViewDrag runs the drag of the Street View handle: the pointer capture, the ghost in
 * hand, and every path that ends a drag.
 *
 * A press becomes a drag once it moves past the distance a press may travel, so a click puts up
 * nothing. A drag ends on a release, a pointer cancel, a capture the browser takes back, Escape,
 * `live` turning false, the map being replaced under the held handle and the control leaving the
 * page. Each calls `onDragEnd` once, with the map the drag began over, and only a release of a
 * drag calls `onDrop`. The Escape that ends a drag is the control's, and reaches no other
 * listener. A press that did not move, and Enter or Space on the handle, call `onClick` instead,
 * so a reader who cannot drag still opens Street View.
 */
export const useStreetViewDrag = ({
  live,
  map,
  onClick: onPress,
  onDragEnd,
  onDragStart,
  onDrop,
}: StreetViewDragOptions): StreetViewDrag => {
  const [dragging, setDragging] = useState(false);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  // The press point. The ghost mounts a render after the press, so its own ref is still null on
  // the tick that starts the drag.
  const pressPoint = useRef<readonly [number, number] | null>(null);
  // The handle and pointer of the live press, held so an end that carries no pointer event can
  // still release the capture, the map the press began over, and whether it has become a drag.
  const captureRef = useRef<{
    began: boolean;
    map: MountayaMap | null;
    pointerId: number;
    target: HTMLButtonElement;
  } | null>(null);
  // Whether the click that follows the last press was answered already: by a drop, or by an
  // Escape that ended the drag.
  const clickAnsweredRef = useRef(false);
  const latest = useLatestRef({ onDragEnd, onDragStart, onPress });

  /**
   * Releases the capture and drops the drag flags, whichever path is ending the press, and tells
   * `onDragEnd` where the press had become a drag.
   *
   * The first path to arrive ends it and every later one finds nothing open: a release is
   * followed by the capture coming back, and an unmount may follow either.
   */
  const release = (): void => {
    const capture = captureRef.current;
    if (capture === null) {
      return;
    }

    captureRef.current = null;
    // Asked first: releasing a capture the browser already took back throws where the pointer
    // is gone with it.
    if (capture.target.hasPointerCapture?.(capture.pointerId) !== false) {
      capture.target.releasePointerCapture?.(capture.pointerId);
    }

    if (capture.began) {
      setDragging(false);
      latest.current.onDragEnd(capture.map);
    }
  };

  /** Turns the live press into a drag, once. */
  const begin = (): void => {
    const capture = captureRef.current;
    if (capture === null || capture.began) {
      return;
    }

    capture.began = true;
    setDragging(true);
    latest.current.onDragStart();
  };

  // Read by the effects below, which fire on their own conditions and not at every render.
  const releaseRef = useLatestRef(release);

  // A handle that stops being live with a press open may never see its pointer come up.
  useEffect(() => {
    if (!live) {
      releaseRef.current();
    }
  }, [live, releaseRef]);

  // Escape ends the drag where the reader holds it, and the release and the click that follow
  // resolve nothing. It is heard as it enters the document and goes no further, since the press
  // meant to drop the handle and nothing else: a host's own Escape binding stays unaware of it.
  useEffect(() => {
    if (!dragging) {
      return;
    }

    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        clickAnsweredRef.current = true;
        releaseRef.current();
      }
    };
    document.addEventListener("keydown", cancel, true);

    return () => document.removeEventListener("keydown", cancel, true);
  }, [dragging, releaseRef]);

  // The control leaving the page is an end of the drag like any other, and the one no pointer
  // event reports.
  useEffect(() => () => releaseRef.current(), [releaseRef]);

  // A map the provider replaces while the handle is held ends the drag: the aim was taken over
  // the map that is going.
  useEffect(
    () => () => {
      if (captureRef.current?.map === map) {
        releaseRef.current();
      }
    },
    [map, releaseRef],
  );

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    // The primary button alone lifts the handle. A touch and a pen report it too.
    if (!live || event.button !== 0) {
      return;
    }

    clickAnsweredRef.current = false;
    pressPoint.current = [event.clientX, event.clientY];
    // Best-effort: pointer capture keeps move and up flowing to the handle once the cursor has
    // left it, and not every environment implements it.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    captureRef.current = {
      began: false,
      map,
      pointerId: event.pointerId,
      target: event.currentTarget,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const capture = captureRef.current;
    if (capture === null) {
      return;
    }

    if (!capture.began) {
      if (!travelled(event.clientX, event.clientY)) {
        return;
      }
      // The ghost mounts with this render and paints its first frame where the pointer is now.
      pressPoint.current = [event.clientX, event.clientY];
      begin();
    }

    if (ghostRef.current !== null) {
      ghostRef.current.style.transform = ghostTransform(event.clientX, event.clientY);
    }
  };

  /** Whether the pointer stands further from the press than a press may travel. */
  const travelled = (clientX: number, clientY: number): boolean => {
    const [pressX, pressY] = pressPoint.current ?? [clientX, clientY];

    return Math.hypot(clientX - pressX, clientY - pressY) > DRAG_THRESHOLD_PX;
  };

  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    if (captureRef.current === null) {
      return;
    }

    const { clientX, clientY } = event;
    // A release far from the press with no move reported between is a drag all the same.
    const moved = captureRef.current.began || travelled(clientX, clientY);
    if (moved) {
      begin();
    }
    release();

    // A press that did not move is answered by the click that follows it.
    clickAnsweredRef.current = moved;
    if (moved) {
      onDrop(clientX, clientY);
    }
  };

  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    // A click a keyboard sends (`detail` 0) follows no press, so nothing answered it.
    const answered = event.detail !== 0 && clickAnsweredRef.current;
    clickAnsweredRef.current = false;

    if (live && !answered) {
      latest.current.onPress();
    }
  };

  return {
    dragging,
    ghostRef,
    handlers: {
      onClick,
      // A capture the browser took back with neither a cancel nor a release. It also follows
      // every release, by which time the drag has ended and this does nothing.
      onLostPointerCapture: release,
      onPointerCancel: release,
      onPointerDown,
      onPointerMove,
      onPointerUp,
    },
    pressPoint,
  };
};
