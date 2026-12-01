import {
  ActionIcon,
  Badge,
  Box,
  Button,
  ColorSwatch,
  CopyButton,
  Divider,
  Group,
  Paper,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
} from "@mantine/core";
import type { CSSProperties } from "react";
import { useCallback, useEffect, useState } from "react";

import {
  checkStreetViewCoverage,
  useMountayaLanguage,
  useMountayaLayersManifest,
  useZoomAtLeast,
} from "@mountaya/elements-react";
import type { ContextMenuZone, MapClient, PoiInfo } from "@mountaya/elements/editor";
import { aspectCardinal, formatLngLat, metersToRoute, routeLines } from "@mountaya/elements/geo";
import { localizedName } from "@mountaya/elements/i18n";
import type { UiGlyph } from "@mountaya/elements/icons";
import {
  findOverlay,
  omtCategoryToPoiEnum,
  poiCategoryStyles,
  STREETVIEW_MIN_ZOOM,
  ZONE_DEFAULT_COLOR,
  zoneLevelColors,
} from "@mountaya/elements/layers";
import {
  formatElevation,
  formatSlope,
  slopeRampColor,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import { MILLISECONDS_PER_SECOND } from "@mountaya/elements/units";
import {
  type ContextMenuReadoutRow,
  contextMenuReadout,
  extractOverlayBand,
  overlayInstant,
  overlayReadoutFor,
  REACHABILITY_GLYPH,
  selectActiveEditEngine,
} from "@mountaya/studio";
import { poiCategoryWaypointStyle } from "@mountaya/studio/handlers";
import type { StudioFormatters } from "@mountaya/studio/seams";
import { type StudioStrings, searchLabelWord } from "@mountaya/studio/strings";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { usePluginSlot } from "../../headless/hooks/usePluginSlot.js";
import { STREETVIEW_CORRIDOR_METERS } from "../../headless/hooks/useStreetViewCorridor.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStore, useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import {
  useStudioClock,
  useStudioFormatters,
  useStudioLinks,
} from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { Stat } from "../../itinerary/components/ProfileStat.js";
import { useOpenItineraryEditable } from "../../itinerary/hooks/useOpenItineraryEditable.js";
import { PluginContextMenuActions } from "../../plugins/components/PluginContextMenuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { useStudioReachabilityStart } from "../../zone/hooks/useStudioReachabilityStart.js";
import { useStudioZonesBrowsed } from "../../zone/hooks/useStudioZonesBrowsed.js";
import { useStudioContextMenuWaypoint } from "../hooks/useStudioContextMenuWaypoint.js";
import { PoiFallbackGlyph, resolvePoiGlyph } from "../rules/poiGlyphs.js";
import { MAP_POPUP_Z_INDEX, MapAnchoredPopup } from "./MapAnchoredPopup.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "agentLock",
  "contextmenu",
  "profile",
  "search",
  "waypointEditor",
  "zoneForm",
] as const;

/** The bundle as this module reads it: the sections above, and nothing else. */
type Words = Pick<StudioStrings, (typeof SECTIONS)[number]>;

/**
 * COORDINATE_PRECISION is the number of fraction digits the popup shows for a
 * lat/lng. Five places is roughly meter-level (precise enough to identify a
 * spot, short enough to read and copy) and matches what a shared map link
 * carries.
 */
const COORDINATE_PRECISION = 5;
// The popup's fixed width: wide enough for the header, the characteristics row,
// and the footer buttons, narrow enough to read as a context menu rather than a panel.
const POPUP_WIDTH = 288;

/**
 * zoneInsetStyle tints the zone block a step off the body so the advisory reads
 * as an inset callout rather than another row. The token-driven color adapts to
 * the active color scheme.
 */
const zoneInsetStyle = {
  backgroundColor: "var(--mantine-color-default)",
} satisfies CSSProperties;

/**
 * instantOptions is the one shape every moment in this popup is written in.
 *
 * Named once rather than repeated at each call, because the overlay time and the zone window
 * agreeing is the point: a right-click reads as "what is shown here, as of when", and two
 * formats in one card reads as two different clocks.
 */
const instantOptions: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

/**
 * formatOverlayInstant renders the instant a time-aware overlay/shading resolves
 * to, in the user's locale and local timezone (medium date + short time): the
 * same format the layers panel's timestamp slider shows, so the right-click reads
 * as "what's shown here, as of when."
 */
const formatOverlayInstant = (date: Date, formatters: StudioFormatters): string =>
  formatters.formatDateTime(date, instantOptions);

/**
 * zoneLevelName reads a zone's severity label off the copy bundle's severity bank, the SAME
 * labels the zone panel's picker shows, so the right-click badge reads identically. The zone tile
 * carries `level` as a plain string (an unknown backend level still renders), so the lookup is by
 * string with the raw value as its own fallback rather than a typed enum index.
 */
const zoneLevelName = (bank: Readonly<Record<string, string>>, level: string): string =>
  bank[level] ?? level;

/**
 * zoneLevelColorLookup is a string-indexable view of the SHARED
 * zoneLevelColors map (typed Record<ZoneLevel, string>), so a raw tile `level`
 * string can be looked up without a typed-enum index. The values are the one
 * source the tiles and the draw engine also read; an unknown key yields undefined,
 * which zoneLevelColor coalesces to the default.
 */
const zoneLevelColorLookup: Record<string, string> = zoneLevelColors;

/**
 * zoneLevelColor resolves the swatch/badge color for a zone level from the SHARED
 * zoneLevelColors map (the one source the tiles and the draw engine also read),
 * falling back to ZONE_DEFAULT_COLOR for an unknown level so the badge never
 * renders colorless. Keyed by the raw tile string rather than a typed enum so an
 * unrecognized level degrades gracefully instead of throwing.
 */
const zoneLevelColor = (level: string): string => zoneLevelColorLookup[level] ?? ZONE_DEFAULT_COLOR;

/**
 * formatZoneInstant renders a zone's active-window bound (stored as EPOCH SECONDS
 * on the tile) in the viewer's locale and local timezone, the same medium-date +
 * short-time format the overlay-time readout uses. The epoch is multiplied to
 * milliseconds for the Date the formatter takes.
 */
const formatZoneInstant = (epochSeconds: number, formatters: StudioFormatters): string =>
  formatters.formatDateTime(new Date(epochSeconds * MILLISECONDS_PER_SECOND), instantOptions);

/**
 * zoneWindowLabel renders the human-readable active window for a zone from its
 * optional [startAt, endAt] epoch-second bounds, or null when the zone is
 * unbounded (no window row shown). An open-ended bound reads as "from …" or
 * "until …"; a fully-bounded window reads as "start to end"; both bounds null
 * yields null so the caller omits the row entirely. The copy is composed from the
 * localized from/until/range templates so a translator controls the wording.
 */
const zoneWindowLabel = (
  zone: Pick<ContextMenuZone, "endAt" | "startAt">,
  formatters: StudioFormatters,
  words: Words,
): string | null => {
  if (zone.startAt !== null && zone.endAt !== null) {
    return words.contextmenu.zoneWindowRange(
      formatZoneInstant(zone.startAt, formatters),
      formatZoneInstant(zone.endAt, formatters),
    );
  }

  if (zone.startAt !== null) {
    return words.contextmenu.zoneWindowFrom(formatZoneInstant(zone.startAt, formatters));
  }

  if (zone.endAt !== null) {
    return words.contextmenu.zoneWindowUntil(formatZoneInstant(zone.endAt, formatters));
  }

  return null;
};

/**
 * humanizeLabel turns a raw snake_case string (a POI category such as `drinking_water`,
 * or an overlay feature property key such as `wind_speed`) into a readable label:
 * underscores become spaces and the first letter is capitalized, so they read
 * "Drinking water" / "Wind speed". A generic transform, not a unit-aware
 * formatter.
 */
const humanizeLabel = (value: string): string => {
  const spaced = value.replace(/_/g, " ").trim();

  return spaced.length === 0 ? value : spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

/**
 * poiCategoryLabelOf words a point of interest's category in the reader's language.
 *
 * The tiles spell a category as OpenMapTiles does (`drinking_water`), which the elements read as
 * a member of the API's vocabulary, and `labels` holds a word for every member. A category the
 * tiles spell outside that vocabulary has no word there, and reads as the tile's own tag, titled.
 */
const poiCategoryLabelOf = (category: string, labels: Words["search"]["labels"]): string => {
  const member = omtCategoryToPoiEnum(category);
  const word =
    member === null ? undefined : searchLabelWord(labels, { kind: "poiCategory", value: member });

  return word ?? humanizeLabel(category);
};

/**
 * OverlayReadoutRow is one property row the overlay readout renders: the raw key
 * (so the render picks the matching icon + label), a stable rowKey, the value as
 * text, and an optional color (the slope row carries the elevation profile's
 * steepness tint for its dot).
 */
interface OverlayReadoutRow {
  color?: string | undefined;
  key: string;
  rowKey: string;
  value: string;
}

/**
 * formatReadoutValue writes one terrain reading in the viewer's units and language: elevation
 * and slope through the unit formatters, and aspect as the elevation profile's localized
 * full-word direction (e.g. "South-East"). The steepness class, and a reading that arrived as
 * anything but a number, is written as it stands.
 */
const formatReadoutValue = (
  row: ContextMenuReadoutRow,
  unitFormat: UnitFormatOptions,
  words: Words,
): string => {
  if (typeof row.value === "number") {
    if (row.key === "elevation") {
      return formatElevation(row.value, unitFormat);
    }

    if (row.key === "slope") {
      return formatSlope(row.value, unitFormat);
    }

    if (row.key === "aspect") {
      const cardinal = aspectCardinal(row.value);

      return cardinal ? words.profile.aspectName[cardinal] : String(row.value);
    }
  }

  return String(row.value);
};

/**
 * overlayFeatureRows writes the characteristics strip for the features under the cursor.
 *
 * WHICH readings the strip states, and in what order, is `contextMenuReadout`'s to decide: the
 * terrain's altitude, slope and aspect in the elevation panel's reading order, then the
 * steepness class, and nothing a vector overlay's own features carry. Each reading is written
 * here through the viewer's unit preferences (metric/imperial, degrees/percent).
 */
const overlayFeatureRows = (
  features: ReadonlyArray<Record<string, string | number | boolean | null>>,
  unitFormat: UnitFormatOptions,
  words: Words,
): OverlayReadoutRow[] =>
  contextMenuReadout(features).map((row) => {
    const value = formatReadoutValue(row, unitFormat, words);
    // The slope row carries the elevation profile's steepness-tint dot, resolved from
    // the raw degrees through the same slopeRampColor ramp the profile uses.
    const color =
      row.key === "slope" && typeof row.value === "number" ? slopeRampColor(row.value) : undefined;

    return { color, key: row.key, rowKey: `${row.key}:${value}`, value };
  });

/**
 * dimmedTint tints a glyph to match the dimmed text beside it.
 *
 * A style rather than a prop: a glyph paints from `currentColor` and takes no colour of its
 * own. Hoisted so it is one object rather than a fresh literal per render.
 */
const dimmedTint = { color: "var(--mantine-color-dimmed)" } satisfies CSSProperties;

/**
 * overlayStatMeta resolves the characteristics-strip glyph + label for an overlay
 * readout key. The surface keys reuse the elevation profile's exact glyph +
 * wording (`elevation` reads "Altitude", `slope` reads "Slope"), so the right-click
 * strip matches the profile; the aspect and any other (weather) key fall back to a
 * humanized label, with a compass for aspect and a generic gauge otherwise.
 */
const overlayStatMeta = (key: string, words: Words): { glyph: UiGlyph; label: string } => {
  if (key === "elevation") {
    return { glyph: "datum-elevation", label: words.profile.altitude };
  }

  if (key === "slope") {
    return { glyph: "datum-slope", label: words.profile.slope };
  }

  if (key === "aspect") {
    return { glyph: "datum-aspect", label: words.profile.aspect };
  }

  return { glyph: "datum-generic", label: humanizeLabel(key) };
};

/**
 * ContextMenuPopupProps are what {@link ContextMenuPopup} takes: the map it floats over, and
 * what decides whether it offers Street View.
 */
interface ContextMenuPopupProps {
  /**
   * The Google Maps key the coverage probe queries against.
   *
   * The menu offers Street View only where imagery exists, and the probe is a Maps JS call, so
   * the key is the same one `StudioControls` takes for its Street View control. Absent, the
   * probe answers no coverage and the item never appears, the same outcome as a spot Google
   * has never driven.
   */
  googleMapsApiKey?: string | undefined;
  /**
   * The live map client the popup floats over. The popup closes on the map's next camera move:
   * a pan or a zoom dismisses it, as it dismisses a native context menu. A null client
   * subscribes to no move.
   */
  client: MapClient | null;
  /**
   * Whether the popup stands on the public embed surface, where the Street View action is
   * also bounded to the corridor of the active itinerary.
   *
   * @default false
   */
  embedded?: boolean | undefined;
  /**
   * Whether the Street View action is offered at all: the same flag the Street View control
   * reads.
   */
  withStreetviewControl: boolean;
}

/**
 * ContextMenuPopup is the right-click menu floating over the map, anchored at the click pixel
 * inside the studio root.
 *
 * It reads the context-menu slot the studio.contextmenu.open tool sets (a human right-click
 * and an agent share the one slot). A branded header names the point of interest resolved
 * under the cursor (omitted for a bare coordinate); the body shows the terrain readout as a
 * single characteristics row in the elevation profile's idiom, the overlay instant, the
 * coordinate (a stat with a copy control, the deterministic floor), and the zone advisory
 * when present. A footer offers the contextual actions: while an itinerary is open, one tap
 * creates a waypoint at the click (a `point` by default, or a `poi` seeded from the POI under
 * the cursor); the panorama opens in Street View when the Street View control is enabled (the
 * same flag the pegman reads), dispatched through the bus so it takes the pegman's open path;
 * and the in-app studio offers opening the spot in Google Maps (a new tab). It closes on the
 * next map move, an outside click (a click on the map canvas included) and Escape, each
 * dispatching studio.contextmenu.close so the slot clears through the one mutation surface.
 *
 * The waypoint creation commits straight through a one-shot create tool, so the new waypoint
 * lands in the itinerary at once without arming an interactive edit session: a one-tap add
 * the user can rename later from its row. A create that does not land is told on the map
 * alert, and a second press while one is out starts no second create. The answer closes the
 * menu the press was made on, and leaves one opened at another point in the meantime on
 * screen. The Street View action appears only when imagery covers the clicked spot: the popup
 * probes coverage on open (the same metadata check the pegman drop uses) and reveals the
 * button once it confirms, so the action never opens an empty panorama.
 *
 * What names a precise place waits for the zoom the pegman is aimed from
 * (`STREETVIEW_MIN_ZOOM`): further out, the menu keeps the coordinate, an overlay's reading and
 * a host's own items, and says to zoom in for the rest. While the reader browses a personal
 * space that keeps no zone, it shows nothing of zones, neither the advisory nor the reachability
 * action, whose refusal is told on the map alert.
 */
export const ContextMenuPopup = ({
  googleMapsApiKey,
  client,
  embedded = false,
  withStreetviewControl,
}: ContextMenuPopupProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const links = useStudioLinks();
  const language = useMountayaLanguage();
  const formatters = useStudioFormatters();
  const clock = useStudioClock();
  const { dispatch } = useStudioDispatch();
  const uiStore = useUiStoreApi();
  // The open itinerary takes a waypoint only where its scope takes the write as well.
  const itineraryEditable = useOpenItineraryEditable();
  const withInsights = useStudioEntitlement("context-menu-insights");
  // Where a reachability zone may be started from, and whether the space browsed holds zones at
  // all: a personal space that keeps none draws none, so the menu says nothing of them there.
  // Read here, ahead of the early return below, so the hook count is the same on every render.
  const reachability = useStudioReachabilityStart();
  const zonesBrowsed = useStudioZonesBrowsed();
  // Whether the map is close enough in for a right-click to name a precise place: the zoom the
  // pegman is aimed from, by the one threshold both read, so the two come alive together. Below
  // it the menu keeps what holds at any zoom (the coordinate, an overlay's reading) and says to
  // zoom in for the rest. The menu closes on the camera's next move, so the zoom it opened at is
  // the one it reads.
  const zoomedIn = useZoomAtLeast(STREETVIEW_MIN_ZOOM);
  // Resolved once at the top so it runs on every render path: moving it past the
  // early `return null` below would break the Rules of Hooks (the hook count
  // would differ between a closed-slot render and an open-slot render).
  const unitFormat = useStudioUnits();
  // The manifest resolves the active overlay's content type (vector vs raster),
  // localized name, and the band readout. Read unconditionally (cached by the query
  // layer) so the hook count stays stable across the early return below.
  // The catalogue the MAP already holds, rather than a second read of the same endpoint.
  // Two caches over one manifest can answer differently across a credential change or a
  // refetch, and the symptom is an overlay this surface offers and the map refuses, which
  // reads as a broken toggle rather than as a stale cache.
  const { manifest: layers } = useMountayaLayersManifest();
  // Narrow selector: re-render only when the menu slot or the overlay-readout
  // inputs change, not on any other store write. The active overlay and the
  // overlay timestamp decide whether (and as of when) the datetime row shows;
  // useShallow keeps the destructure from re-rendering on an unrelated reference
  // change.
  //
  // `contextMenu` itself rides along in the SAME read rather than taking a second subscription:
  // the five fields below are read off that very object, so its identity changing is already a
  // re-render here, and a separate `useUiStore((state) => state.contextMenu)` would add both a
  // second subscription and a snapshot callback rebuilt on every render by its inline arrow.
  const {
    activeOverlay,
    contextMenu,
    lngLat,
    overlayFeatures,
    overlayTimestamp,
    point,
    pois,
    zone,
  } = useUiStoreShallow((state) => ({
    activeOverlay: state.activeOverlay,
    contextMenu: state.contextMenu,
    lngLat: state.contextMenu?.lngLat ?? null,
    overlayFeatures: state.contextMenu?.overlayFeatures ?? null,
    overlayTimestamp: state.overlayTimestamp,
    point: state.contextMenu?.point ?? null,
    pois: state.contextMenu?.pois ?? null,
    zone: state.contextMenu?.zone ?? null,
  }));
  // The waypoint-create affordance shows only while an itinerary is open and no
  // other authoring session holds the canvas, mirroring the sidenav add-button's
  // gate (one edit at a time across families). Each is its own narrow selector so
  // a draft push never re-renders the popup on an unrelated change.
  const activeItineraryId = useUiStore((state) => state.activeItinerary?.id ?? null);
  const waypointSessionOpen = useUiStore((state) => state.waypointEditSession !== null);
  const segmentEditKind = useUiStore((state) => selectActiveEditEngine(state)?.kind);
  // While the co-pilot drives, the workspace's mutating affordances lock: the popup
  // still reads out coordinates, terrain, and the zone advisory (the view verbs, close and
  // Street View below, stay live), but the add-waypoint action is withheld so a click cannot
  // mutate the itinerary mid-run, matching the sidenav rows' lock.
  const agentDriving = useAgentDriving();

  // Read INLINE rather than inside a renderer, because of the footer below: its leading
  // `<Divider/>` has to know whether the region is empty BEFORE it renders, and a component
  // cannot tell its parent that it drew nothing.
  //
  // The whole open menu is the target, not the coordinate. Everything a plugin could want at a
  // clicked point (the POIs, the active overlay's features, the zone under the cursor) is
  // already in that value, so handing over less would make every interesting plugin reach past
  // this seam into the store for the rest.
  // A NULL target while the menu is closed, rather than a stand-in menu: there is nothing for a
  // contribution to act on, and the hook answers with the shared empty list before it resolves a
  // gate or binds a closure.
  const pluginItems = usePluginSlot(
    "map.contextMenu",
    contextMenu === null ? null : { itineraryId: activeItineraryId, menu: contextMenu },
  );

  // The Street View action appears only when the Street View control is enabled and
  // imagery covers the clicked spot. The popup probes coverage on open and reveals
  // the button once it confirms, so the action never opens an empty panorama. On the
  // embed surface the probe is bounded to the active itinerary: a right-click outside
  // the route corridor neither checks coverage (no billable request) nor reveals the
  // button, so a visitor cannot open Street View off the route on the shared Maps key.
  const [streetViewCovered, setStreetViewCovered] = useState(false);
  useEffect(() => {
    // An answer is one point's. A menu that moves to another point without closing withdraws
    // the action until that point's own probe confirms it.
    setStreetViewCovered(false);

    // With no key there is nothing to ask Google, so the action stays withdrawn, and from a map
    // too far out to aim a panorama the action is not offered, so nothing is asked either.
    if (!withStreetviewControl || !lngLat || googleMapsApiKey === undefined || !zoomedIn) {
      return;
    }

    if (embedded) {
      const lines = routeLines(uiStore.getState().activeItinerary?.segments ?? []);
      if (
        lines.length === 0 ||
        metersToRoute([lngLat[0], lngLat[1]], lines) > STREETVIEW_CORRIDOR_METERS
      ) {
        return;
      }
    }

    let active = true;
    void checkStreetViewCoverage(lngLat, googleMapsApiKey).then((covered) => {
      if (active) {
        setStreetViewCovered(covered);
      }
    });

    return () => {
      active = false;
    };
  }, [embedded, googleMapsApiKey, lngLat, uiStore, withStreetviewControl, zoomedIn]);

  const close = useCallback(() => {
    void dispatch("studio.contextmenu.close", {});
  }, [dispatch]);

  // The one-tap create: one at a time, and told on the map alert when it does not land.
  const waypoint = useStudioContextMenuWaypoint();

  // The slot is null (menu closed): render nothing. Guarding here keeps the hooks
  // above unconditional while the body below can read the non-null values.
  if (!lngLat || !point || !pois || !overlayFeatures) {
    return null;
  }

  const [lng, lat] = lngLat;
  // A point of interest, the terrain's reading, a zone and every action at the point name a
  // precise place, which a map too far out cannot point at: below the threshold the menu keeps
  // the coordinate and an overlay's reading, which hold at any zoom, and the host's own items,
  // whose needs it cannot know.
  const poi: PoiInfo | undefined = zoomedIn ? pois[0] : undefined;
  // Two spellings of one pair, and the split is deliberate. The READOUT is for a person: latitude
  // first, each with its hemisphere, in the one coordinate spelling every studio surface uses, so
  // this card and the embed's default view never print one place two ways. The COPY value is
  // a machine value: a bare `lat, lng` pair pasted into another map, a GPS or a spreadsheet,
  // where a hemisphere letter cannot be pasted back.
  const coordinates = formatLngLat([lng, lat]);
  const copyableCoordinates = `${lat.toFixed(COORDINATE_PRECISION)}, ${lng.toFixed(COORDINATE_PRECISION)}`;
  // The moment a time-aware overlay shows, by the rule its tiles are stamped by: the pinned
  // instant, or the start of the clock seam's minute with none pinned. Null under a clock that
  // reads no instant, and then no "as of" line is written.
  const shownAt = overlayInstant(
    overlayTimestamp === null ? null : new Date(overlayTimestamp),
    clock.now(),
  );
  const overlayRows = zoomedIn ? overlayFeatureRows(overlayFeatures, unitFormat, words) : [];

  // The vector-overlay band block: a localized header (the overlay's glyph + name)
  // plus a humanized sentence reading its min/max band in the viewer's preferred
  // unit, as of the overlay instant. Only a vector weather overlay
  // (`application/x-protobuf`) with a mapped readout and a band under the cursor
  // shows it; a vector overlay with no band under the cursor falls back to the
  // standalone datetime line. The readout, name, and band are resolved together so
  // the block renders only when all three are present and at least one bound is a
  // real number.
  const overlay =
    activeOverlay === null || !layers
      ? null
      : findOverlay({ overlays: layers.overlays ?? [] }, activeOverlay);
  const isVectorOverlay = overlay?.content_type === "application/x-protobuf";
  const overlayName = overlay ? localizedName(overlay, language) : null;
  const readout = overlayReadoutFor(activeOverlay);
  const band = extractOverlayBand(overlayFeatures);
  const showBand =
    isVectorOverlay &&
    readout !== null &&
    overlayName !== null &&
    band !== null &&
    (band.min !== null || band.max !== null);
  // Written for a vector overlay alone, the one case with an "as of" line.
  const shownAtLabel =
    isVectorOverlay && shownAt !== null ? formatOverlayInstant(shownAt, formatters) : null;
  // The band's pieces, formatted only when the block shows so the formatter does not run on
  // the common no-overlay path. Each bound formats through the overlay's unit formatter; a
  // single-ended band (only one bound, or both bounds equal) reads as one value rather than a
  // degenerate "between X and X". The value and the instant render on their own rows, so the
  // "as of …" moment sits apart from the reading.
  const bandMin = showBand && band.min !== null ? readout.format(band.min, unitFormat) : null;
  const bandMax = showBand && band.max !== null ? readout.format(band.max, unitFormat) : null;
  const bandValue = !showBand
    ? null
    : bandMin !== null && bandMax !== null && band.min !== band.max
      ? words.contextmenu.overlayRange(bandMin, bandMax)
      : (bandMin ?? bandMax ?? "");
  // The readout glyph fronts the band header, mirroring the POI header's icon.
  const bandGlyph = readout?.glyph;

  // The zone section's localized pieces: the level badge label falls back to the
  // raw tile level when the bundle does not name it, and the active window is null
  // for an unbounded zone so the row is omitted. A space that holds no zone draws none and
  // reads none out, whatever a tile left under the cursor.
  const shownZone = zoomedIn && zonesBrowsed ? zone : null;
  const zoneColor = shownZone ? zoneLevelColor(shownZone.level) : null;
  const zoneLevelLabel = shownZone ? zoneLevelName(words.zoneForm.levels, shownZone.level) : null;
  const zoneWindow = shownZone ? zoneWindowLabel(shownZone, formatters, words) : null;

  // A POI under the cursor whose category maps to the waypoint vocabulary seeds an
  // "add POI to waypoints" action; otherwise the action drops a plain point. The
  // style is resolved once through the shared POI→waypoint mapping.
  const poiEnum = poi ? omtCategoryToPoiEnum(poi.category) : null;
  const poiStyle = poiEnum ? poiCategoryWaypointStyle(poiEnum) : null;
  const poiCategoryLabel = poi ? poiCategoryLabelOf(poi.category, words.search.labels) : null;
  // The header shows the POI's canonical icon + color (the tile-overlay contract),
  // falling back to a generic pin for a category outside the styled set.
  const poiCategoryStyle = poiEnum ? poiCategoryStyles[poiEnum] : null;
  const PoiHeaderGlyph = poiCategoryStyle
    ? resolvePoiGlyph(poiCategoryStyle.icon)
    : PoiFallbackGlyph;
  // Adding a waypoint mutates the itinerary, so it is offered only on a surface
  // that holds the editor capability: the authenticated studio. The public embed
  // (only the "embedding" grant) shows the menu's read-only readouts but never this
  // authoring affordance; studio.itinerary.waypoint.create is itself editor-gated,
  // so the bus would deny it anyway, and hiding the button keeps the embed menu
  // truthful about what it can do. An itinerary whose organization's agreement does not include
  // Map Studio opens read-only, and is offered none either.
  const canAddWaypoint =
    zoomedIn &&
    itineraryEditable &&
    !agentDriving &&
    activeItineraryId !== null &&
    !waypointSessionOpen &&
    segmentEditKind !== "directions" &&
    segmentEditKind !== "linestring";
  const waypointActionGlyph: UiGlyph = poiStyle ? "action-add-poi" : "action-add-waypoint";
  const waypointLabel = poiStyle
    ? words.contextmenu.addPoiWaypoint
    : words.contextmenu.createWaypoint;
  // Street View shows when the control is enabled and coverage is confirmed (the
  // embed corridor bound is already applied in the coverage probe). It is gated off
  // agentDriving like the waypoint action: the panorama is a full-screen surface over
  // the workspace, so opening one mid-run buries the run the user is watching, and
  // the Stop control with it. The place link is held by `context-menu-insights` and is an
  // in-app affordance: it never shows on the public embed surface, and it opens a new tab
  // rather than covering this one, so it stays reachable through a run.
  const showStreetView = zoomedIn && withStreetviewControl && streetViewCovered && !agentDriving;
  // The link's URL comes from the links seam, which may answer null: a white-labelled
  // deployment, an air-gapped one, or a market where the default provider is blocked all need
  // this row GONE rather than pointing somewhere its users cannot reach. A URL that opens
  // nothing is a worse affordance than one that was never offered, so the row is gated on the
  // answer rather than on the seam being present.
  const placeUrl = links.placeAt([lng, lat], poi?.name ?? undefined);
  const showGoogleMaps = zoomedIn && !embedded && withInsights && placeUrl !== null;
  // Building a reachability zone needs the editor capability but no open itinerary: a
  // zone stands on its own, so an editor can start one from any point. A zone is kept in an
  // organization whose agreement includes Map Studio, so the entry point shows only while a
  // scope the reader may write in takes a zone, and never while the reader browses a personal
  // space that keeps none. Gated off agentDriving like the waypoint action, so a keypress cannot
  // open it mid-run, and hidden rather than disabled while a run holds the workspace.
  const canReachability = zoomedIn && reachability.anywhere;

  const openStreetView = () => {
    void dispatch("studio.streetview.open", { lat, lng });
    close();
  };

  // Open the zone panel on a reachability create seeded at the clicked point,
  // through the bus, the one mutation surface. The panel is a sidenav surface, not
  // a dialog, so the map the user is measuring from stays visible throughout. The menu closes
  // first: the editor may ask the reader about work they hold before it opens, and a refusal is
  // told on the map alert rather than in a menu that is gone.
  const openReachability = () => {
    close();
    void reachability.start([lng, lat]);
  };

  // One-tap create + save at the click via the one-shot create tool: a mappable POI
  // seeds a `poi` waypoint with the category icon/color/name; otherwise a plain
  // `point` with the defaults. The tool never opens an authoring session, so the
  // map's interactive engine never arms (no cursor-hide / POI-reveal / camera
  // flash) and the waypoint lands in the itinerary at once. The menu the press is
  // made on closes once its create has answered, whatever the answer.
  const addWaypoint = async () => {
    if (!activeItineraryId) {
      return;
    }

    // The menu the press is made on. Each open writes its own value into the slot, so one
    // opened at another point while the create is out is another menu.
    const pressed = contextMenu;
    const created = await waypoint.create({
      itineraryId: activeItineraryId,
      lngLat: [lng, lat],
      poi: poiStyle ? { name: poi?.name ?? null, style: poiStyle } : null,
    });
    // The answer closes its own menu and no other: the slot is read again, since a menu the
    // reader opened elsewhere in the meantime stays on screen.
    if (created && uiStore.getState().contextMenu === pressed) {
      close();
    }
  };

  return (
    <MapAnchoredPopup client={client} onClose={close} point={point} width={POPUP_WIDTH}>
      {poi ? (
        <>
          <Box p="sm">
            <Group>
              <ThemeIcon color={poiCategoryStyle?.color} size="lg" variant="light">
                <PoiHeaderGlyph size={iconSizes.sm} />
              </ThemeIcon>
              <Stack gap={0}>
                {poi.name ? <Text fw={600}>{poi.name}</Text> : null}
                <Text c="dimmed" size="xs">
                  {poiCategoryLabel}
                </Text>
              </Stack>
            </Group>
          </Box>
          <Divider />
        </>
      ) : null}

      <Stack gap="sm" p="sm">
        {showBand && bandGlyph ? (
          <Group align="flex-start">
            <ThemeIcon size="lg" variant="light">
              <Glyph name={bandGlyph} size={iconSizes.sm} />
            </ThemeIcon>
            <Stack gap={0}>
              <Text fw={600}>{overlayName}</Text>
              <Text c="dimmed" size="xs">
                {bandValue}
              </Text>
              {shownAtLabel === null ? null : (
                <Text c="dimmed" size="xs">
                  {words.contextmenu.overlayTime} {shownAtLabel}
                </Text>
              )}
            </Stack>
          </Group>
        ) : null}

        {overlayRows.length > 0 ? (
          // A touch more space sets the terrain strip apart from the overlay band
          // block above it when both show; without the band it needs no extra offset.
          <Group gap="xl" mt={showBand ? "xxs" : undefined} wrap="wrap">
            {overlayRows.map((row) => {
              const meta = overlayStatMeta(row.key, words);

              return (
                <Stat
                  color={row.color}
                  glyph={meta.glyph}
                  key={row.rowKey}
                  label={meta.label}
                  value={row.value}
                />
              );
            })}
          </Group>
        ) : null}

        {/* The standalone instant reads only for a vector overlay with no band under
            the cursor: the band block already carries its own "as of" line, and a
            raster overlay or hillshade shading carries no reading here for the time
            to sit beside, so the dangling line is suppressed there. */}
        {isVectorOverlay && !showBand && shownAtLabel !== null ? (
          <Text c="dimmed" size="xs">
            {words.contextmenu.overlayTime} {shownAtLabel}
          </Text>
        ) : null}

        <Group align="flex-end">
          {coordinates === null ? null : (
            <Stat glyph="pin" label={words.contextmenu.coordinates} value={coordinates} />
          )}
          <CopyButton value={copyableCoordinates}>
            {/*
              Renamed on destructure, because Mantine's render prop is also called `copy` and
              would shadow the copy bundle for the whole callback, where `words.contextmenu`
              would read a property off a `() => void`. Both names are correct in their own
              worlds, so the collision is invisible at the call site.
            */}
            {({ copied, copy: copyCoordinates }) => (
              <Tooltip
                label={copied ? words.contextmenu.copied : words.contextmenu.copyCoordinates}
                middlewares={{ flip: true, shift: true }}
                position="right"
                withinPortal
                zIndex={MAP_POPUP_Z_INDEX + 1}
              >
                <ActionIcon
                  aria-label={words.contextmenu.copyCoordinates}
                  onClick={copyCoordinates}
                  size="sm"
                  variant="subtle"
                >
                  {copied ? (
                    <Glyph name="check" size={iconSizes.xs} />
                  ) : (
                    <Glyph name="action-copy" size={iconSizes.xs} />
                  )}
                </ActionIcon>
              </Tooltip>
            )}
          </CopyButton>
        </Group>

        {/* Worded as the pegman's own zoomed-out tooltip is: the two come alive at one zoom. */}
        {zoomedIn ? null : (
          <Text c="dimmed" size="xs">
            {words.contextmenu.zoomInForDetails}
          </Text>
        )}

        {shownZone && zoneColor ? (
          <Paper p="xs" radius="sm" style={zoneInsetStyle} withBorder>
            <Stack gap="xxs">
              <Group justify="space-between">
                <Text c="dimmed" fw={600} size="xs" tt="uppercase">
                  {words.contextmenu.zoneLabel}
                </Text>
                <Badge
                  color={zoneColor}
                  leftSection={<ColorSwatch color={zoneColor} size={8} withShadow={false} />}
                  size="sm"
                >
                  {zoneLevelLabel}
                </Badge>
              </Group>
              {shownZone.name ? (
                <Text fw={600} size="xs">
                  {shownZone.name}
                </Text>
              ) : null}
              {shownZone.description ? <Text size="xs">{shownZone.description}</Text> : null}
              {zoneWindow ? (
                <Group>
                  <Glyph name="time-window" size={iconSizes.xs} style={dimmedTint} />
                  <Text c="dimmed" size="xs">
                    {zoneWindow}
                  </Text>
                </Group>
              ) : null}
            </Stack>
          </Paper>
        ) : null}
      </Stack>

      {canAddWaypoint ||
      canReachability ||
      showStreetView ||
      showGoogleMaps ||
      pluginItems.length > 0 ? (
        <>
          <Divider />
          <Stack gap="xxs" p="sm">
            {canAddWaypoint ? (
              <Button
                fullWidth
                leftSection={<Glyph name={waypointActionGlyph} size={iconSizes.xs} />}
                loading={waypoint.creating}
                onClick={() => void addWaypoint()}
              >
                {waypointLabel}
              </Button>
            ) : null}
            {canReachability ? (
              <Button
                fullWidth
                leftSection={<Glyph name={REACHABILITY_GLYPH} size={iconSizes.xs} />}
                onClick={openReachability}
                variant={canAddWaypoint ? "default" : undefined}
              >
                {words.contextmenu.reachability}
              </Button>
            ) : null}
            {showStreetView ? (
              <Button
                fullWidth
                leftSection={<Glyph name="action-streetview" size={iconSizes.xs} />}
                onClick={openStreetView}
                variant={canAddWaypoint ? "default" : undefined}
              >
                {words.contextmenu.streetview}
              </Button>
            ) : null}
            {showGoogleMaps && placeUrl !== null ? (
              <Button
                component="a"
                fullWidth
                href={placeUrl}
                leftSection={<Glyph name="external-link" size={iconSizes.xs} />}
                rel="noreferrer"
                target="_blank"
                variant="default"
              >
                {words.contextmenu.googleMaps}
              </Button>
            ) : null}
            {/* A host's own actions close the footer, below every action the package ships. */}
            <PluginContextMenuActions items={pluginItems} />
          </Stack>
        </>
      ) : null}
    </MapAnchoredPopup>
  );
};
