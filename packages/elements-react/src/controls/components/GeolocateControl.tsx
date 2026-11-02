import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";

import type { GeolocationPermission, GeolocationSeam } from "@mountaya/elements";
import { errorFrom } from "@mountaya/elements/errors";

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

/**
 * standingPermission reads what asking for the location would do, without asking.
 *
 * A seam is the host's to write, and only its `locate` promises never to reject. A read that
 * throws or rejects says nothing about the permission, so it answers `"unknown"`, as a browser
 * with no way to say does.
 */
const standingPermission = async (seam: GeolocationSeam): Promise<GeolocationPermission> => {
  try {
    return await seam.permission();
  } catch {
    return "unknown";
  }
};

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
 * The button stays live after a refusal rather than disabling itself: a disabled button
 * offers no way back, whereas a live one can carry the tooltip that says where the setting
 * is, and an application can hand `onLocate` a dialog of its own.
 *
 * That tooltip sentence follows the permission and nothing else. It is shown while the map's
 * geolocation seam answers that location stands refused, read without prompting at the mount and
 * again once each fix has settled. A fix that timed out or found no signal fails with location
 * still allowed, and keeps the ordinary sentence. So does a seam whose permission read throws or
 * rejects: it is read as a seam that cannot say, and the fix settles as it would have. The
 * button is busy until the fix settles and `onError` is told then, whatever the read after
 * it does: a read that never settles leaves the sentence as it stood and holds nothing else.
 * The sentence follows the latest read of the map the control stands over: an answer that
 * arrives after a later read's is dropped, and a fix that lands once the provider's map is
 * another one reads nothing through the map it was asked of. A control whose map is taken away
 * goes back to the ordinary sentence.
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
  const [ownLocating, setOwnLocating] = useState(false);
  const [denied, setDenied] = useState(false);
  const report = useLatestRef(onError);
  // Whether the control is still on the page when a fix settles: a host that unmounted it is
  // told of nothing afterwards.
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  // The application's flag when it owns the request, this control's own otherwise. Read
  // once here so the paint and the busy state can never disagree about which is live.
  const inFlight = locating ?? ownLocating;

  // Through the map's own seam rather than `navigator.permissions` directly. The seam exists so
  // a native shell can answer for a capability the browser does not own here, and
  // `GeolocationSeam.permission()` is the member for exactly this question: one that costs
  // nothing to ask, where `locate()` prompts. A read that went round it would be a consumer's
  // override quietly not applying to the one thing it is for.
  //
  // With no map in context there is nothing to ask, and "not denied" is the right default: the
  // tooltip copy is all that rides on this, and promising "blocked" wrongly is worse than not
  // promising it.
  const geolocation = map?.geolocation;
  // The seam the provider's map answers through at the latest render, for a fix that lands
  // after the map it was asked of has been replaced.
  const standingSeam = useLatestRef(geolocation);
  // The number of the latest permission read. A read writes its answer only while it is still
  // the latest, so one that answers after a later read, or after its map has gone, is dropped.
  const latestRead = useRef(0);

  const readPermission = useCallback((seam: GeolocationSeam) => {
    latestRead.current += 1;
    const read = latestRead.current;

    void standingPermission(seam).then((permission) => {
      if (mounted.current && latestRead.current === read) {
        setDenied(permission === "denied");
      }
    });
  }, []);

  useEffect(() => {
    if (geolocation === undefined) {
      // With no map there is no seam behind the sentence, so it promises nothing.
      setDenied(false);
    } else {
      readPermission(geolocation);
    }

    return () => {
      // The seam is about to be another one, or none: what the reads still out answer is about
      // a map the control has left.
      latestRead.current += 1;
    };
  }, [geolocation, readPermission]);

  const locate = () => {
    if (onLocate !== undefined) {
      onLocate();

      return;
    }

    if (map === null) {
      return;
    }

    setOwnLocating(true);
    void map
      .locate()
      .then(
        () => undefined,
        (cause: unknown) => errorFrom(cause, LOCATE_FAILURE),
      )
      .then((failure) => {
        if (!mounted.current) {
          return;
        }

        // The fix has settled, which is all the busy state and the report wait on. The seam
        // is the host's to write, so its read below may never settle and holds neither.
        setOwnLocating(false);

        // A fix that settled may have changed the standing answer: a prompt the reader refused
        // now stands refused, and a setting they changed back stands allowed. Read again either
        // way, so only a refusal raises the blocked sentence and a fix that succeeds lowers it.
        // A map replaced while the fix was out is read by no one here: the sentence is about
        // the map the control stands over, which was read when it arrived.
        if (map.geolocation === standingSeam.current) {
          readPermission(map.geolocation);
        }

        if (failure !== undefined) {
          report.current?.(failure);
        }
      });
  };

  return (
    <ControlTooltip
      className={className}
      description={denied ? tooltips.geolocate.deniedDescription : tooltips.geolocate.description}
      disabled={tooltipDisabled}
      style={style}
      title={tooltips.geolocate.title}
    >
      <ControlButton
        busy={inFlight}
        disabled={disabled || (map === null && onLocate === undefined)}
        glyph="geolocate"
        kind="geolocate"
        label={controls.geolocate}
        onClick={locate}
        style={inFlight ? locatingStyle : undefined}
      />
    </ControlTooltip>
  );
};
