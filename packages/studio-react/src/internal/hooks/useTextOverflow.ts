import { type RefObject, useLayoutEffect, useRef, useState } from "react";

import { MILLISECONDS_PER_SECOND } from "@mountaya/elements/units";

// One-direction scroll speed for the reveal marquee. A constant px/sec keeps a
// short and a long name moving at the same visual pace, so the duration grows
// with the hidden tail rather than the speed.
const MARQUEE_SPEED_PX_PER_SEC = 60;

// Floor on the one-direction duration: a name that overflows by only a few
// pixels would otherwise scroll faster than the eye can follow, so the reveal
// never runs quicker than this even when the tail is tiny.
const MARQUEE_MIN_DURATION_MS = 2000;

/**
 * TextOverflow is what useTextOverflow hands back: the two refs the caller wires
 * to the clip and content elements, plus the measured horizontal overflow.
 * `overflowPx` is 0 whenever the text fits, so a caller can treat it as the
 * "is the name truncated" flag as well as the marquee's travel distance.
 */
interface TextOverflow {
  readonly clipRef: RefObject<HTMLDivElement | null>;
  readonly contentRef: RefObject<HTMLSpanElement | null>;
  readonly overflowPx: number;
}

/**
 * useTextOverflow measures how far a single line of text overflows its clip box.
 * The caller wires `clipRef` to a fixed-width element (its `clientWidth` is the
 * space available) and `contentRef` to the inner text element (its `scrollWidth`
 * is the text's natural width); `overflowPx` is the positive difference, or 0
 * when the text fits. The measurement runs in a layout effect keyed on `text` so
 * it reflects the rendered glyphs, and a ResizeObserver on the CLIP re-measures
 * when the available width changes. The clip is observed rather than the content
 * because the content's width is unstable (a hover marquee expands it to its
 * full natural width), whereas the clip stays put, so observing the clip avoids
 * a feedback loop where the marquee's own expansion retriggers the measurement.
 */
export const useTextOverflow = (text: string): TextOverflow => {
  const clipRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState<number>(0);

  useLayoutEffect(() => {
    const clip = clipRef.current;
    const content = contentRef.current;

    if (!(clip && content)) {
      return;
    }

    // `text` is READ here rather than named as a bare change signal, and that is deliberate:
    // an empty string overflows nothing, so the answer is 0 without touching layout. It also
    // makes the dependency below a real one: a linter that saw only an unread `[text]` would
    // offer to remove it, and removing it leaves a stale width on every rename.
    const measure = (): void => {
      setOverflowPx(text === "" ? 0 : Math.max(0, content.scrollWidth - clip.clientWidth));
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const ro = new ResizeObserver(measure);
    ro.observe(clip);

    return () => {
      ro.disconnect();
    };
  }, [text]);

  return { clipRef, contentRef, overflowPx };
};

/**
 * marqueeDurationMs gives the one-direction duration for a reveal marquee that
 * has to travel `overflowPx` pixels. The duration scales with the distance so
 * the scroll speed stays constant, but never drops below a readable floor; it is
 * 0 when nothing overflows. The CSS animation uses `direction: alternate`, so
 * this covers one leg of the trip: the return leg reuses the same duration.
 */
export const marqueeDurationMs = (overflowPx: number): number =>
  overflowPx <= 0
    ? 0
    : Math.max(
        MARQUEE_MIN_DURATION_MS,
        (overflowPx / MARQUEE_SPEED_PX_PER_SEC) * MILLISECONDS_PER_SECOND,
      );
