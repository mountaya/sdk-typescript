// @vitest-environment happy-dom

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, render } from "@testing-library/react";
import ts from "@typescript/typescript6";
import type { Position } from "geojson";
import type { CSSProperties, ReactElement } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { MountayaMap } from "@mountaya/elements";
import {
  elementsStrings,
  type PartialDeep,
  type PartialElementsStrings,
} from "@mountaya/elements/i18n";
import {
  buildElevationSeries,
  cumulativeElevation,
  defaultUnits,
  type ItineraryWaypointRow,
  itinerarySegmentRows,
  itineraryWaypointRows,
  type ProfileInput,
  type ProfileRange,
  placeOnCurve,
  profileAreaPath,
  profileDomain,
  profilePolyline,
  profileTotals,
  resolveCharacteristics,
  type Waypoint,
} from "@mountaya/elements/profile";

import manifest from "../package.json" with { type: "json" };
import { MapView, type MapViewProps } from "./components/MapView.js";
import { DirectionsControl, DownloadControl } from "./controls/components/ActionControls.js";
import { CompassControl } from "./controls/components/CompassControl.js";
import { CompassRose } from "./controls/components/CompassRose.js";
import { GeolocateControl } from "./controls/components/GeolocateControl.js";
import { MapControls } from "./controls/components/MapControls.js";
import { PanelControl } from "./controls/components/PanelControl.js";
import { StreetViewControl } from "./controls/components/StreetViewControl.js";
import { ZoomControl } from "./controls/components/ZoomControl.js";
import { EditorMapView } from "./editor/components/EditorMapView.js";
import { ViewerMapView } from "./editor/components/ViewerMapView.js";
import * as editorEntry from "./editor/index.js";
import { ItineraryProfile } from "./elements/components/ItineraryProfile.js";
import { ItinerarySegmentTable } from "./elements/components/ItinerarySegmentTable.js";
import { ItineraryWaypointTable } from "./elements/components/ItineraryWaypointTable.js";
import { WaypointCard } from "./elements/components/WaypointCard.js";
import * as elementsEntry from "./elements/index.js";
import { DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS } from "./elements/rules/itinerarySegmentTableColumns.js";
import * as headlessEntry from "./headless/index.js";
import { MountayaElementsProvider } from "./headless/providers/MountayaElementsProvider.js";
import * as elements from "./index.js";
import { LayersPanel } from "./panels/components/LayersPanel.js";
import { PoiPanel } from "./panels/components/PoiPanel.js";
import { PreferencesPanel } from "./panels/components/PreferencesPanel.js";
import { ControlButton } from "./primitives/components/ControlButton.js";
import { ControlGroup, ControlTooltip } from "./primitives/components/ControlTooltip.js";
import { Glyph } from "./primitives/components/Glyph.js";
import { OptionRow } from "./primitives/components/OptionRow.js";
import { SearchControl } from "./search/components/SearchControl.js";

/**
 * The shape of the public API, held to a rule that nothing else can catch.
 *
 * A component that declares `className` and `style` and forgets to forward them fails in the
 * quietest way this package has: the consumer's rule simply never applies, there is no error,
 * and the element looks exactly as it did before they styled it.
 *
 * The names the handlers take are held at the root, for every React package at once:
 * `scripts/check/source/handlerVocabulary.mjs` is the list, and `npm run lint:naming` reads every
 * `on*` member against it.
 *
 * The facade is mocked at one member only, `MountayaMap`, so `<MapView>` can be rendered
 * beside the rest without building a WebGL context. Everything else in @mountaya/elements is
 * the real thing, because the panels, the glyph parser and the layer ranks all come from it.
 */

const facade = vi.hoisted(() => {
  class FakeMountayaMap {
    destroy(): void {
      // Nothing to release: this map was never built.
    }

    on(): () => void {
      // `<MapView>` listens for the map's failures as it builds it. This map reports none.
      return () => undefined;
    }

    whenReady(): Promise<void> {
      // Never settles, so `onReady` cannot fire after the test has torn the tree down.
      return new Promise<void>(() => undefined);
    }
  }

  /**
   * The command surface `<EditorMapView>` and `<ViewerMapView>` build beside the facade, stubbed
   * for the same reason and one step further.
   *
   * `MountayaMap` is faked because a WebGL context is not available here and the styling
   * contract does not need one. `MapLibreClient` and `MapLibreViewClient` have to follow, because
   * each is constructed SYNCHRONOUSLY in the same effect, before the readiness promise that never
   * settles, and immediately reaches through the map for `raw`, `icons` and the shared event
   * manager to build a cursor controller, a peer-draft layer and an overlay renderer. Teaching the
   * fake map to answer all of that would be building a second MapLibre in a test about two DOM
   * attributes.
   */
  class FakeMapLibreClient {
    dispose(): void {
      // Nothing was attached: this client never reached a map.
    }
  }

  return { FakeMapLibreClient, FakeMountayaMap };
});

vi.mock("@mountaya/elements", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements")>()),
  MountayaMap: facade.FakeMountayaMap,
}));

vi.mock("@mountaya/elements/editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements/editor")>()),
  MapLibreClient: facade.FakeMapLibreClient,
}));

vi.mock("@mountaya/elements/view", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements/view")>()),
  MapLibreViewClient: facade.FakeMapLibreClient,
}));

const SRC = join(import.meta.dirname, ".");

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }

    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });

const files = sourceFiles(SRC);

/** Each module parsed once per run, by its path on disk. */
const parsedModules = new Map<string, ts.SourceFile>();
const parsed = (file: string): ts.SourceFile => {
  let source = parsedModules.get(file);
  if (source === undefined) {
    source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, true);
    parsedModules.set(file, source);
  }

  return source;
};

/**
 * The text of a node with its comments taken out: a whole module unless a node is given.
 *
 * A comment sits in the white space in front of a token and nowhere else, so the walk reads the
 * parser's tokens. What a string, a template or the text of a JSX element holds is inside a
 * token and stays, whatever markers it spells.
 */
const codeOf = (source: ts.SourceFile, node: ts.Node = source): string => {
  const { text } = source;
  let code = "";
  let tokenEnd = node === source ? 0 : node.getStart(source);

  const visit = (each: ts.Node): void => {
    const children = each.getChildren(source).filter((child) => !ts.isJSDoc(child));
    if (children.length > 0) {
      for (const child of children) {
        visit(child);
      }
      return;
    }

    const start = Math.max(
      tokenEnd,
      each.kind === ts.SyntaxKind.JsxText ? each.pos : each.getStart(source),
    );
    const end = Math.max(start, each.end);
    code += text.slice(tokenEnd, start).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
    code += text.slice(start, end);
    tokenEnd = end;
  };

  visit(node);

  return code;
};

/** A source file's text with its comments removed, read once per run. */
const commentFree = new Map<string, string>();
const withoutComments = (file: string): string => {
  let code = commentFree.get(file);
  if (code === undefined) {
    code = codeOf(parsed(file));
    commentFree.set(file, code);
  }

  return code;
};

/**
 * Every top-level type declaration in a source file, each as its own text without comments.
 *
 * The parser's statements rather than a pattern over the text: a member taking an object
 * argument opens a brace mid-declaration, an `extends` clause pushes the opening brace onto a
 * line of its own, and a docblock inside a declaration writes `{@link Other}`.
 *
 * Aliases are read as well as interfaces. A discriminated union of prop shapes can only be
 * spelled as an alias, and `StreetViewControlProps` is one, so reading interfaces alone would
 * skip a pair of handler names that ship.
 */
const declarationBodies = (file: string): string[] => {
  const source = parsed(file);

  return source.statements
    .filter(
      (statement) => ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement),
    )
    .map((statement) => codeOf(source, statement));
};

interface Probe {
  readonly className?: string;
  readonly strings?: PartialElementsStrings;
  readonly style?: CSSProperties;
}

/** One public rendering component, its props declaration, and enough props to render it. */
interface Subject {
  readonly name: string;
  /** The interface the static half reads. Named here because it is not always `<Name>Props`. */
  readonly props: string;
  readonly render: (probe: Probe) => ReactElement;
  /**
   * Where the component's own outermost node is, when it cannot be the container's first child.
   *
   * A table row needs it: a `<tr>` is only a `<tr>` inside a table, so its probe renders the
   * table around it and names the row. A selector rather than a depth, so the row is found by
   * what it IS rather than by how much scaffolding happens to sit above it.
   */
  readonly node?: string;
}

/** The node a subject's `className` and `style` are expected to land on. */
const outermost = (container: HTMLElement, subject: Subject): Element | null =>
  subject.node === undefined ? container.firstElementChild : container.querySelector(subject.node);

/** A client stand-in, typed through the prop it fills. The mocked facade never reads it. */
const client = {} as unknown as MapViewProps["client"];

/**
 * The keys the stand-in below draws. One array, as the map answers one from a change of what it
 * draws to the next: a reader that subscribes to the list compares it by identity.
 */
const DRAWN_KEYS: readonly string[] = ["hut"];

/** A map stand-in exposing the slots the panels and controls read on a first render. */
const fakeMap = () =>
  ({
    addMarker: () => undefined,
    drawnLayerKeys: () => DRAWN_KEYS,
    geolocation: { permission: async () => "prompt" as const },
    getCamera: () => ({ bearing: 0, center: [0, 0], pitch: 0, zoom: 14 }),
    getLanguage: () => "en",
    getZoomLimits: () => ({ max: 22, min: -2 }),
    isKeyVisible: () => true,
    loadLayers: async () => ({ overlays: [], terrains: [] }),
    on: () => () => undefined,
    removeLayer: () => undefined,
    removeMarker: () => undefined,
    setKeyVisibility: () => undefined,
    setLanguage: () => undefined,
    setSearchHighlight: () => undefined,
    setStreetviewCoverage: () => undefined,
  }) as unknown as MountayaMap;

/**
 * One itinerary, resolved once, for the sub-parts that draw a piece of a profile.
 *
 * Every one of them takes fully-derived inputs (a series, a domain, a cumulative walk, placed
 * waypoints), because the element resolves those once and hands each part its slice. Building
 * them here with the REAL functions rather than hand-writing plausible shapes is what keeps
 * these probes honest: a part rendered from a fixture that no derivation actually produces is a
 * part nobody has proved renders.
 *
 * The itinerary climbs then descends, and carries two named places, so nothing below is empty.
 * Several of these parts return `null` with nothing to draw, and a probe that rendered nothing
 * would assert against an absent node instead of failing.
 */
const line = (coordinates: Position[]): ProfileInput => ({ coordinates, type: "LineString" });

const probeRoute = {
  coordinates: [
    [6, 45, 1000],
    [6, 45.002, 1200],
    [6, 45.004, 1420],
    [6, 45.006, 1180],
  ] as Position[],
  type: "LineString" as const,
};
const probeSeries = buildElevationSeries(probeRoute);
const probeCumulative = cumulativeElevation(probeSeries.points);
const probeDomain = profileDomain(probeSeries);
const probeRange: ProfileRange = { from: 0, to: probeSeries.totalDistance };
const probeUnits = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
} as const;
const PROBE_WAYPOINTS = [
  // The col carries enrichment so the badge layer and the cut-off row have something to draw.
  // Both render `null` on an itinerary that declares neither, which is the right behaviour and
  // would make these two probes assert against nothing.
  {
    details: {
      amenities: ["water", "hot-meal"],
      timing: { cutoffAt: "2026-08-28T21:30:00Z" },
    },
    distance: probeSeries.totalDistance / 2,
    id: "col",
    name: "Col",
  },
  { distance: probeSeries.totalDistance, id: "finish", name: "Finish" },
];
const probePlaced = placeOnCurve({
  domain: probeDomain,
  geojson: probeRoute,
  range: probeRange,
  series: probeSeries,
  waypoints: PROBE_WAYPOINTS,
});
/**
 * The same itinerary as two authored legs, sharing the vertex where one ends and the next begins.
 */
const PROBE_SEGMENTS = [
  { color: "#e9501e", geojson: line(probeRoute.coordinates.slice(0, 3)), id: "up", name: "Up" },
  { geojson: line(probeRoute.coordinates.slice(2)), id: "down", name: "Down" },
];
const PROBE_ROWS = itinerarySegmentRows(probeSeries, probeCumulative, PROBE_SEGMENTS);
const PROBE_WAYPOINT_ROWS = itineraryWaypointRows(
  probeRoute,
  probeSeries,
  probeCumulative,
  PROBE_WAYPOINTS,
);
const probeCharacteristics = resolveCharacteristics(profileTotals(probeSeries), undefined);
const PROBE_POLYLINE = profilePolyline(probeSeries.points, probeSeries.totalDistance, probeDomain);
const PROBE_AREA = profileAreaPath(probeSeries.points, probeSeries.totalDistance, probeDomain);

const SUBJECTS: readonly Subject[] = [
  {
    name: "CompassControl",
    props: "CompassControlProps",
    render: (probe) => <CompassControl {...probe} />,
  },
  {
    name: "CompassRose",
    props: "CompassRoseProps",
    render: (probe) => <CompassRose size={24} {...probe} />,
  },
  {
    name: "ControlButton",
    props: "ControlButtonProps",
    render: (probe) => <ControlButton label="Probe" {...probe} />,
  },
  {
    name: "ControlGroup",
    props: "ControlGroupProps",
    render: (probe) => (
      <ControlGroup {...probe}>
        <ControlButton label="Probe" />
      </ControlGroup>
    ),
  },
  {
    name: "ControlTooltip",
    props: "ControlTooltipProps",
    render: (probe) => (
      <ControlTooltip description="Probe" title="Probe" {...probe}>
        <ControlButton label="Probe" />
      </ControlTooltip>
    ),
  },
  {
    name: "DirectionsControl",
    props: "ActionControlProps",
    render: (probe) => <DirectionsControl onClick={() => undefined} {...probe} />,
  },
  {
    name: "DownloadControl",
    props: "ActionControlProps",
    render: (probe) => <DownloadControl onClick={() => undefined} {...probe} />,
  },
  {
    name: "ItineraryProfile",
    props: "ItineraryProfileProps",
    render: (probe) => <ItineraryProfile {...probe} />,
  },
  {
    name: "ItinerarySegmentTable",
    props: "ItinerarySegmentTableProps",
    render: (probe) => <ItinerarySegmentTable {...probe} />,
  },
  {
    name: "GeolocateControl",
    props: "GeolocateControlProps",
    render: (probe) => <GeolocateControl {...probe} />,
  },
  { name: "Glyph", props: "GlyphProps", render: (probe) => <Glyph name="search" {...probe} /> },
  {
    name: "LayersPanel",
    props: "LayersPanelProps",
    render: (probe) => <LayersPanel {...probe} />,
  },
  {
    name: "MapControls",
    props: "MapControlsProps",
    // Every part of the stack is off by default, so a bare `<MapControls />` is an empty div.
    // The stack's own copy is the three panel toggles' labels, and they are what the probe below
    // has to be able to reach.
    render: (probe) => <MapControls compass geolocate layers pois preferences zoom {...probe} />,
  },
  {
    name: "EditorMapView",
    props: "EditorMapViewProps",
    render: (probe) => <EditorMapView client={client} onClientReady={() => {}} {...probe} />,
  },
  {
    name: "ViewerMapView",
    props: "ViewerMapViewProps",
    render: (probe) => <ViewerMapView client={client} onClientReady={() => {}} {...probe} />,
  },
  {
    name: "MapView",
    props: "MapViewProps",
    render: (probe) => <MapView client={client} {...probe} />,
  },
  {
    name: "OptionRow",
    props: "OptionRowProps",
    render: (probe) => (
      <OptionRow
        checked={false}
        kind="checkbox"
        label="Probe"
        onSelect={() => undefined}
        {...probe}
      />
    ),
  },
  {
    name: "PanelControl",
    props: "PanelControlProps",
    render: (probe) => (
      <PanelControl
        glyph="layers"
        kind="layers"
        label="Probe"
        onToggle={() => undefined}
        open={false}
        tooltipDescription="Probe"
        tooltipTitle="Probe"
        {...probe}
      />
    ),
  },
  { name: "PoiPanel", props: "PoiPanelProps", render: (probe) => <PoiPanel {...probe} /> },
  {
    name: "PreferencesPanel",
    props: "PreferencesPanelProps",
    render: (probe) => (
      <PreferencesPanel
        onPreferencesChange={() => undefined}
        preferences={defaultUnits}
        {...probe}
      />
    ),
  },
  {
    name: "SearchControl",
    props: "SearchControlProps",
    render: (probe) => <SearchControl {...probe} />,
  },
  {
    name: "StreetViewControl",
    // The props live on the base interface; the exported type is the union that requires
    // exactly one of the two drop handlers.
    props: "StreetViewControlBaseProps",
    render: (probe) => <StreetViewControl onDrop={() => true} {...probe} />,
  },
  {
    name: "ZoomControl",
    props: "ZoomControlProps",
    render: (probe) => <ZoomControl {...probe} />,
  },

  // The compound sub-parts. Reachable as `ItineraryProfile.Chart` and `ItinerarySegmentTable.Row`
  // rather than as barrel exports, which is exactly why they are listed: the derivation above
  // reads them off the elements they hang from, so a part attached without a row here fails on
  // the day it ships. A caller who can PLACE a part can style it, and a part that quietly
  // dropped `className` would be the same silent failure this file was written for.
  {
    name: "ItinerarySparkline",
    props: "ItinerarySparklineProps",
    render: (probe) => (
      <ItinerarySegmentTable.Sparkline
        area={PROBE_AREA}
        polyline={PROBE_POLYLINE}
        range={{ from: 0, to: probeSeries.totalDistance / 2 }}
        totalDistance={probeSeries.totalDistance}
        {...probe}
      />
    ),
  },
  {
    name: "ItinerarySegmentTableRow",
    node: ".mtya-table-row",
    props: "ItinerarySegmentTableRowProps",
    // Rendered inside a `<table>`, because a bare `<tr>` in a `<div>` is markup no engine keeps:
    // the row is what is being probed, so `node` names it rather than the scaffolding above it.
    render: (probe) => (
      <table>
        <tbody>
          <ItinerarySegmentTable.Row
            area={PROBE_AREA}
            columns={DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS}
            disabled={false}
            hovered={false}
            polyline={PROBE_POLYLINE}
            revealed={false}
            // oxlint-disable-next-line typescript/no-non-null-assertion -- the fixture itinerary yields two rows.
            row={PROBE_ROWS[0]!}
            totalDistance={probeSeries.totalDistance}
            units={probeUnits}
            {...probe}
          />
        </tbody>
      </table>
    ),
  },
  {
    name: "ItinerarySegmentTableToolbar",
    props: "ItinerarySegmentTableToolbarProps",
    render: (probe) => (
      <ItinerarySegmentTable.Toolbar {...probe}>Probe</ItinerarySegmentTable.Toolbar>
    ),
  },
  {
    name: "ItineraryProfileBands",
    props: "ItineraryProfileBandsProps",
    render: (probe) => (
      <ItineraryProfile.Bands
        bands={[{ color: "#e9501e", from: 0, to: probeSeries.totalDistance / 2 }]}
        totalDistance={probeSeries.totalDistance}
        {...probe}
      />
    ),
  },
  {
    name: "ItineraryProfileChart",
    props: "ItineraryProfileChartProps",
    render: (probe) => (
      <ItineraryProfile.Chart
        activeIndex={null}
        curveColors={[]}
        disabled={false}
        domain={probeDomain}
        label="Probe"
        onScrub={() => undefined}
        points={probeSeries.points}
        range={probeRange}
        totalDistance={probeSeries.totalDistance}
        valueText="Probe"
        {...probe}
      />
    ),
  },
  {
    name: "ItineraryProfileDropLines",
    props: "ItineraryProfileDropLinesProps",
    render: (probe) => <ItineraryProfile.DropLines dividers={probePlaced.dividers} {...probe} />,
  },
  {
    name: "ItineraryProfileNavigator",
    props: "ItineraryProfileNavigatorProps",
    render: (probe) => (
      <ItineraryProfile.Navigator
        curveColors={[]}
        disabled={false}
        domain={probeDomain}
        onRangeChange={() => undefined}
        range={probeRange}
        series={probeSeries}
        units={probeUnits}
        {...probe}
      />
    ),
  },
  {
    name: "ItineraryWaypointTable",
    props: "ItineraryWaypointTableProps",
    render: (probe) => <ItineraryWaypointTable waypoints={PROBE_WAYPOINTS} {...probe} />,
  },
  {
    name: "ItineraryWaypointTableRow",
    node: ".mtya-table-row",
    props: "ItineraryWaypointTableRowProps",
    // Rendered inside a `<table>` for the reason the segment row is: a `<tr>` in a `<div>` is
    // markup React warns about on `console.error` and no engine keeps.
    render: (probe) => (
      <table>
        <tbody>
          <ItineraryWaypointTable.Row
            area=""
            columns={["waypoint"]}
            disabled={false}
            hovered={false}
            polyline=""
            row={PROBE_WAYPOINT_ROWS[0] as ItineraryWaypointRow}
            totalDistance={probeSeries.totalDistance}
            units={probeUnits}
            {...probe}
          />
        </tbody>
      </table>
    ),
  },
  {
    name: "ItineraryWaypointTableToolbar",
    props: "ItineraryWaypointTableToolbarProps",
    // Given a filter to draw, because the row renders nothing without one: an empty container
    // would make both probes below assert against markup the component never produces.
    render: (probe) => (
      <ItineraryWaypointTable.Toolbar available={["water"]} onSelect={() => undefined} {...probe} />
    ),
  },
  {
    name: "ItineraryProfileAmenities",
    props: "ItineraryProfileAmenitiesProps",
    render: (probe) => <ItineraryProfile.Amenities waypoints={probePlaced.pins} {...probe} />,
  },
  {
    name: "ItineraryProfileCutoffs",
    props: "ItineraryProfileCutoffsProps",
    // The formatter is not decoration: a cut-off is an instant, and without one this element
    // draws nothing at all, so the probe would assert against an empty render.
    render: (probe) => (
      <ItineraryProfile.Cutoffs
        cutoffs={probePlaced.cutoffs}
        formatCutoffAt={() => "21:30"}
        {...probe}
      />
    ),
  },
  {
    name: "ItineraryProfileSections",
    props: "ItineraryProfileSectionsProps",
    render: (probe) => (
      <ItineraryProfile.Sections
        range={probeRange}
        rows={PROBE_ROWS}
        stats={["distance", "ascent"]}
        totalDistance={probeSeries.totalDistance}
        units={probeUnits}
        {...probe}
      />
    ),
  },
  {
    name: "ItineraryProfileStats",
    props: "ItineraryProfileStatsProps",
    render: (probe) => (
      <ItineraryProfile.Stats
        characteristics={probeCharacteristics}
        cursor={null}
        cursorGrade={null}
        stats={["distance", "ascent"]}
        units={probeUnits}
        {...probe}
      />
    ),
  },
  {
    name: "ItineraryProfileTooltip",
    props: "ItineraryProfileTooltipProps",
    render: (probe) => (
      <ItineraryProfile.Tooltip
        classification={null}
        cumulative={probeCumulative}
        domain={probeDomain}
        grade={4}
        placement="top"
        // oxlint-disable-next-line typescript/no-non-null-assertion -- the fixture itinerary yields four samples.
        point={probeSeries.points[1]!}
        range={probeRange}
        series={probeSeries}
        stats={["distance", "elevation"]}
        units={probeUnits}
        {...probe}
      />
    ),
  },
  {
    name: "ItineraryProfileWaypoints",
    props: "ItineraryProfileWaypointsProps",
    render: (probe) => (
      <ItineraryProfile.Waypoints disabled={false} waypoints={probePlaced.pins} {...probe} />
    ),
  },
  {
    // The enriched probe place, so the card draws a body rather than its empty state. The
    // empty state renders two of its own words and none of the section labels, which would make
    // the strings probe below assert against a card that is deliberately almost blank.
    name: "WaypointCard",
    props: "WaypointCardProps",
    render: (probe) => <WaypointCard waypoint={PROBE_WAYPOINTS[0] as Waypoint} {...probe} />,
  },
  {
    name: "ItineraryProfileXAxis",
    props: "ItineraryProfileXAxisProps",
    render: (probe) => (
      <ItineraryProfile.XAxis
        dividers={probePlaced.dividers}
        options={{}}
        range={probeRange}
        totalDistance={probeSeries.totalDistance}
        units={probeUnits}
        {...probe}
      />
    ),
  },
];

/** One member of a props interface, as the compiler reads it. */
interface PropMember {
  /** Whether the member carries a question mark. */
  readonly optional: boolean;
  /** Whether the member is declared `readonly`. */
  readonly readonly: boolean;
  /**
   * The member's type: each arm of a union, sorted, with the white space squeezed out of an arm
   * that spans lines. A type that is no union is one arm.
   */
  readonly type: readonly string[];
}

/**
 * The members an interface declares in its own body, by name, or null when the module declares
 * no interface under that name.
 *
 * Read off the compiler's nodes: the question mark is a token and the type is a node, so the
 * member reads the same on one line or three, with its arms in either order, and a doc comment
 * that writes a member out is not one.
 */
const propsIn = (source: ts.SourceFile, name: string): ReadonlyMap<string, PropMember> | null => {
  const declaration = source.statements.find(
    (statement): statement is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(statement) && statement.name.text === name,
  );
  if (declaration === undefined) {
    return null;
  }

  const arms = (type: ts.TypeNode | undefined): string[] => {
    let node = type;
    while (node !== undefined && ts.isParenthesizedTypeNode(node)) {
      node = node.type;
    }
    if (node === undefined) {
      return [];
    }

    return ts.isUnionTypeNode(node)
      ? node.types.flatMap(arms).sort()
      : [codeOf(source, node).replace(/\s+/g, "")];
  };

  return new Map(
    declaration.members.flatMap((member) =>
      ts.isPropertySignature(member) &&
      (ts.isIdentifier(member.name) || ts.isStringLiteralLike(member.name))
        ? [
            [
              member.name.text,
              {
                optional: member.questionToken !== undefined,
                readonly: (member.modifiers ?? []).some(
                  (modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword,
                ),
                type: arms(member.type),
              },
            ] as const,
          ]
        : [],
    ),
  );
};

/** The members of the props interface some module of the package declares under a name. */
const propsOf = (name: string): ReadonlyMap<string, PropMember> | null => {
  for (const file of files) {
    const source = parsed(file);
    const members = propsIn(source, name);
    if (members !== null) {
      // An interface that extends one of the package's own is read with what it inherits, as a
      // consumer's checker reads it: `EditorMapViewProps` declares nothing of its own.
      const inherited = source.statements
        .filter(
          (statement): statement is ts.InterfaceDeclaration =>
            ts.isInterfaceDeclaration(statement) && statement.name.text === name,
        )
        .flatMap((declaration) => declaration.heritageClauses ?? [])
        .flatMap((clause) => clause.types)
        .flatMap((parent) =>
          ts.isIdentifier(parent.expression) ? [...(propsOf(parent.expression.text) ?? [])] : [],
        );

      return new Map([...inherited, ...members]);
    }
  }

  return null;
};

/**
 * Whether a module declares an optional, read-only `strings` member typed by its own scope:
 * `ScopedElementStrings<(typeof SECTIONS)[number]>`, written on the member or behind an alias the
 * module declares for it.
 */
const declaresScopedStrings = (source: ts.SourceFile): boolean => {
  const isScope = (type: ts.TypeNode): boolean =>
    codeOf(source, type).replace(/\s+/g, "") === "ScopedElementStrings<(typeofSECTIONS)[number]>";
  const aliases = new Set(
    source.statements.flatMap((statement) =>
      ts.isTypeAliasDeclaration(statement) && isScope(statement.type) ? [statement.name.text] : [],
    ),
  );
  const names = (type: ts.TypeNode): boolean =>
    ts.isUnionTypeNode(type)
      ? type.types.some(names)
      : isScope(type) ||
        (ts.isTypeReferenceNode(type) &&
          ts.isIdentifier(type.typeName) &&
          aliases.has(type.typeName.text));
  let found = false;

  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertySignature(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "strings" &&
      node.questionToken !== undefined &&
      (node.modifiers ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword) &&
      node.type !== undefined &&
      names(node.type)
    ) {
      found = true;
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

const PROBE_CLASS = "probe-class";
const probeProps: Probe = { className: PROBE_CLASS, style: { zIndex: 4242 } };

const classesOf = (node: Element | null): string[] =>
  (node?.getAttribute("class") ?? "").split(/\s+/).filter((name) => name.length > 0);

/** Renders inside a provider and settles the manifest read the layers hook starts. */
const mount = async (node: ReactElement) => {
  const view = render(<MountayaElementsProvider map={fakeMap()}>{node}</MountayaElementsProvider>);
  await act(async () => {
    await Promise.resolve();
  });

  return view;
};

afterEach(cleanup);

/** The suffixes a hook's argument and return types may carry, and no other. */
const HOOK_TYPE_SUFFIXES = ["Options", "Result"] as const;

/**
 * The allowed suffixes and the spellings they replace, `Input` and `Value`, so a reverted
 * spelling is caught rather than skipped.
 */
const hookTypeSuffixPattern = /(Options|Result|Input|Value)$/;

/**
 * The name a hook module's argument and return types must carry, from the module's own name.
 *
 * `useProfileRange.ts` publishes `UseProfileRangeOptions` and `UseProfileRangeResult`: the
 * hook's own name, capitalized, with one of the allowed suffixes. Reading the FILENAME rather
 * than the exported hook is deliberate: a module that renamed its hook and left its types behind
 * is exactly the drift this catches, and a rule anchored on the hook would follow the rename.
 */
const expectedHookTypeNames = (file: string): string[] => {
  const hook = (file.split("/").at(-1) ?? "").replace(/\.tsx?$/, "");

  return HOOK_TYPE_SUFFIXES.map((suffix) => `Use${hook.slice(3)}${suffix}`);
};

describe("the hooks the root publishes", () => {
  test("hold no timing helper: the search's typing pause is SearchEngine's", () => {
    // A debounce published here would be a second home for a pause `@mountaya/elements/search`
    // already owns, and a utility no element of this package reads.
    const timing = Object.keys(elements).filter((name) => /debounce|throttle/i.test(name));

    expect(timing).toEqual([]);
  });
});

describe("hook argument and return type names", () => {
  test("spell every one Use<Hook>Options or Use<Hook>Result", () => {
    // TanStack Query's own vocabulary, which both packages already re-export and every consumer
    // of them already knows. The alternative is three conventions in one barrel (`Options`
    // beside `Input`, `Result` beside `Value`, some `Use`-prefixed and some bare), which reads
    // as three different kinds of thing and is one kind.
    //
    // Nothing else in the toolchain can see this. `tsc` is satisfied by any spelling, the
    // README generator prints whatever the barrel exports, and a reviewer comparing two
    // packages' hooks is comparing files that are never open at the same time.
    const wrong: string[] = [];
    let checked = 0;

    for (const file of files) {
      if (!/\/use[A-Z]\w*\.tsx?$/.test(file)) {
        continue;
      }

      const allowed = expectedHookTypeNames(file);

      for (const statement of parsed(file).statements) {
        if (
          !(ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) ||
          !(statement.modifiers ?? []).some(
            (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
          )
        ) {
          continue;
        }

        const name = statement.name.text;
        if (!hookTypeSuffixPattern.test(name)) {
          continue;
        }

        checked += 1;

        if (!allowed.includes(name)) {
          wrong.push(
            `${name} in ${file.split("/").slice(-2).join("/")}: expected one of ${allowed.join(", ")}`,
          );
        }
      }
    }

    // This package's tree alone.
    //
    // The convention is one convention across both React packages, and enforcing it by walking
    // `../../client-react/src` from here is the shape to avoid: the arrow points at a package
    // this one does not depend on, the failure names a file in another package's directory, and
    // the rule is invisible to anyone reading the package it governs. `@mountaya/client-react`
    // states it over its own tree, in its own `apiShape.test.tsx`, and this one covers this one.
    //
    // The honesty half: a walk that matched no hook module would report a clean sweep of
    // nothing. It is a control against a broken walk, not a ratchet on how many hooks exist, so
    // it tracks what this tree actually holds rather than pinning a number nobody would revisit.
    expect(checked).toBeGreaterThan(10);
    expect(wrong).toEqual([]);
  });

  test("rejects the spellings this convention replaced", () => {
    // The predicate's own control. `Input` and `Value` are in the suffix pattern precisely so
    // that reintroducing one is a failure and not a file the scan skips.
    expect(hookTypeSuffixPattern.test("UseSearchInput")).toBe(true);
    expect(hookTypeSuffixPattern.test("SegmentRowOptions")).toBe(true);
    expect(hookTypeSuffixPattern.test("NavigationSeam")).toBe(false);

    expect(expectedHookTypeNames("/x/src/headless/useSegmentRow.ts")).toEqual([
      "UseSegmentRowOptions",
      "UseSegmentRowResult",
    ]);
  });
});

/** A thing React can render: a plain function, or one of React's wrapper objects. */
const isComponent = (value: unknown): boolean =>
  typeof value === "function" ||
  (typeof value === "object" && value !== null && "$$typeof" in value);

/** The name a part's own declaration carries, which is what its props type is named after. */
const declaredNameOf = (part: unknown): string => {
  const fn = part as { name?: string; displayName?: string; type?: { name?: string } };

  return fn.displayName ?? fn.type?.name ?? fn.name ?? "";
};

/**
 * Every rendering component the package publishes, by the name it is declared under.
 *
 * Two ways to be published, and the second is why this is a function rather than a filter. A
 * component exported from the barrel is one. A component attached to another as a PROPERTY
 * (`ItineraryProfile.Chart`, `ItinerarySegmentTable.Row`) is the other, and it is invisible to
 * the barrel scan: an attached part is not an export, so a scan of the barrels alone would let
 * the whole compound convention past this gate, silently.
 *
 * A part that is ALSO exported flat is counted once, under its flat name. `MapControls.Zoom` and
 * `ZoomControl` are the same object, and listing it twice would demand two identical probes.
 *
 * The providers are excluded by name, and they are the only exclusions. A provider renders a
 * context and no host element, so it has no DOM node for a `className` to land on and no
 * styling contract to hold: asking it for one would mean adding a wrapper `<div>` purely to
 * satisfy a gate, which is the layout decision this whole family refuses to make for a host.
 * Named rather than detected, because "returns no host element" is not something a probe can
 * establish from the outside: a component that renders nothing under one set of props may
 * render plenty under another.
 */
const providers = new Set(["ElementStringsScope", "MountayaElementsProvider"]);

const publishedComponents = (): string[] => {
  const flat = new Map<unknown, string>();
  const names = new Set<string>();

  for (const [name, value] of [
    ...Object.entries(elements),
    ...Object.entries(editorEntry),
    ...Object.entries(elementsEntry),
    ...Object.entries(headlessEntry),
  ]) {
    // `isComponent`, not `typeof value === "function"`. A memoized component is an OBJECT
    // (`memo()` returns `{ $$typeof, type }`), so a function test drops one the moment somebody
    // wraps it, which is the day the memo policy asks them to. The component disappears from
    // this list, its row in SUBJECTS becomes an over-coverage failure, and the natural fix is
    // to delete the row: the styling contract of a published component would be given up as
    // collateral for a performance change.
    if (!isComponent(value) || !/^[A-Z]/.test(name) || providers.has(name)) {
      continue;
    }

    flat.set(value, name);
    names.add(name);
  }

  for (const value of [...flat.keys()]) {
    for (const [part, child] of Object.entries(value as Record<string, unknown>)) {
      if (!/^[A-Z]/.test(part) || !isComponent(child) || flat.has(child)) {
        continue;
      }

      names.add(declaredNameOf(child));
    }
  }

  return [...names].sort();
};

describe("className and style", () => {
  test("a props declaration is read through the compiler, however a member is spelled", () => {
    const source = ts.createSourceFile(
      "Probe.tsx",
      [
        "/**",
        " * What the probe takes. A sentence here may write `readonly strings?: Words;` out.",
        " */",
        "export interface ProbeProps",
        '  extends Omit<Base, "id"> {',
        "  /** The class a consumer adds: `readonly ghost?: string;` is prose. */",
        "  readonly className?:",
        "    | undefined",
        "    | string;",
        "  readonly style?: (ElementStyle) | undefined; // a trailing word",
        "  onClose: () => void;",
        "}",
      ].join("\n"),
      ts.ScriptTarget.ESNext,
      true,
    );

    expect(propsIn(source, "ProbeProps")).toEqual(
      new Map([
        ["className", { optional: true, readonly: true, type: ["string", "undefined"] }],
        ["style", { optional: true, readonly: true, type: ["ElementStyle", "undefined"] }],
        ["onClose", { optional: false, readonly: false, type: ["()=>void"] }],
      ]),
    );
    expect(propsIn(source, "AbsentProps")).toBeNull();
  });

  test("reads every entry point the manifest publishes", () => {
    // The gate over the gate: every code entry of `exports` has its namespace read below. An
    // entry point outside this suite publishes rendering components nobody holds to the styling
    // contract, and `<EditorMapView>` was such a component, declaring neither `className` nor
    // `style` with nothing to say so.
    //
    // The namespaces have to be STATIC imports (a module namespace object is not something a
    // test can build from a string at runtime without a dynamic import per entry), so what is
    // derived is the REQUIREMENT rather than the list. An entry point added to `exports` fails
    // here until somebody adds its namespace above, which is the failure this file wants: loud,
    // on the day the entry ships, and naming the entry.
    // `./package.json` and `./styles.css` are assets rather than code entries: neither resolves
    // to a module namespace, and a stylesheet has no components to style.
    const entries = Object.keys(manifest.exports)
      .filter((subpath) => !/\.(?:json|css)$/.test(subpath))
      .sort();

    expect(entries).toEqual([".", "./editor", "./elements", "./headless"]);
  });

  test("the subject list covers every rendering component the package publishes", () => {
    // Read off the barrels rather than maintained beside them. A component added and exported
    // without a row here fails on the day it ships, which is the only day the omission is
    // cheap to fix.
    const published = publishedComponents();

    expect(published.length).toBeGreaterThan(10);
    // The `./editor` half of the walk, named so a namespace dropped from
    // `publishedComponents` fails here rather than quietly shrinking the subject list to
    // match itself.
    expect(published).toContain("EditorMapView");
    // The honesty half of the compound walk: if the property scan found nothing, this list
    // would be the plain barrel again and would still pass.
    expect(published).toContain("ItineraryProfileChart");
    expect(published).toContain("ItinerarySegmentTableRow");
    expect(SUBJECTS.map((subject) => subject.name).sort()).toEqual(published);
  });

  test.each(SUBJECTS.map((subject) => [subject.name, subject] as const))(
    "%s declares both, as optional props",
    (_name, subject) => {
      const members = propsOf(subject.props);

      // The honesty half: a declaration the reader failed to find would make both comparisons
      // below run against nothing and fail for the wrong reason.
      expect(members, subject.props).not.toBeNull();
      expect(members?.get("className"), subject.props).toEqual({
        optional: true,
        readonly: true,
        type: ["string", "undefined"],
      });
      expect(members?.get("style"), subject.props).toEqual({
        optional: true,
        readonly: true,
        type: ["ElementStyle", "undefined"],
      });
    },
  );

  test.each(SUBJECTS.map((subject) => [subject.name, subject] as const))(
    "%s forwards both to its outermost node, keeping the classes it already had",
    async (_name, subject) => {
      const bare = await mount(subject.render({}));
      const base = classesOf(outermost(bare.container, subject));
      cleanup();

      const probed = await mount(subject.render(probeProps));
      const node = outermost(probed.container, subject);

      expect(node, subject.name).not.toBeNull();
      expect(classesOf(node), subject.name).toContain(PROBE_CLASS);

      // Merged, not replaced. Replacing is the failure that renders: the element loses its
      // own paint and the consumer's rule lands on something that no longer looks like a
      // control at all.
      for (const name of base) {
        expect(classesOf(node), `${subject.name} dropped ${name}`).toContain(name);
      }

      const style = node?.getAttribute("style") ?? "";
      expect(style, subject.name).toContain("z-index");
      expect(style, subject.name).toContain("4242");
    },
  );

  test("a provider-level token reaches every root that declares a token block", async () => {
    // The seam `tokens` on `MountayaElementsProvider` exists for, asserted where it has to
    // hold: it themes these surfaces ONCE. An element root ASSIGNS its own `--mtya-*` block
    // rather than inheriting one (deliberately, so a published package never writes to `:root`),
    // so a declaration on an ancestor is shadowed, and without the seam the only route is a
    // `style` prop on every element one at a time.
    //
    // The roots are read off the sheet, the set `elementTokens.test.ts` reads: every class that
    // alone is the subject of a token block. Each published component whose outermost element
    // carries one is held to the seam, so a second component on one root's class is held too,
    // and a root the sheet declares that no subject renders fails here by name.
    const sheet = readFileSync(join(SRC, "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const roots = new Set(
      [...sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)].flatMap(
        ([, selector = "", declarations = ""]) => {
          const root = /^\.(mtya-[\w-]+)$/.exec(selector.trim())?.[1];

          return root !== undefined && /--mtya-[a-z0-9-]+\s*:/.test(declarations) ? [root] : [];
        },
      ),
    );
    const rendered = new Set<string>();
    const unreached: string[] = [];

    for (const subject of SUBJECTS) {
      const view = render(
        <MountayaElementsProvider map={fakeMap()} tokens={{ "--mtya-accent": "#e9501e" }}>
          {subject.render({})}
        </MountayaElementsProvider>,
      );
      await act(async () => {
        await Promise.resolve();
      });

      const node = outermost(view.container, subject);
      const own = classesOf(node).filter((name) => roots.has(name));

      if (own.length > 0) {
        for (const name of own) {
          rendered.add(name);
        }

        if (!(node?.getAttribute("style") ?? "").includes("--mtya-accent: #e9501e")) {
          unreached.push(subject.name);
        }
      }

      cleanup();
    }

    expect(roots.size).toBeGreaterThanOrEqual(4);
    expect([...roots].filter((root) => !rendered.has(root))).toEqual([]);
    expect(unreached, "these roots did not receive the provider's tokens").toEqual([]);
  });

  /**
   * The classes the sheet assigns a `--mtya-*` block on, in its light scheme: each element root's
   * own, and the classes a control, a panel or a part is given its block by when no root stands
   * above it. Read from the sheet, so a class joins the rule below by being written there.
   */
  const tokenRootClasses = (): ReadonlySet<string> => {
    const sheet = readFileSync(join(SRC, "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const classes = new Set<string>();

    for (const [, selector = "", declarations = ""] of sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!/--mtya-[a-z0-9-]+\s*:/.test(declarations) || selector.includes("color-scheme")) {
        continue;
      }

      // The subject of the rule: what stands before `:not(`, which only says where it is not.
      for (const [, name = ""] of (selector.split(":not(")[0] ?? "").matchAll(/\.(mtya-[\w-]+)/g)) {
        classes.add(name);
      }
    }

    return classes;
  };

  test("every component that paints from the sheet has a token block when mounted on its own", async () => {
    // A `var()` whose property nothing declares drops its whole declaration: a control mounted
    // beside the map, a panel in a drawer and a profile part in a layout of the host's own then
    // lose their size, their background and their tooltip colours, with nothing thrown. So each
    // published component's outermost element carries a class the sheet assigns a block on,
    // whether or not an element root stands above it.
    const roots = tokenRootClasses();
    const untokened: string[] = [];
    let painted = 0;

    for (const subject of SUBJECTS) {
      const view = await mount(subject.render({}));
      const node = outermost(view.container, subject);
      const classes = classesOf(node).filter((name) => name.startsWith("mtya-"));

      // A subject that needs scaffolding is a part of a root, drawn inside it by its own probe.
      const inside =
        subject.node !== undefined &&
        [...roots].some((root) => node?.closest(`.${root}`) !== null && node !== null);

      if (classes.length > 0) {
        painted += 1;

        if (!inside && !classes.some((name) => roots.has(name))) {
          untokened.push(`${subject.name} (${classes.join(" ")})`);
        }
      }

      cleanup();
    }

    expect(painted).toBeGreaterThan(20);
    expect(untokened).toEqual([]);
  });

  test("a provider-level token reaches a control, a panel or a part mounted outside its root", async () => {
    // The roots' seam, held for the rest of the family. A control beside the map, a panel in a
    // drawer and a profile part in a layout of the host's own each assign themselves the
    // sheet's block, which shadows whatever an ancestor declares. So the outermost element of
    // the family merges the provider's tokens as a root does, and a host that themes once on
    // the provider themes a standalone control with it.
    const classes = tokenRootClasses();
    const unreached: string[] = [];
    let standalone = 0;

    for (const subject of SUBJECTS) {
      const view = render(
        <MountayaElementsProvider map={fakeMap()} tokens={{ "--mtya-accent": "#e9501e" }}>
          {subject.render({})}
        </MountayaElementsProvider>,
      );
      await act(async () => {
        await Promise.resolve();
      });

      const node = outermost(view.container, subject);
      const blocked = classesOf(node).some((name) => classes.has(name));
      // A subject that needs scaffolding is drawn inside a root by its own probe, and reads
      // that root's tokens.
      const inside =
        subject.node !== undefined &&
        [...classes].some((name) => node?.parentElement?.closest(`.${name}`) != null);

      if (blocked && !inside) {
        standalone += 1;

        if (!(node?.getAttribute("style") ?? "").includes("--mtya-accent: #e9501e")) {
          unreached.push(subject.name);
        }
      }

      cleanup();
    }

    expect(standalone).toBeGreaterThan(20);
    expect(unreached, "these components did not receive the provider's tokens").toEqual([]);
  });

  test("a token the provider sets is written once, on the outermost element of the family", async () => {
    // An element inside a root, or inside another of the family, reads the block of the one
    // above it. Written again one level down, the provider's value would shadow a token the
    // host set on the outer element's own `style`.
    const view = render(
      <MountayaElementsProvider map={fakeMap()} tokens={{ "--mtya-accent": "#e9501e" }}>
        <MapControls style={{ "--mtya-accent": "#1c7ed6" }} />
        <GeolocateControl style={{ "--mtya-accent": "#2f9e44" }} />
      </MountayaElementsProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const carriers = [...view.container.querySelectorAll("[style]")].filter((element) =>
      (element.getAttribute("style") ?? "").includes("--mtya-accent"),
    );

    expect(carriers.map((element) => element.getAttribute("style"))).toEqual([
      expect.stringContaining("--mtya-accent: #1c7ed6"),
      expect.stringContaining("--mtya-accent: #2f9e44"),
    ]);
    expect(view.container.innerHTML).not.toContain("#e9501e");
    cleanup();

    // And for every published component: whatever it draws inside itself, the token is on one
    // element, the outermost. A part that wrote it again would be read here by name.
    const repeated: string[] = [];
    let carried = 0;

    for (const subject of SUBJECTS) {
      const mounted = render(
        <MountayaElementsProvider map={fakeMap()} tokens={{ "--mtya-accent": "#e9501e" }}>
          {subject.render({})}
        </MountayaElementsProvider>,
      );
      await act(async () => {
        await Promise.resolve();
      });

      const writers = [...mounted.container.querySelectorAll("[style]")].filter((element) =>
        (element.getAttribute("style") ?? "").includes("--mtya-accent"),
      );
      if (writers.length > 0) {
        carried += 1;
      }
      if (writers.length > 1) {
        repeated.push(`${subject.name} (${writers.length})`);
      }

      cleanup();
    }

    expect(carried).toBeGreaterThan(20);
    expect(repeated, "these components wrote the provider's token more than once").toEqual([]);
  });

  test("a per-element style still outranks a provider-level token", async () => {
    // The ORDER, which is the half a spread gets wrong silently: `{ ...style, ...tokens }` reads
    // identically and makes the tree-wide setting beat the specific one, the opposite of every
    // other cascade a consumer knows.
    const view = render(
      <MountayaElementsProvider map={fakeMap()} tokens={{ "--mtya-accent": "#e9501e" }}>
        <MapControls style={{ "--mtya-accent": "#1c7ed6" }} />
      </MountayaElementsProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const style = view.container.querySelector(".mtya-controls")?.getAttribute("style") ?? "";

    expect(style).toContain("--mtya-accent: #1c7ed6");
    expect(style).not.toContain("#e9501e");
  });

  test("the merge assertion above is not vacuous", async () => {
    // Most of these components paint themselves through an `mtya-*` class, so most of them
    // have something to lose. A run where none did would make the loop above assert nothing.
    const painted: string[] = [];

    for (const subject of SUBJECTS) {
      const view = await mount(subject.render({}));
      if (classesOf(outermost(view.container, subject)).some((name) => name.startsWith("mtya-"))) {
        painted.push(subject.name);
      }

      cleanup();
    }

    expect(painted.length).toBeGreaterThan(10);
  });
});

/**
 * The words a consumer overrides on ONE element, held to the three things that can go wrong.
 *
 * The prop can be missing: an element that renders copy and offers no way to change it sends
 * the consumer to the provider, which is the wrong answer for a page they do not own the root
 * of. It can be declared and unwired, which is the quietest failure in this package: the
 * override type-checks, the editor offers the keys, and the element renders exactly what it
 * rendered before. And its SCOPE can drift from what the element actually renders: a section
 * named in the type but never read is an override that compiles and does nothing, and one read
 * but not named is a key the consumer is refused for no reason.
 *
 * The compiler holds one direction already: `useMountayaScopedStrings` returns a `Pick`, so an
 * element cannot read a section it did not scope. Everything below holds the other three.
 */
const PROBE_WORD = "«probe»";

/**
 * Every leaf of a bundle, replaced by one recognisable word.
 *
 * Derived from the shipped copy rather than written out, because a hand-kept probe covers the
 * keys its author thought of and an element renders whichever key its props selected: the
 * computed-access parts here index `profile[cell.key]`, so the key a bare render reaches is
 * decided by a default two modules away.
 *
 * The leaf KINDS are preserved. A formatter replaced by a string is not an override, it is a
 * crash during render; a list replaced by a string renders one character per row.
 */
const probeLeaves = <T extends object>(section: T): PartialDeep<T> => {
  const probed: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(section)) {
    probed[key] =
      typeof value === "function"
        ? () => PROBE_WORD
        : Array.isArray(value)
          ? value.map(() => PROBE_WORD)
          : typeof value === "object" && value !== null
            ? probeLeaves(value)
            : PROBE_WORD;
  }

  // The one assertion in this file. A deep map over a type's leaves cannot be written so that
  // the compiler follows it, and the alternative (a literal bundle kept by hand) is the thing
  // this derivation exists to avoid.
  return probed as PartialDeep<T>;
};

const probeStrings: PartialElementsStrings = probeLeaves(elementsStrings.en);

/** The scope each source file declares, by the tuple its components resolve through. */
const scopes = new Map<string, readonly string[]>(
  files.flatMap((file) => {
    const tuple = /^const SECTIONS = \[([^\]]*)\] as const;$/m.exec(withoutComments(file));

    return tuple === null
      ? []
      : [[file, [...(tuple[1] ?? "").matchAll(/"(\w+)"/g)].flatMap((match) => match[1] ?? [])]];
  }),
);

/**
 * The sections a file reads ITSELF, as it resolves them.
 *
 * Two shapes, because there are two. A component destructures the sections it renders, and the
 * keys it names are what it reads. A HOOK binds the whole `Pick` and hands it on (the card's
 * derivation passes its copy wholesale into the portable rules that assemble the rows), so a
 * key-by-key scan would report a scope nothing reads and a file that legitimately reads all of
 * it as reading none. Binding the object IS reading the scope.
 */
const readsOf = (file: string): readonly string[] => {
  const source = withoutComments(file);

  if (/const \w+ = useMountayaScopedStrings\(SECTIONS, strings\);/.test(source)) {
    return scopes.get(file) ?? [];
  }

  return [
    ...new Set(
      [
        ...source.matchAll(/const \{([^}]*)\} = useMountayaScopedStrings\(SECTIONS, strings\);/g),
      ].flatMap((match) =>
        (match[1] ?? "").split(",").flatMap((part) => {
          const name = part.split(":")[0]?.trim() ?? "";

          return name === "" ? [] : [name];
        }),
      ),
    ),
  ];
};

/** Where each component is declared, so a mount can be followed to the scope it reaches. */
const declaredIn = new Map<string, string>(
  files.flatMap((file) =>
    [
      ...withoutComments(file).matchAll(/^export const (\w+) = (?:\(|memo\(|Object\.assign\()/gm),
    ].flatMap((match) => (match[1] === undefined ? [] : [[match[1], file] as const])),
  ),
);

/**
 * The components and hooks a module's code names in a way that reaches them: a JSX tag, a hook
 * call, and a component handed to `memo(`.
 */
const namesReachedBy = (source: string): readonly string[] =>
  [
    ...source.matchAll(/<([A-Z]\w*)[\s/>]/g),
    ...source.matchAll(/\b(use[A-Z]\w*)\(/g),
    ...source.matchAll(/\bmemo\(([A-Z]\w*)\)/g),
  ].flatMap((match) => match[1] ?? []);

/**
 * The scopes a file reaches by MOUNTING or by CALLING, through however many unscoped modules sit
 * between.
 *
 * One level is not enough: a composite reaches its amenity labels through a chart that renders
 * no copy of its own, and a rule that stopped at the first mount would let that scope go
 * unnamed, and it is the override a consumer writes on the element they can see.
 *
 * A HOOK counts the same as a mount, and for the same reason. `<WaypointCard>` renders the
 * service names its own `useWaypointCard` resolves, so the scope a consumer overrides on the
 * element has to include the hook's. A rule that followed only JSX would call that scope
 * unreached and demand it be narrowed, which would take the override away.
 */
const reachedScopes = (file: string, seen = new Set<string>()): readonly string[] => {
  const reached = namesReachedBy(withoutComments(file)).flatMap((name) => {
    const target = declaredIn.get(name);

    return target === undefined || target === file || seen.has(target) ? [] : [target];
  });

  return reached.flatMap((target) => {
    seen.add(target);
    const scope = scopes.get(target);

    return scope === undefined ? [...reachedScopes(target, seen)] : [...scope];
  });
};

/**
 * React's generated ids advance per render, so two markups are compared with them masked.
 * Without the mask, comparing a bare render against a probed one compares the RENDERS rather
 * than the prop sets, and every subject carrying a `useId` fails for a reason that is not the
 * one under test.
 */
const withoutGeneratedIds = (html: string): string => html.replaceAll(/_r_[0-9a-z]+_/g, "_r_");

/**
 * Subjects that read words and put none of them in the DOM on the props their row renders with.
 *
 * **Empty, and kept.** Every component that reads copy renders some of it on the props its row
 * supplies: a row given the props that make it draw is the better fix wherever it is available.
 * The list stays because the next component whose copy is only a tooltip or a refusal notice
 * needs somewhere to say so WITH the reason: "renders no copy" and "dropped the prop" look
 * identical from outside, and a gate with no exception mechanism gets relaxed instead of
 * annotated.
 */
const stringsNotInDom: Readonly<Record<string, string>> = {};

describe("per-element strings", () => {
  test("a part held behind a private memo alias is a part the module reaches", () => {
    // A module that keeps a part from re-rendering writes `const Held = memo(Part)` and mounts
    // `<Held />`. The tag names an alias no module declares, so a walk over tags alone loses
    // the part there, and with it the sections its scope names: the element's own scope then
    // reads as too wide, and narrowing it takes the override away from the consumer.
    const aliased = [
      'import { ItineraryProfileStats } from "./ItineraryProfileStats.js";',
      "const HeldStats = memo(ItineraryProfileStats);",
      "export const Composite = () => <HeldStats series={series} />;",
    ].join("\n");

    expect(namesReachedBy(aliased)).toContain("ItineraryProfileStats");
    // The control: the same module with the part mounted by name reaches it too.
    expect(namesReachedBy("export const Composite = () => <ItineraryProfileStats />;")).toContain(
      "ItineraryProfileStats",
    );
    // And a hook call still counts.
    expect(namesReachedBy("const card = useWaypointCard(options);")).toContain("useWaypointCard");
  });

  test("a component that renders words declares a scoped `strings` prop", () => {
    const declared = [...scopes.keys()].filter((file) => declaresScopedStrings(parsed(file)));

    // The honesty half: a scan that matched nothing would make the comparison below two empty
    // lists agreeing with each other.
    expect(scopes.size).toBeGreaterThan(10);
    expect(declared.sort()).toEqual([...scopes.keys()].sort());
  });

  test("nothing renders the provider's bundle directly", () => {
    // The prop only works because every rendering component resolves through the scoped hook.
    // One component reading the provider straight would render the application's words and
    // ignore its own `strings`, which is a bug no type can catch, because both are the same
    // bundle. The context module declares the hook, this module folds through it, and the
    // barrel republishes it for a consumer building their own surface.
    //
    // The provider's bundle has two readers. `useMountayaStrings` is the published one, for a
    // consumer's own surface, and no module here calls it. `useMountayaElementStrings` is the
    // one the fold reads through, which hands an element the bundle of its kind.
    const callersOf = (call: string): string[] =>
      files
        .filter((file) => withoutComments(file).includes(call))
        .map((file) => file.slice(SRC.length));

    expect(callersOf("useMountayaStrings()")).toEqual([]);
    // One caller, and it is the fold itself. The provider's module DECLARES the hook, which is
    // no call of it.
    expect(callersOf("useMountayaElementStrings(")).toEqual([
      "/hooks/useMountayaScopedStrings.tsx",
    ]);
  });

  test.each([...scopes.keys()].map((file) => [file.slice(SRC.length), file] as const))(
    "%s scopes exactly the sections it renders",
    (_name, file) => {
      const scope = scopes.get(file) ?? [];
      const reached = [...new Set([...readsOf(file), ...reachedScopes(file)])].sort();

      // Equality, not containment. A section scoped and never read offers the consumer a key
      // that does nothing. A section read and never scoped cannot happen (the hook returns a
      // `Pick`), but the mounted half can: a composite that grew a child with copy of its own
      // and did not widen its scope leaves that child unreachable from the element's prop.
      expect([...scope].sort(), file.slice(SRC.length)).toEqual(reached);
    },
  );

  test.each(SUBJECTS.map((subject) => [subject.name, subject] as const))(
    "%s puts its override in the DOM, or is listed with a reason",
    async (name, subject) => {
      if (!scopes.has(declaredIn.get(name) ?? "")) {
        // A component that reads no words must not offer an override that does nothing. Asserted
        // on the DECLARATION rather than by rendering one: these components spread their unknown
        // props onto a host element, so a probe handed to `<Glyph>` would come back as an
        // attribute and read as the override having arrived.
        expect(propsOf(subject.props)?.has("strings") ?? false, name).toBe(false);

        return;
      }

      const bare = await mount(subject.render({}));
      const before = withoutGeneratedIds(bare.container.innerHTML);
      cleanup();

      const probed = await mount(subject.render({ strings: probeStrings }));
      const reached = probed.container.innerHTML.includes(PROBE_WORD);

      // The override has to CHANGE something as well as appear: a component rendering the probe
      // word by coincidence is not a component that read the prop.
      expect(withoutGeneratedIds(probed.container.innerHTML) === before, name).toBe(!reached);

      if (name in stringsNotInDom) {
        expect(reached, `${name} is listed as drawing no copy, but the probe reached it`).toBe(
          false,
        );

        return;
      }

      expect(reached, `${name} declares \`strings\` and renders none of it`).toBe(true);
    },
  );

  test("every listed exception is a component that really does read words", () => {
    // An exception naming a component that does not read copy (a rename, a deletion) would
    // sit here forever excusing nothing.
    const reading = new Set(
      [...scopes.keys()].flatMap((file) =>
        [...declaredIn.entries()].flatMap(([name, target]) => (target === file ? [name] : [])),
      ),
    );

    for (const name of Object.keys(stringsNotInDom)) {
      expect(reading, name).toContain(name);
    }
  });

  test("no published props type names a design system", () => {
    // The rendering family brings none, and a prop that named one would make the choice a
    // consumer's problem, and a Flutter port's, which has no answer for it at all.
    const declarations = files.flatMap((file) =>
      declarationBodies(file).filter((body) =>
        /^(?:export\s+)?(?:interface|type)\s+\w+(?:Props|Strings)\b/.test(body),
      ),
    );

    expect(declarations.length).toBeGreaterThan(30);
    expect(declarations.filter((body) => body.includes("Mantine"))).toEqual([]);
  });
});
