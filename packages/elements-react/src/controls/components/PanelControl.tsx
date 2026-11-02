import { type KeyboardEvent, type ReactNode, type Ref, useId, useRef } from "react";

import { ControlButton } from "../../primitives/components/ControlButton.js";
import { ControlTooltip } from "../../primitives/components/ControlTooltip.js";
import { cx } from "../../primitives/rules/cx.js";
import { isEmptySlot } from "../../primitives/rules/emptySlot.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/** The props of {@link PanelControl}. */
export interface PanelControlProps {
  readonly label: string;
  readonly tooltipTitle: string;
  readonly tooltipDescription: string;
  readonly glyph: string;
  /**
   * Names the panel in the DOM, on the element that wraps the toggle and the floating panel.
   *
   * The stack's dismiss-on-press reads it there: a press inside the element of the open panel
   * is never a dismissal, and `MapControlsProps.openPanel` names the open panel by this value.
   * A panel the stack ships, or a word of the application's own for a panel it composes.
   */
  readonly kind: string;
  readonly open: boolean;
  /**
   * Called with the state the press is asking for, not with the state it left.
   *
   * The control is controlled (`open` is the caller's), so a bare notification would leave
   * every caller re-deriving `!open` from the value it just rendered, and the two disagree
   * for exactly as long as a press and a re-render are apart.
   */
  readonly onToggle: (open: boolean) => void;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  /**
   * The control's own outermost element, for a caller that has to point at it.
   *
   * One caller and one reason: a floating panel positioned somewhere ELSE on the page has to
   * exempt its own toggle from its outside-click handler, or a press on the toggle closes the
   * panel and the button's own handler immediately reopens it. Reading the button out of the
   * document by its `kind` looks equivalent and is not: it finds the FIRST match on the page,
   * so two maps on one page exempt each other's button, and it finds nothing at all across a
   * shadow root.
   *
   * A panel rendered through `children` needs none of this: it is inside this element already.
   */
  readonly ref?: Ref<HTMLDivElement> | undefined;
  readonly style?: ElementStyle | undefined;
  /**
   * The panel itself, rendered beside the button while open.
   *
   * Omit it when the application positions its own panel: in a drawer, a sidebar, or a
   * layer anchored somewhere other than the button. The control is then the toggle alone,
   * and everything else about it holds: the held paint, the suppressed tooltip, and the
   * `kind` the stack's dismiss-on-press exempts.
   *
   * One of React's empty values (`null`, `false`, what a failed condition hands) reads as
   * omitted, so a conditional panel draws no empty floating box.
   */
  readonly children?: ReactNode;
}

/**
 * PanelControl is a button that owns a floating panel.
 *
 * The behaviours worth naming, because each is easy to lose:
 *
 * The button is a **disclosure**: `aria-expanded` says whether its panel is shown and, while it
 * is, `aria-controls` names the panel, a group labelled by `label`. It is painted held while the
 * panel is open, the same calm grey as hover rather than a filled accent, since a saturated
 * button beside an open panel competes with the panel's own content for attention.
 *
 * **Escape inside the panel closes it**, through `onToggle(false)`, and hands focus back to the
 * button, so a keyboard reader leaves the panel where they entered it.
 *
 * Its **tooltip is suppressed** while the panel is open. Otherwise the bubble opens directly
 * over the surface the press just revealed, which looks like a rendering fault.
 */
export const PanelControl = ({
  label,
  tooltipTitle,
  tooltipDescription,
  glyph,
  kind,
  open,
  onToggle,
  disabled = false,
  className,
  ref,
  style,
  children,
}: PanelControlProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const panelId = useId();
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const shown = open && !isEmptySlot(children);

  const closeOnEscape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") {
      return;
    }

    event.stopPropagation();
    onToggle(false);
    toggleRef.current?.focus();
  };

  return (
    <ElementTokenScope>
      <div
        className={cx("mtya-panel-anchor", className)}
        data-mtya-panel={kind}
        ref={ref}
        style={rootStyle}
      >
        <ControlTooltip description={tooltipDescription} disabled={open} title={tooltipTitle}>
          <ControlButton
            controls={shown ? panelId : undefined}
            disabled={disabled}
            expanded={open}
            glyph={glyph}
            kind={kind}
            label={label}
            onClick={() => onToggle(!open)}
            ref={toggleRef}
          />
        </ControlTooltip>
        {shown ? (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset groups the controls of a form, and a panel's rows are no form: a labelled group is what a disclosure names.
          <div
            aria-label={label}
            className="mtya-panel-floating"
            id={panelId}
            onKeyDown={closeOnEscape}
            role="group"
          >
            {children}
          </div>
        ) : null}
      </div>
    </ElementTokenScope>
  );
};
