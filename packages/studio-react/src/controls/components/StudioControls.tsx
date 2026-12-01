import type { ReactNode } from "react";

import type { ElementStyle } from "@mountaya/elements-react";
import {
  CompassControl,
  ControlGroup,
  DirectionsControl,
  DownloadControl,
  GeolocateControl,
  MapControls,
  PanelControl,
  StreetViewControl,
  useMountayaScopedStrings,
  ZoomControl,
} from "@mountaya/elements-react";
import { STREETVIEW_MIN_ZOOM } from "@mountaya/elements/layers";
import type { StudioConfig } from "@mountaya/studio";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { usePluginSlot } from "../../headless/hooks/usePluginSlot.js";
import { useStreetViewCorridor } from "../../headless/hooks/useStreetViewCorridor.js";
import { useStudioDispatchUnsafe } from "../../headless/hooks/useStudioDispatchUnsafe.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioControlAnchors, useStudioTokens } from "../../headless/providers/studio.js";
import { PluginControls } from "../../plugins/components/PluginControls.js";

/**
 * The sections of the elements' words this module reads. None holds a formatter, so the read is
 * of the settled bundle and a formatter a host restates at each render renders nothing here.
 */
const ELEMENT_SECTIONS = ["controls", "tooltips"] as const;

/**
 * StudioControlsProps are the control set a surface offers, plus the two things a package
 * cannot answer for.
 *
 * `config` decides which controls exist at all, so an organization's stored defaults and a
 * viewer's agreement reach the stack as one resolved shape rather than as ten booleans.
 *
 * `embedded` governs the surface-specific pair: the download and directions controls appear
 * ONLY there, because an in-app studio offers both from its itinerary menu instead, and the
 * geolocate control is suppressed there, because an embed never asks a visitor for their
 * location.
 *
 * `streetViewHandle` is a SLOT rather than a prop for the reason the waypoint icon disk is
 * one: the pegman is artwork, and artwork is licensed to whoever draws it. The control ships
 * the whole interaction around it (the grab, the coverage raster, the corridor band, the
 * drop gate), and the thing in hand is the host's.
 */
export interface StudioControlsProps {
  readonly className?: string | undefined;
  readonly config: StudioConfig;
  readonly embedded?: boolean | undefined;
  /**
   * The itinerary the download and directions controls act on when none is active.
   *
   * A failed or unresolved detail read would otherwise leave both a dead button while the
   * dialogs behind them can still answer for the configured id.
   */
  readonly fallbackItineraryId?: string | null | undefined;
  /**
   * The Google Maps key the Street View handle bills its coverage check to.
   *
   * Absent, the control renders nothing at all rather than a handle whose every drag ends in
   * silence. That gate is the control's own: this passes the key and lets it decide.
   */
  readonly googleMapsApiKey?: string | undefined;
  readonly streetViewHandle?: ReactNode;
  readonly style?: ElementStyle | undefined;
}

/**
 * StudioControls is Mountaya's map control stack: the buttons that sit over a map and change
 * what it shows, in the order a reader meets them.
 *
 * The stack reads top to bottom as zoom → layers/preferences → download/directions → Street
 * View → geolocate → compass, putting the primary navigation affordance first. Native map
 * gestures stay on the canvas underneath; only the buttons are here, and no MapLibre control
 * widget is mounted.
 *
 * **Every press goes through the bus, never to the map.** Each control takes an `on*` that
 * suppresses its own default entirely, so a click and an agent's tool call animate the camera
 * along one path rather than two that have to be kept agreeing. That is why the whole stack
 * composes as `children` with every built-in flag off: this needs its own handler, its own
 * gating flag and its own panel surfaces per control, and the flags express none of those.
 *
 * The floating panels are positioned by whoever mounts them, so the two panel toggles carry no
 * panel of their own. `MapControls` still reads the open-panel state, because that is what
 * tells it a press elsewhere in the stack has a panel to dismiss; it never writes it, and the
 * dismissal routes through the bus like every other mutation.
 *
 * **The run lock is read once and threaded to every control**, so the whole stack goes inert
 * together while an agent run drives. Reading it in one place is what keeps a control added
 * here from shipping live: it takes the same `disabled` its siblings do.
 */
export const StudioControls = ({
  className,
  config,
  embedded = false,
  fallbackItineraryId = null,
  googleMapsApiKey,
  streetViewHandle,
  style,
}: StudioControlsProps) => {
  const strings = useMountayaScopedStrings(ELEMENT_SECTIONS);
  const { dispatch } = useStudioDispatchUnsafe();
  const streetView = useStreetViewCorridor(embedded);
  const openPanel = useUiStore((state) => state.openPanel);
  const locating = useUiStore((state) => state.locating);
  const geolocatePromptOpen = useUiStore((state) => state.geolocatePromptOpen);
  const activeItineraryId = useUiStore((state) => state.activeItinerary?.id ?? null);
  const agentDriving = useAgentDriving();
  const tokens = useStudioTokens();
  // The two panel toggles publish themselves here, so each floating panel can exempt its own
  // button from its outside-click handler without reading it back out of the document.
  const anchors = useStudioControlAnchors();

  // The export affordances prefer the live store id, so a content switch acts on the itinerary
  // now showing, and fall back to the configured one when the detail read has not resolved or
  // has failed.
  const actionItineraryId = activeItineraryId ?? fallbackItineraryId;

  // A host's own controls, read from the registry rather than taken as a prop. `MapControls`
  // documents `children` as the full-strength path and this stack already uses it for every
  // shipped control, so a plugin's chip composes exactly as they do: no new prop, and nothing
  // for a surface that mounts this stack to thread through.
  const pluginControls = usePluginSlot("map.controls", { itineraryId: actionItineraryId });

  // The layers button has a gate of its own, answered where the configuration is resolved: the
  // picker has an overlay to offer, or the terrain list names the terrains to switch between.
  // The overlay time slider (`withOverlaysControl`) neither raises it nor hides it.
  const showLayers = config.withLayersControl;
  const showPreferences = config.withPreferencesControl;

  return (
    // `disabled` reaches no control here, since every control is composed and takes the lock for
    // itself, and it is passed anyway: it is what a built-in flag turned on would read, and a
    // control that shipped live beside inert siblings is the failure this component's own
    // docblock names.
    <MapControls
      className={className}
      // The studio composes every control it shows as a child below, each dispatching a studio
      // verb, so none of the stack's own controls is drawn, whatever the map's organization sets.
      compass={false}
      disabled={agentDriving}
      geolocate={false}
      layers={false}
      onClosePanel={() => void dispatch("studio.panel.close", {})}
      openPanel={openPanel}
      pois={false}
      position="top-right"
      preferences={false}
      // The host's token overrides, pushed onto the element root. `.mtya-controls` ASSIGNS its
      // own token block rather than inheriting one, so a value declared on the studio root above
      // is shadowed and never reaches a control; an inline declaration outranks the block. The
      // caller's own `style` is spread last, so a surface placing this stack keeps the final say.
      style={{ ...tokens, ...style }}
      zoom={false}
    >
      {config.withNavigationControl ? (
        <ZoomControl
          disabled={agentDriving}
          onZoomIn={() => void dispatch("studio.map.zoomIn", {})}
          onZoomOut={() => void dispatch("studio.map.zoomOut", {})}
        />
      ) : null}
      {showLayers || showPreferences ? (
        // One flush chip for the two panel toggles. `disabled` here describes the SURFACE, not
        // the buttons. Each keeps its own, because the pair is independently gated and a group
        // holding one live control beside a gated one must still look raised. A run driving is
        // the only state that takes both at once, so it is the only thing that flattens the chip.
        <ControlGroup disabled={agentDriving}>
          {showLayers ? (
            <PanelControl
              disabled={agentDriving}
              glyph="layers"
              kind="layers"
              label={strings.controls.layers}
              onToggle={() => void dispatch("studio.panel.toggle", { panel: "layers" })}
              open={openPanel === "layers"}
              ref={(element) => anchors.register("layers", element)}
              tooltipDescription={strings.tooltips.layers.description}
              tooltipTitle={strings.tooltips.layers.title}
            />
          ) : null}
          {showPreferences ? (
            <PanelControl
              disabled={agentDriving}
              glyph="preferences"
              kind="preferences"
              label={strings.controls.preferences}
              onToggle={() => void dispatch("studio.panel.toggle", { panel: "preferences" })}
              open={openPanel === "preferences"}
              ref={(element) => anchors.register("preferences", element)}
              tooltipDescription={strings.tooltips.preferences.description}
              tooltipTitle={strings.tooltips.preferences.title}
            />
          ) : null}
        </ControlGroup>
      ) : null}
      {embedded && (config.withDownloadControl || config.withDirectionsControl) ? (
        // The same flush treatment as the pair above, so two export affordances read as one
        // control rather than two stray buttons.
        <ControlGroup>
          {config.withDownloadControl ? (
            <DownloadControl
              disabled={agentDriving || actionItineraryId === null}
              onClick={() => {
                if (actionItineraryId === null) {
                  return;
                }

                void dispatch("studio.itinerary.export.open", {
                  itineraryId: actionItineraryId,
                  segmentId: null,
                });
              }}
            />
          ) : null}
          {config.withDirectionsControl ? (
            <DirectionsControl
              disabled={agentDriving || actionItineraryId === null}
              onClick={() => {
                if (actionItineraryId === null) {
                  return;
                }

                void dispatch("studio.itinerary.directions.open", {
                  itineraryId: actionItineraryId,
                });
              }}
            />
          ) : null}
        </ControlGroup>
      ) : null}
      {config.withStreetviewControl ? (
        // The control's seams (`onDragStart`, `onDragEnd`, `onOpen`) keep the map off this
        // component: the drag visuals and the open both go through the bus, so a user's drop and an
        // agent's `studio.streetview.open` are one path. What stays the control's is the pipeline
        // between them: the corridor gate, the coverage check, and the refusal notice beside the
        // handle. Taking those back would be reimplementing published behaviour to arrive at the
        // same answer.
        //
        // The zoom it comes alive at is the one the map's right-click names a precise place
        // from: one threshold, so the pegman and the menu's Street View answer at one zoom.
        <StreetViewControl
          bounds={streetView.bounds}
          disabled={agentDriving}
          googleMapsApiKey={googleMapsApiKey}
          minZoom={STREETVIEW_MIN_ZOOM}
          onDragEnd={streetView.onDragEnd}
          onDragStart={streetView.onDragStart}
          onOpen={streetView.onOpen}
        >
          {streetViewHandle}
        </StreetViewControl>
      ) : null}
      {/* Between Street View and geolocate, which is where `MapControls` documents its own
          children slot: after the affordances that change what the map SHOWS and before the two
          that move the camera, so a plugin's control does not split the navigation pair. */}
      <PluginControls items={pluginControls} />
      {embedded ? null : (
        <GeolocateControl
          disabled={agentDriving}
          locating={locating}
          onLocate={() => void dispatch("studio.map.locate", {})}
          tooltipDisabled={geolocatePromptOpen}
        />
      )}
      {config.withNavigationControl ? (
        <CompassControl
          disabled={agentDriving}
          onResetNorth={() => void dispatch("studio.map.resetNorth", {})}
        />
      ) : null}
    </MapControls>
  );
};
