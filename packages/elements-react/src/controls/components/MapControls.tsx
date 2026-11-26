import { type PointerEvent, type ReactNode, useState } from "react";

import { defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";

import {
  useMountayaLanguage,
  useMountayaTokens,
} from "../../headless/providers/MountayaElementsProvider.js";
import {
  ElementStringsScope,
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { LayersPanel, type LayersPanelProps } from "../../panels/components/LayersPanel.js";
import { PoiPanel, type PoiPanelProps } from "../../panels/components/PoiPanel.js";
import {
  PreferencesPanel,
  type PreferencesPanelProps,
} from "../../panels/components/PreferencesPanel.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { SearchControl } from "../../search/components/SearchControl.js";
import { ElementTokenScope } from "../../theme/providers/tokenScope.js";
import { DirectionsControl, DownloadControl } from "./ActionControls.js";
import { CompassControl } from "./CompassControl.js";
import { GeolocateControl } from "./GeolocateControl.js";
import { PanelControl } from "./PanelControl.js";
import { StreetViewControl } from "./StreetViewControl.js";
import { ZoomControl } from "./ZoomControl.js";

/**
 * Matches the element a `PanelControl` wraps its toggle and its floating panel in, and reads the
 * `kind` it was given off the attribute.
 */
const PANEL_ANCHOR = "[data-mtya-panel]";

/** The panels the stack ships, in the order it draws their toggles. */
const BUILT_IN_PANELS = ["layers", "pois", "preferences"] as const;

/** The panels the stack ships and can hold open by itself. */
export type PanelName = (typeof BUILT_IN_PANELS)[number];

/** Whether a kind read off the DOM is one of the panels the stack ships. */
const isBuiltInPanel = (kind: string): kind is PanelName =>
  BUILT_IN_PANELS.some((panel) => panel === kind);

/**
 * Whether a press inside the stack dismisses the panel that is open.
 *
 * `open` is the open panel's kind and `controlled` whether the application owns that state.
 */
const pressDismisses = (target: EventTarget, open: string, controlled: boolean): boolean => {
  // Match against Element, not HTMLElement. The panel buttons render an inline SVG glyph,
  // so a press on the icon targets an SVGElement, which IS an Element and carries
  // closest(), but is NOT an HTMLElement. Narrowing to HTMLElement skips the exemption for
  // those presses, closing the panel a beat before the button's own toggle reopens it. The
  // panel appears stuck open, and only when clicking the icon rather than its margin.
  const pressed =
    target instanceof Element
      ? (target.closest(PANEL_ANCHOR)?.getAttribute("data-mtya-panel") ?? null)
      : null;

  // The open panel's own anchor holds its toggle and its floating surface. A press on the
  // toggle is the toggle's to answer, and a press on a row inside the panel is the reader
  // using it: a panel that left on the press would be gone before the click that picks.
  if (pressed === open) {
    return false;
  }

  // Another panel's toggle swaps the panel itself when it writes the state this stack reads,
  // which every toggle of a controlled stack does and only the built-in ones do otherwise. A
  // composed toggle in an uncontrolled stack answers to the application alone, so its press is
  // a press elsewhere and the built-in panel leaves.
  return pressed === null || !(controlled || isBuiltInPanel(pressed));
};

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls", "layers", "pois", "preferences", "tooltips"] as const;

/** An override of the words {@link MapControls} renders. */
export type MapControlsStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/** The props of {@link MapControls}. */
export interface MapControlsProps {
  /**
   * Whether the zoom pair shows.
   *
   * @default true
   */
  readonly zoom?: boolean | undefined;
  /**
   * Whether the compass shows.
   *
   * @default true
   */
  readonly compass?: boolean | undefined;
  /**
   * Whether the locate control shows.
   *
   * @default false
   */
  readonly geolocate?: boolean | undefined;
  /**
   * Whether the layers control shows.
   *
   * @default true
   */
  readonly layers?: boolean | undefined;
  /**
   * Whether the preferences control shows.
   *
   * @default true
   */
  readonly preferences?: boolean | undefined;
  /**
   * Whether the points-of-interest control shows.
   *
   * @default false
   */
  readonly pois?: boolean | undefined;
  readonly position?: "top-right" | "top-left" | "bottom-left" | "bottom-right" | undefined;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: MapControlsStrings | undefined;
  readonly style?: ElementStyle | undefined;
  /**
   * Renders the whole stack inert.
   *
   * Read once here and threaded to every control, which is what keeps a control added to
   * this stack from shipping live: it takes the same flag its siblings do. Mountaya's own
   * studio passes its agent-run lock through this, so the entire chrome goes inert together
   * while an agent drives.
   *
   * @default false
   */
  readonly disabled?: boolean | undefined;
  /**
   * The props of the layers panel the stack opens, handed to it as they stand: its cards'
   * pictures (`thumbnail`), whether it offers the time (`offersTime`), its words and its locks.
   */
  readonly layersPanel?: LayersPanelProps | undefined;
  readonly poiPanel?: PoiPanelProps | undefined;
  /**
   * The preferences panel's own props, on the same terms its two siblings take theirs.
   *
   * Hoisting them here as a `preferencesValue` and an `onPreferencesChange` is what would put a
   * `UnitFormatOptions` under the same word as the `preferences` BOOLEAN above, the flag
   * deciding whether the control renders at all. Two different things wearing one name, which
   * no amount of documentation fixes. One panel, one prop, and the controlled pair
   * stays inside the type that owns it.
   *
   * Omitted, the stack holds the preference set itself, so every row of the panel responds to
   * its press: it starts from `defaultUnits` in the language the provider selected, and a
   * language row still drives the map. The set reaches nothing outside the panel, so an
   * application whose profile, table or own surfaces read units passes the pair and holds the
   * value.
   */
  readonly preferencesPanel?: PreferencesPanelProps | undefined;
  /**
   * The open panel, when the application owns that state: one of the built-in panels, the
   * `kind` of a `PanelControl` composed in `children`, or `null` for none.
   *
   * Unset, the stack owns it, which is what a consumer rendering the built-in panels
   * wants. Set, the stack only reads it: `onTogglePanel` is how the built-in toggles ask
   * for a change, and `onClosePanel` is how a press elsewhere in the stack does. An
   * application composing its own `PanelControl`s in `children` supplies this alone, so the
   * stack still knows a panel is open and can dismiss it.
   *
   * A press inside the open panel, or on its toggle, is never a dismissal. Neither is a press on
   * another panel's toggle when that toggle writes this state: every toggle of a controlled
   * stack, and the built-in ones otherwise.
   */
  readonly openPanel?: PanelName | (string & {}) | null | undefined;
  /**
   * Called with the built-in panel whose toggle was pressed, in a controlled stack. A composed
   * `PanelControl` reports through its own `onToggle`.
   */
  readonly onTogglePanel?: ((panel: PanelName) => void) | undefined;
  /** Called when a press elsewhere in a controlled stack asks for the open panel to close. */
  readonly onClosePanel?: (() => void) | undefined;
  /**
   * Controls of the application's own, rendered between the panel cluster and the
   * geolocate/compass pair.
   *
   * Composition is the full-strength path, not a bolt-on: an application that needs its own
   * handler per control, its own gating, or panels it positions itself leaves every flag off
   * and builds the stack here out of `ZoomControl`, `CompassControl`, `GeolocateControl` and
   * `PanelControl`. It keeps the positioning, the token block and the dismiss-on-press,
   * which is everything this component is for.
   */
  readonly children?: ReactNode;
}

/** The stack's body, which {@link MapControls} publishes with its controls attached as parts. */
const MapControlsRoot = ({
  zoom = true,
  compass = true,
  geolocate = false,
  layers = true,
  preferences = true,
  pois = false,
  position = "top-right",
  className,
  strings,
  style,
  disabled = false,
  layersPanel,
  poiPanel,
  preferencesPanel,
  openPanel,
  onTogglePanel,
  onClosePanel,
  children,
}: MapControlsProps) => {
  const { controls, tooltips } = useMountayaScopedStrings(SECTIONS, strings);
  const tokens = useMountayaTokens();
  const language = useMountayaLanguage();
  const [ownPanel, setOwnPanel] = useState<PanelName | null>(null);
  // Held only while `preferencesPanel` is absent. Seeded with the provider's language so the
  // language row starts on the words the reader is already reading.
  const [ownPreferences, setOwnPreferences] = useState<UnitFormatOptions>(() => ({
    ...defaultUnits,
    language,
  }));

  // Controlled on the PROP being supplied, not on its value: a controlled stack with
  // nothing open passes null, and reading that as "uncontrolled" would let the stack start
  // writing state the application believes it owns.
  const controlled = openPanel !== undefined;
  const activePanel = controlled ? openPanel : ownPanel;

  const toggle = (panel: PanelName) => () => {
    if (controlled) {
      onTogglePanel?.(panel);

      return;
    }

    setOwnPanel((current) => (current === panel ? null : panel));
  };

  /**
   * Reaching for a control outside the open panel means the panel is done with.
   *
   * It fires on press, ahead of the control's own click, so a panel never lingers behind
   * the dialog the next press opens.
   */
  const dismissOpenPanel = (event: PointerEvent<HTMLDivElement>) => {
    if (activePanel === null || !pressDismisses(event.target, activePanel, controlled)) {
      return;
    }

    if (controlled) {
      onClosePanel?.();

      return;
    }

    setOwnPanel(null);
  };

  const showPanelCluster = layers || preferences || pois;

  // The panels this stack MOUNTS read their own words, and know nothing about the prop written
  // here. The scope is how the override reaches them: passing it down would not type-check,
  // because this stack's scope is the union of theirs, and a union is not assignable to any one
  // member.
  return (
    <ElementStringsScope sections={SECTIONS} strings={strings}>
      <ElementTokenScope>
        <div
          className={cx("mtya-controls", className)}
          data-position={position}
          style={{ ...tokens, ...style }}
        >
          <div className="mtya-control-stack" onPointerDownCapture={dismissOpenPanel}>
            {zoom ? <ZoomControl disabled={disabled} /> : null}

            {showPanelCluster ? (
              <div className="mtya-control-group" data-orientation="vertical">
                {layers ? (
                  <PanelControl
                    disabled={disabled}
                    glyph="layers"
                    kind="layers"
                    label={controls.layers}
                    onToggle={toggle("layers")}
                    open={activePanel === "layers"}
                    tooltipDescription={tooltips.layers.description}
                    tooltipTitle={tooltips.layers.title}
                  >
                    <LayersPanel {...layersPanel} />
                  </PanelControl>
                ) : null}
                {pois ? (
                  <PanelControl
                    disabled={disabled}
                    glyph="pin"
                    kind="pois"
                    label={controls.pois}
                    onToggle={toggle("pois")}
                    open={activePanel === "pois"}
                    tooltipDescription={tooltips.pois.description}
                    tooltipTitle={tooltips.pois.title}
                  >
                    <PoiPanel {...poiPanel} />
                  </PanelControl>
                ) : null}
                {preferences ? (
                  <PanelControl
                    disabled={disabled}
                    glyph="preferences"
                    kind="preferences"
                    label={controls.preferences}
                    onToggle={toggle("preferences")}
                    open={activePanel === "preferences"}
                    tooltipDescription={tooltips.preferences.description}
                    tooltipTitle={tooltips.preferences.title}
                  >
                    {preferencesPanel === undefined ? (
                      <PreferencesPanel
                        onPreferencesChange={setOwnPreferences}
                        preferences={ownPreferences}
                      />
                    ) : (
                      <PreferencesPanel {...preferencesPanel} />
                    )}
                  </PanelControl>
                ) : null}
              </div>
            ) : null}

            {children}

            {geolocate ? <GeolocateControl disabled={disabled} /> : null}
            {compass ? <CompassControl disabled={disabled} /> : null}
          </div>
        </div>
      </ElementTokenScope>
    </ElementStringsScope>
  );
};

/**
 * MapControls is the floating control stack, with its controls reachable through it as parts.
 *
 * Absolutely-positioned React siblings over the canvas, **not** MapLibre `IControl`
 * implementations. That is what lets them be composed, themed and driven like any other
 * React tree rather than through MapLibre's imperative add/remove. No MapLibre control widget
 * is mounted anywhere in this package. Native map gestures stay on the canvas underneath;
 * only the buttons are ours.
 *
 * **The parts are aliases, not a second surface.** Every one of them is the same component
 * object the flat export names, so `MapControls.Zoom === ZoomControl` and neither spelling is
 * the "real" one. The flat names are independently useful (a control composed into a caller's
 * own chrome never touches `MapControls`), and the dotted names are for the case this
 * component exists to serve: composing INTO the stack through `children`, where reading
 * `<MapControls.StreetView />` beside `<MapControls>` says which stack it belongs to.
 *
 * `compound.test.tsx` allowlists this element for exactly that reason, and it is the one
 * allowance in the convention: a NEW part arriving under two names would make a reader work out
 * whether they are the same thing.
 *
 * The parts that are not flags on the stack (search, Street View, directions, download) are
 * attached for the same reason they are not flags: each needs a handler or a data source only
 * the application holds, so it is composed rather than switched on. Attaching them costs the
 * bundle nothing a consumer was not already paying: this entry ships the map renderer, beside
 * which a few control modules do not register.
 *
 * @example
 * ```tsx
 * declare const openPanorama: (lngLat: [number, number]) => void;
 *
 * <MapControls zoom compass geolocate>
 *   <MapControls.StreetView googleMapsApiKey="YOUR_MAPS_KEY" onOpen={openPanorama} />
 * </MapControls>;
 * ```
 */
export const MapControls = Object.assign(MapControlsRoot, {
  Compass: CompassControl,
  Directions: DirectionsControl,
  Download: DownloadControl,
  Geolocate: GeolocateControl,
  Panel: PanelControl,
  Search: SearchControl,
  StreetView: StreetViewControl,
  Zoom: ZoomControl,
});
