import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { ControlButton } from "../../primitives/components/ControlButton.js";
import { ControlTooltip } from "../../primitives/components/ControlTooltip.js";
import type { ElementStyle } from "../../rules/elementStyle.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls", "tooltips"] as const;

/** An override of the words {@link DownloadControl} and {@link DirectionsControl} render. */
export type ActionControlStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/** The props of {@link DownloadControl} and {@link DirectionsControl}. */
export interface ActionControlProps {
  readonly className?: string | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * What a press does. **Required**, unlike the `on*` on every other control here.
   *
   * The rest of this package's controls default to driving the map, and their handler is an
   * override. These two have nothing to drive: exporting a route and routing between points
   * both end in a surface (a dialog, a panel, a download) that belongs to the application
   * and cannot be guessed. A control that rendered without one would be a button that looks
   * live and does nothing, which is worse than not offering it.
   */
  readonly onClick: () => void;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ActionControlStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

interface ActionControlInternalProps extends ActionControlProps {
  readonly description: string;
  readonly glyph: string;
  readonly kind: string;
  readonly label: string;
  readonly title: string;
}

/**
 * The body both action controls share.
 *
 * They differ only in vocabulary (one glyph, one label, one tooltip pair), so they are one
 * component with two names rather than two files that must be kept in step. Two exports
 * because a consumer reaches for `<DownloadControl>`, not for a `kind` prop they have to
 * look up.
 */
const ActionControl = ({
  className,
  description,
  disabled = false,
  glyph,
  kind,
  label,
  onClick,
  style,
  title,
}: ActionControlInternalProps) => (
  <ControlTooltip className={className} description={description} style={style} title={title}>
    <ControlButton disabled={disabled} glyph={glyph} kind={kind} label={label} onClick={onClick} />
  </ControlTooltip>
);

/**
 * DownloadControl asks the application to export what the map is showing.
 *
 * Deliberately map-independent: it stays live when the map has not finished loading, because
 * what it exports is an itinerary the application already holds, not something read off the
 * canvas. Compose it through `<MapControls>`'s `children` so it joins the same stack, spacing
 * and focus order as the rest.
 *
 * @example
 * ```tsx
 * declare const openExportDialog: () => void;
 *
 * <MapControls>
 *   <DownloadControl onClick={openExportDialog} />
 * </MapControls>;
 * ```
 */
export const DownloadControl = ({
  className,
  disabled,
  onClick,
  strings,
  style,
}: ActionControlProps) => {
  const { controls, tooltips } = useMountayaScopedStrings(SECTIONS, strings);

  return (
    <ActionControl
      className={className}
      description={tooltips.download.description}
      disabled={disabled}
      glyph="download"
      kind="download"
      label={controls.download}
      onClick={onClick}
      style={style}
      title={tooltips.download.title}
    />
  );
};

/** DirectionsControl asks the application to open directions for what the map is showing. */
export const DirectionsControl = ({
  className,
  disabled,
  onClick,
  strings,
  style,
}: ActionControlProps) => {
  const { controls, tooltips } = useMountayaScopedStrings(SECTIONS, strings);

  return (
    <ActionControl
      className={className}
      description={tooltips.directions.description}
      disabled={disabled}
      glyph="directions"
      kind="directions"
      label={controls.directions}
      onClick={onClick}
      style={style}
      title={tooltips.directions.title}
    />
  );
};
