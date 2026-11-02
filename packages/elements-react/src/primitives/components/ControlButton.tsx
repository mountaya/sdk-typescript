import type { ReactNode, Ref } from "react";

import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";
import { cx } from "../rules/cx.js";
import { Glyph } from "./Glyph.js";

/** The props of {@link ControlButton}. */
export interface ControlButtonProps {
  /** The accessible name. Required: a control stack of unlabelled squares is unusable. */
  readonly label: string;
  /**
   * The ids of what describes the button beyond its label. `<ControlTooltip>` writes its open
   * bubble's id here.
   */
  readonly "aria-describedby"?: string | undefined;
  readonly className?: string | undefined;
  /** A glyph role from `UI_GLYPHS`. Omit when passing `children` instead. */
  readonly glyph?: string | undefined;
  readonly onClick?: (() => void) | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * Renders the button as a toggle that is on, through `aria-pressed`.
   *
   * Painted as the same calm grey as hover rather than as a filled accent, as `expanded` and
   * `busy` are. Omitted, the button is no toggle and states no pressed state at all.
   */
  readonly pressed?: boolean | undefined;
  /**
   * Whether the surface this button discloses is shown, through `aria-expanded`: a panel
   * toggle states it, and names the surface with `controls`.
   *
   * Painted as `pressed` is while it is `true`.
   */
  readonly expanded?: boolean | undefined;
  /** The id of the surface `expanded` speaks of, written as `aria-controls`. */
  readonly controls?: string | undefined;
  /**
   * Whether the action the button started is still under way, through `aria-busy`: the
   * geolocate button states it while a fix is out.
   *
   * Painted as `pressed` is while it is `true`.
   */
  readonly busy?: boolean | undefined;
  /** The `<button>` element, for a caller that hands focus back to it. */
  readonly ref?: Ref<HTMLButtonElement> | undefined;
  /** Marks the button in the DOM, so the stack's dismiss-on-press can exempt it. */
  readonly kind?: string | undefined;
  readonly style?: ElementStyle | undefined;
  /** Replaces the glyph, for a control drawing something of its own (the compass rose). */
  readonly children?: ReactNode;
}

/**
 * ControlButton is the square chip every map control is built from.
 *
 * A plain `<button>` and a class, deliberately. The alternative, taking a component
 * library's icon button, would put that library in the bundle of every application that
 * renders a zoom control, and impose its theme tokens on a map that has to sit inside
 * someone else's design system.
 *
 * Size, radius, colours and shadow all come from `--mtya-*` custom properties, so an
 * application restyles the whole stack by setting those variables rather than by overriding
 * selectors. Mountaya's own studio does exactly that, mapping its design tokens onto them,
 * which is how one implementation serves both.
 */
export const ControlButton = ({
  label,
  "aria-describedby": describedBy,
  className,
  glyph,
  onClick,
  disabled = false,
  pressed,
  expanded,
  controls,
  busy,
  ref,
  kind,
  style,
  children,
}: ControlButtonProps) => {
  const rootStyle = useMountayaTokenStyle(style);

  return (
    <ElementTokenScope>
      <button
        aria-busy={busy}
        aria-controls={controls}
        aria-describedby={describedBy}
        aria-expanded={expanded}
        aria-label={label}
        aria-pressed={pressed}
        className={cx("mtya-control-button", className)}
        data-mtya-control={kind}
        disabled={disabled}
        onClick={onClick}
        ref={ref}
        style={rootStyle}
        type="button"
      >
        {children ?? (glyph === undefined ? null : <Glyph name={glyph} />)}
      </button>
    </ElementTokenScope>
  );
};
