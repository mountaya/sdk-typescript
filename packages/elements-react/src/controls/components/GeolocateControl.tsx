import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { errorFrom } from "@mountaya/elements/errors";
import { GeolocateControlEngine } from "@mountaya/elements/seams";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";
import { useMountayaMap } from "../../headless/providers/MountayaElementsProvider.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { ControlButton } from "../../primitives/components/ControlButton.js";
import { ControlTooltip } from "../../primitives/components/ControlTooltip.js";
import type { ElementStyle } from "../../rules/elementStyle.js";

/** Paints the pointer with the accent while a fix is in flight. */
const locatingStyle: CSSProperties = { color: "var(--mtya-accent)" };

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls", "tooltips"] as const;

/**
 * What a fix that failed reports where the map rejected with a value that is no `Error`: the
 * sentence `errorFrom` opens its wrap with. A seam of the host's own is the one way that happens.
 */
const LOCATE_FAILURE =
  "The device location request failed. Check what the map's geolocation seam rejects with: a " +
  "seam answers a refusal and never rejects.";

/** An override of the words GeolocateControl renders. */
export type GeolocateControlStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/** The props of {@link GeolocateControl}. */
export interface GeolocateControlProps {
  readonly className?: string | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * Overrides the request. Unset, the control asks the browser and eases the map itself.
   *
   * Supplying one also makes the control live with no map in context: what needed a map was
   * the easing, and an application that owns the request owns where the fix lands.
   */
  readonly onLocate?: (() => void) | undefined;
  /**
   * Called when the browser refuses or the fix fails, for an application's own recovery UI.
   *
   * Always an `Error`, as every element's `onError` is: the `MountayaElementsError` the map
   * rejects with, whose message states the reason. A geolocation seam of the host's own that
   * rejects with a value that is no `Error` is reported as a `MountayaElementsRejectionError`
   * holding that value as its `cause`. Never called for a fix the application makes itself
   * through `onLocate`, nor after the control has unmounted.
   */
  readonly onError?: ((error: Error) => void) | undefined;
  /**
   * Reports a fix as in flight, for an application that owns the request through `onLocate`.
   *
   * Unset, the control tracks its own request. The pair matters: an `onLocate` that
   * suppresses the default also suppresses the state the default sets, so without this the
   * button would sit idle and unpainted through every fix the application makes.
   */
  readonly locating?: boolean | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: GeolocateControlStrings | undefined;
  readonly style?: ElementStyle | undefined;
  /**
   * Suppresses the tooltip.
   *
   * For an application whose `onLocate` opens a surface of its own (a permission
   * pre-prompt, say), and for the same reason `PanelControl` suppresses its own: a bubble
   * over the surface a press just revealed reads as a rendering fault.
   *
   * @default false
   */
  readonly tooltipDisabled?: boolean | undefined;
}

/**
 * GeolocateControl centres the map on the device location.
 *
 * MapLibre's own GeolocateControl is not used, here or anywhere in this package. Beyond the
 * visual mismatch, its behaviour is opinionated in ways a host application often needs to
 * override (it mounts a marker, it can enter a watch mode, and its error handling is
 * silent), and none of that is reachable from outside it.
 *
 * What the control shows is `GeolocateControlEngine`'s, from `@mountaya/elements/seams`: busy from
 * a press until its fix settles, live after a refusal, and blocked only on the permission's word.
 * The button stays live after a refusal rather than disabling itself: a disabled button offers no
 * way back, whereas a live one can carry the tooltip that says where the setting is, and an
 * application can hand `onLocate` a dialog of its own.
 *
 * That tooltip sentence follows the permission and nothing else. It is shown while the map's
 * geolocation seam answers that location stands refused, read without prompting when the control
 * comes to stand over the map and again once each fix has settled. A fix that timed out or found
 * no signal fails with location still allowed, and keeps the ordinary sentence. So does a seam
 * whose permission read throws or rejects: it is read as a seam that cannot say, and the fix
 * settles as it would have. The button is busy until every fix it asked for settles and `onError`
 * is told as each one fails, whatever the read after it does: a read that never settles leaves
 * the sentence as it stood and holds nothing else. The sentence follows the latest read of the map
 * the control stands over: an answer that arrives after a later read's is dropped, a fix that
 * lands once the provider's map is another one reads nothing through the map it was asked of,
 * and a control whose map is replaced or taken away goes back to the ordinary sentence until the
 * map that stands is read.
 */
export const GeolocateControl = ({
  className,
  disabled = false,
  onLocate,
  onError,
  locating,
  strings,
  style,
  tooltipDisabled = false,
}: GeolocateControlProps) => {
  const map = useMountayaMap();
  const { controls, tooltips } = useMountayaScopedStrings(SECTIONS, strings);
  const report = useLatestRef(onError);

  // One engine for the control's life. Constructing one holds the map and reads nothing, so one
  // built in a render React throws away costs nothing.
  const [engine] = useState(() => new GeolocateControlEngine({ map }));
  // The map the engine was last handed, written by the effect that hands it over.
  const configured = useRef(map);

  // Both arguments are stable for the engine's life. `useSyncExternalStore` subscribes to the
  // function it is handed, so a fresh closure per render would park and resume on every one, and
  // the subscription is the engine's lifecycle: unmounting parks it, and a fix that settles then
  // reports nothing.
  const getSnapshot = useCallback(() => engine.getSnapshot(), [engine]);
  const snapshot = useSyncExternalStore(
    useCallback((listener: () => void) => engine.subscribe(listener), [engine]),
    getSnapshot,
    getSnapshot,
  );

  // Through the map's own seam rather than `navigator.permissions` directly, which the engine
  // reads: the seam exists so a native shell can answer for a capability the browser does not own
  // here, and a read that went round it would be a consumer's override quietly not applying.
  useEffect(() => {
    engine.configure({ map });
    configured.current = map;
  }, [engine, map]);

  // A map the engine has not been handed yet, until the effect above hands it over, is one whose
  // permission nobody has read: the control is live over it and says nothing is blocked.
  const heard = configured.current === map;
  const blocked = heard && snapshot.blocked;
  const live = heard ? snapshot.live : map !== null;
  // The application's flag when it owns the request, the engine's otherwise. Read once here so
  // the paint and the busy state can never disagree about which is live.
  const inFlight = locating ?? snapshot.busy;

  const locate = () => {
    if (onLocate !== undefined) {
      onLocate();

      return;
    }

    engine.locate((cause) => {
      report.current?.(errorFrom(cause, LOCATE_FAILURE));
    });
  };

  return (
    <ControlTooltip
      className={className}
      description={blocked ? tooltips.geolocate.deniedDescription : tooltips.geolocate.description}
      disabled={tooltipDisabled}
      style={style}
      title={tooltips.geolocate.title}
    >
      <ControlButton
        busy={inFlight}
        disabled={disabled || (!live && onLocate === undefined)}
        glyph="geolocate"
        kind="geolocate"
        label={controls.geolocate}
        onClick={locate}
        style={inFlight ? locatingStyle : undefined}
      />
    </ControlTooltip>
  );
};
