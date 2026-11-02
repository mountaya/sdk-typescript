import { memo, type ReactNode } from "react";

import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";
import { cx } from "../rules/cx.js";

/** The props of {@link OptionRow}. */
export interface OptionRowProps {
  /**
   * `radio` for a choice that replaces the last one, `checkbox` for one that stacks.
   *
   * This is not decoration. It is the same distinction the layers manifest draws between a
   * classic overlay and an enrichment, surfaced to assistive technology: a screen-reader
   * user hearing "radio button" learns that selecting this will deselect the other, which
   * is the rule the whole picker rests on.
   */
  readonly kind: "radio" | "checkbox";
  /** Groups the radios that replace one another. Ignored for a checkbox. */
  readonly name?: string | undefined;
  readonly label: string;
  readonly checked: boolean;
  readonly onSelect: () => void;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  readonly style?: ElementStyle | undefined;
  /** Rendered after the label: a badge, a lock. */
  readonly children?: ReactNode;
}

/**
 * OptionRow is one selectable line in a panel.
 *
 * A real `<input>` inside a `<label>`, not a `<button role="radio">`. The ARIA form is worse in
 * every way that matters: it needs roving tabindex and arrow keys implemented by hand to match
 * what a radio group does natively, it needs `aria-checked` kept in step, and getting any of it
 * slightly wrong produces a control that announces correctly and behaves wrongly. The native
 * element brings grouping, arrow-key navigation and the checked state with it.
 *
 * The input is visually hidden rather than `display: none`: a hidden input is not
 * focusable, which would take the group off the keyboard entirely.
 *
 * A radio reports a repeat press as well as a change, and that is load-bearing rather than
 * defensive. Pressing an already-selected radio fires no `change` event, so a picker wired
 * to `onChange` alone can never hear "the user pressed the thing that is already on", and
 * for a classic overlay, whose selection is exclusive, that press is the ONLY way to turn it
 * off. Wired to change alone the overlay can be exchanged but never cleared, with nothing
 * failing.
 */
export const OptionRow = memo(function OptionRow({
  kind,
  name,
  label,
  checked,
  onSelect,
  disabled = false,
  className,
  style,
  children,
}: OptionRowProps) {
  const rootStyle = useMountayaTokenStyle(style);

  return (
    <ElementTokenScope>
      <label className={cx("mtya-option", className)} data-checked={checked} style={rootStyle}>
        <input
          checked={checked}
          className="mtya-option-input"
          disabled={disabled}
          name={name}
          onChange={onSelect}
          onClick={() => {
            // Only the repeat press, and only for a radio. The test is the RENDERED `checked`,
            // not the node's live state: by the time a click lands on a previously-unselected
            // radio the browser has already checked it, so reading the DOM here would report
            // every press as a repeat and call onSelect twice. A checkbox needs none of this:
            // it fires change on every press.
            if (kind === "radio" && checked && !disabled) {
              onSelect();
            }
          }}
          type={kind}
        />
        <span className="mtya-option-label">{label}</span>
        {/*
      A separator, because the label wraps the input and so its whole text content IS the
      accessible name. Without it a locked row announces as "SlopeRestricted": the badge is there
      precisely to tell a screen-reader user the option is out of reach, and run together
      with the label it says something else instead. The row is a flex container, so a
      whitespace-only text node between items is not laid out and nothing moves.
    */}{" "}
        {children}
      </label>
    </ElementTokenScope>
  );
});
