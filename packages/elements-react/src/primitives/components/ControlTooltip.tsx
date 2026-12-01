import { cloneElement, type ReactElement, type ReactNode, useId, useState } from "react";

import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";
import { cx } from "../rules/cx.js";

/** The props of {@link ControlTooltip}. */
export interface ControlTooltipProps {
  readonly title: string;
  readonly description: string;
  readonly className?: string | undefined;
  readonly style?: ElementStyle | undefined;
  /**
   * Suppresses the bubble entirely.
   *
   * Used while the control's own panel or modal is open, so a tooltip never covers the
   * surface its own button just revealed.
   */
  readonly disabled?: boolean | undefined;
  /**
   * Which side of the control the bubble opens on, for a caller that knows where its control
   * sits.
   *
   * @default Inward, from the corner of the `<MapControls>` stack the control is in: toward the
   * inline start in a stack on the map's inline end, and toward the inline end in a stack at
   * `top-left` or `bottom-left`. A control outside any stack opens toward the inline start.
   */
  readonly side?: "left" | "right" | "top" | "bottom" | undefined;
  /**
   * The control the bubble describes: one element that takes `aria-describedby`.
   *
   * While the bubble is open the control is handed its id there, after any description the
   * control already names, so a keyboard reader hears the second line with the control's name.
   */
  readonly children: ReactElement<{ "aria-describedby"?: string | undefined }>;
}

/**
 * ControlTooltip is the two-line label beside every map control: the control's name, then a
 * dimmed sentence saying what it does.
 *
 * Hand-built rather than taken from a UI library, and that is the point of the package
 * boundary rather than an omission: a tooltip is thirty lines, and taking a component
 * library for it would put that library in every consumer's bundle and force its theme onto
 * their map.
 *
 * It opens on hover **and on focus**, and closes on Escape. Hover-only tooltips are the most
 * common a11y regression in map chrome: the description is the only place the control's
 * purpose is written, so a keyboard user who could never reach it would be navigating a row
 * of unlabelled squares.
 */
export const ControlTooltip = ({
  title,
  description,
  className,
  style,
  disabled = false,
  side,
  children,
}: ControlTooltipProps) => {
  const [open, setOpen] = useState(false);
  const id = useId();
  const rootStyle = useMountayaTokenStyle(style);

  const visible = open && !disabled;
  // The bubble is named only while it is in the document: an id that resolves to nothing is a
  // description assistive technology follows to nowhere.
  const described = [children.props["aria-describedby"], visible ? id : undefined]
    .filter((reference) => reference !== undefined && reference !== "")
    .join(" ");

  return (
    <ElementTokenScope>
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- the wrapper mirrors the child control's own hover and focus; the control itself carries the semantics. */}
      <div
        className={cx("mtya-tooltip-anchor", className)}
        onBlur={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
          }
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        style={rootStyle}
      >
        {cloneElement(children, { "aria-describedby": described === "" ? undefined : described })}
        {visible ? (
          <span className="mtya-tooltip" data-side={side} id={id} role="tooltip">
            <span className="mtya-tooltip-title">{title}</span>
            <span className="mtya-tooltip-description">{description}</span>
          </span>
        ) : null}
      </div>
    </ElementTokenScope>
  );
};

/** The props of {@link ControlGroup}. */
export interface ControlGroupProps {
  /** `vertical` stacks the buttons into one flush chip, which is the stack's own idiom. */
  readonly orientation?: "vertical" | "horizontal" | undefined;
  readonly className?: string | undefined;
  readonly style?: ElementStyle | undefined;
  /**
   * Whether every control in the group is disabled, which flattens the raised surface.
   *
   * A property of the GROUP, not an instruction to its children: each control keeps its own
   * `disabled`, because a group regularly holds one live control beside a gated one. Set
   * this only when all of them are off, or the chip stops looking raised while something
   * inside it is still pressable.
   */
  readonly disabled?: boolean | undefined;
  readonly children: ReactNode;
}

/**
 * ControlGroup joins adjacent buttons into a single raised surface.
 *
 * The shadow belongs to the group, not to each button: per-button shadows stack at the
 * seams and read as a gap between two controls that are meant to be one.
 */
export const ControlGroup = ({
  orientation = "vertical",
  className,
  style,
  disabled = false,
  children,
}: ControlGroupProps) => {
  const rootStyle = useMountayaTokenStyle(style);

  return (
    <ElementTokenScope>
      <div
        className={cx("mtya-control-group", className)}
        data-disabled={disabled ? "true" : undefined}
        data-orientation={orientation}
        style={rootStyle}
      >
        {children}
      </div>
    </ElementTokenScope>
  );
};
