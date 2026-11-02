import { type RefObject, useEffect, useId, useRef } from "react";

import { LayerRank, type MountayaMap } from "@mountaya/elements";

import { elementsTokens } from "../../theme/rules/tokens.js";
import {
  corridorBandColor,
  corridorBandLayer,
  type StreetViewBounds,
  sameCorridor,
} from "../rules/streetViewCorridor.js";

/** The prefix a band's layer id is built from, one id per band mounted. */
const CORRIDOR_LAYER_PREFIX = "mtya-streetview-corridor";

/** The custom property the band takes its colour from. */
const ACCENT_PROPERTY = "--mtya-accent";

/** What shows and hides the corridor band over the map a drag is aimed at. */
interface CorridorBand {
  /** Shows the band, adding it where none drawing these bounds in this colour is mounted. */
  readonly show: () => void;
  /** Hides the band, which stays mounted for the next drag over the same corridor. */
  readonly hide: () => void;
}

/**
 * accentAt reads the accent in effect at `element`, as the browser computes it.
 *
 * The custom property is read first, which is where the provider's tokens, the element's own
 * `style` and the host's stylesheet all land. A value MapLibre cannot parse (a keyword, a
 * colour function of a later CSS level) is resolved once more through the `color` of a probe
 * inside the element, which a browser writes as `rgb()`. A property no rule declares is read as
 * no accent: `color` would answer the inherited text colour.
 */
const accentAt = (element: HTMLElement | null): string => {
  if (element === null) {
    return "";
  }

  const declared = getComputedStyle(element).getPropertyValue(ACCENT_PROPERTY).trim();
  const fallback = elementsTokens[ACCENT_PROPERTY];
  if (declared === "" || corridorBandColor(declared, fallback) === declared) {
    return declared;
  }

  const probe = element.ownerDocument.createElement("span");
  probe.style.color = `var(${ACCENT_PROPERTY})`;
  probe.hidden = true;
  element.append(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();

  return resolved;
};

/**
 * useCorridorBand mounts the band that draws where a drop is accepted, for the length of a drag.
 *
 * The band is drawn in the `--mtya-accent` in effect at the control's root as the drag begins,
 * from the provider's tokens, the control's `style` or the host's stylesheet. MapLibre paints
 * inside its own renderer and reads no custom property, so the value is handed over resolved, and
 * an accent MapLibre cannot parse draws the band in the default accent. A band drawing the same
 * corridor in the same colour is shown again rather than mounted again, since MapLibre keeps the
 * source a layer embedded when the layer goes. Each control numbers its bands under an id of its
 * own, so two controls over one map draw two bands. The band goes with the map it was drawn on,
 * and with the control.
 *
 * @param map The map the band is drawn on, or null where there is none.
 * @param bounds The corridor, or `undefined` for a control with no gate.
 * @param rootRef The control's root, where the accent is read.
 */
export const useCorridorBand = (
  map: MountayaMap | null,
  bounds: StreetViewBounds | undefined,
  rootRef: RefObject<HTMLElement | null>,
): CorridorBand => {
  const controlId = useId();
  // The band mounted now, with what it was built from.
  const bandRef = useRef<{ bounds: StreetViewBounds; color: string; id: string } | null>(null);
  const bandSeqRef = useRef(0);

  // The band is the control's, so it goes when the control or its map does: a corridor drawn for
  // an itinerary the reader has navigated away from would stay with nothing to remove it.
  useEffect(
    () => () => {
      if (bandRef.current !== null) {
        map?.removeLayer(bandRef.current.id);
        bandRef.current = null;
      }
    },
    [map],
  );

  const show = () => {
    if (map === null || bounds === undefined || bounds.lines.length === 0) {
      return;
    }

    const color = corridorBandColor(accentAt(rootRef.current), elementsTokens[ACCENT_PROPERTY]);
    const current = bandRef.current;
    if (current !== null && current.color === color && sameCorridor(current.bounds, bounds)) {
      map.setLayerVisibility(current.id, true);

      return;
    }

    if (current !== null) {
      map.removeLayer(current.id);
    }

    bandSeqRef.current += 1;
    const id = `${CORRIDOR_LAYER_PREFIX}-${controlId}-${bandSeqRef.current}`;
    bandRef.current = { bounds, color, id };
    map.addLayer(corridorBandLayer(bounds, id, color), LayerRank.STREETVIEW_CORRIDOR);
  };

  const hide = () => {
    if (map !== null && bandRef.current !== null) {
      map.setLayerVisibility(bandRef.current.id, false);
    }
  };

  return { hide, show };
};
