import type { CSSProperties, ReactNode } from "react";

import { cx } from "@mountaya/elements-react";

import { marqueeDurationMs, useTextOverflow } from "../../internal/hooks/useTextOverflow.js";

/**
 * MarqueeVars carries the two CSS custom properties that drive the reveal
 * marquee (the travel distance and the scroll duration) alongside the standard
 * style fields. The intersection keeps the `--marquee-*` keys typed so they can
 * be set inline without loosening the style object to a string map.
 */
type MarqueeVars = CSSProperties & Record<`--${string}`, string>;

/**
 * MarqueeTextProps wire one clipped line of text. `text` is the plain string the
 * overflow hook measures against the clip width; `children` is what actually
 * renders, so a caller can pass styled nodes (a title's `<mark>` highlight) while
 * the measurement still uses the flat string. `className` lets a host tune the
 * text's typography (size, weight, color) without the marquee owning it.
 */
interface MarqueeTextProps {
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly text: string;
}

/**
 * MarqueeText renders a single line of text that truncates with an ellipsis at
 * rest and, when it overflows its clip box, scrolls left to reveal the hidden
 * tail while an ancestor marked `data-marquee-host` is hovered or focused, then
 * slides back and loops. The travel distance and duration come from the measured
 * overflow so the scroll speed stays constant across strings of different
 * lengths, and the reveal is gated behind `prefers-reduced-motion` so it never
 * runs when the user opts out. The trigger lives on an ancestor rather than the
 * text itself, so a row or card can drive the marquee for the title and subtitle
 * it owns from one hover: the same effect the picker cards use.
 */
export const MarqueeText = ({ children, className, text }: MarqueeTextProps) => {
  const { clipRef, contentRef, overflowPx } = useTextOverflow(text);
  const overflowing = overflowPx > 0;
  const marqueeStyle: MarqueeVars | undefined = overflowing
    ? {
        "--marquee-duration": `${marqueeDurationMs(overflowPx)}ms`,
        "--marquee-shift": `${overflowPx}px`,
      }
    : undefined;

  return (
    <div className={"mtya-marquee-clip"} ref={clipRef}>
      <span
        className={cx("mtya-marquee-text", className)}
        data-overflowing={overflowing ? "true" : undefined}
        ref={contentRef}
        style={marqueeStyle}
      >
        {children}
      </span>
    </div>
  );
};
