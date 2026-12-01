import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { panelLayout } from "@mountaya/elements/style";

import { useMountayaMap } from "../../headless/providers/MountayaElementsProvider.js";
import { PanelTitleScope } from "../../panels/providers/panelTitle.js";
import { ControlButton } from "../../primitives/components/ControlButton.js";
import { ControlTooltip } from "../../primitives/components/ControlTooltip.js";
import { cx } from "../../primitives/rules/cx.js";
import { isEmptySlot } from "../../primitives/rules/emptySlot.js";
import { type ElementStyle, elementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/** The gap a stack keeps from the map's edges where its tokens state none, in pixels. */
const DEFAULT_EDGE_INSET = 16;

/** The gap between a control and the panel it opens beside it, in pixels. */
const PANEL_GAP = 8;

/** How a panel its control opens is laid out over the map, in pixels. */
interface PanelRoom {
  /** The greatest height the panel grows to before its rows scroll. */
  readonly maxHeight: number;
  /** A layer card's picture height. */
  readonly pictureHeight: number;
  /** The width the panel fills on a narrow map, or `null` where it rests at its own. */
  readonly fill: number | null;
}

/**
 * The room the map leaves a panel its control opens, as the embed lays out its own
 * (`geo.panels.layout`): its height capped at the map's less the panel's top inset, and on a
 * narrow map the width its corner leaves. A panel opening upward, from a stack in a bottom corner,
 * grows to the map's top edge instead, less the inset the stack keeps from it.
 */
const roomBeside = (anchor: HTMLElement, frame: HTMLElement): PanelRoom => {
  const inset = Number.parseFloat(getComputedStyle(anchor).getPropertyValue("--mtya-edge-inset"));
  const edge = Number.isFinite(inset) ? inset : DEFAULT_EDGE_INSET;
  const corner = anchor.closest(".mtya-controls")?.getAttribute("data-position") ?? "top-right";
  const control = anchor.getBoundingClientRect();
  const map = frame.getBoundingClientRect();
  const layout = panelLayout({
    mapHeight: map.bottom - map.top,
    mapWidth: map.right - map.left,
    topInset: control.top - map.top,
  });
  const maxHeight = corner.startsWith("bottom")
    ? Math.max(0, Math.floor(control.bottom - map.top - edge))
    : Math.floor(layout.maxHeight);
  // The width beside the control, on the side the panel opens toward, less the gap and the inset.
  const beside = corner.endsWith("left")
    ? map.right - control.right - PANEL_GAP - edge
    : control.left - map.left - PANEL_GAP - edge;

  return {
    fill: layout.fill ? Math.max(0, Math.floor(beside)) : null,
    maxHeight,
    pictureHeight: layout.pictureHeight,
  };
};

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
 *
 * The panel is **bounded by the map**, as the map studio's are: it grows to the map's far edge,
 * less the inset the stack keeps from every edge, and its rows scroll past that, so a panel
 * never runs off a short map. Under no map it is bounded by the window instead. And it is
 * **titled with `label`**: a panel the package ships shows the control's label above its rows.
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
  const map = useMountayaMap();
  // The room the map leaves the open panel, in pixels, and null under no map. Measured, because
  // where the control stands in its stack and how tall the map is are the layout's to answer.
  const [room, setRoom] = useState<PanelRoom | null>(null);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  // The control's own element is the caller's to point at as well as this one's to measure.
  const attachAnchor = useCallback(
    (element: HTMLDivElement | null) => {
      anchorRef.current = element;
      if (typeof ref === "function") {
        ref(element);
      } else if (ref != null) {
        ref.current = element;
      }
    },
    [ref],
  );

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const frame = shown ? map?.raw.getContainer() : undefined;
    if (anchor === null || frame === undefined) {
      setRoom(null);

      return;
    }

    const measure = () => setRoom(roomBeside(anchor, frame));

    measure();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(measure);
    observer.observe(frame);

    return () => {
      observer.disconnect();
    };
  }, [map, shown]);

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
        ref={attachAnchor}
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
          // oxlint-disable-next-line mountaya/use-semantic-elements -- a fieldset groups the controls of a form, and a panel's rows are no form: a labelled group is what a disclosure names.
          <div
            aria-label={label}
            className="mtya-panel-floating"
            id={panelId}
            onKeyDown={closeOnEscape}
            role="group"
            style={
              room === null
                ? undefined
                : elementStyle({
                    "--mtya-panel-picture-height": `${room.pictureHeight}px`,
                    "--mtya-panel-room": `${room.maxHeight}px`,
                    ...(room.fill === null ? {} : { "--mtya-panel-fill": `${room.fill}px` }),
                  })
            }
          >
            <PanelTitleScope title={label}>{children}</PanelTitleScope>
          </div>
        ) : null}
      </div>
    </ElementTokenScope>
  );
};
