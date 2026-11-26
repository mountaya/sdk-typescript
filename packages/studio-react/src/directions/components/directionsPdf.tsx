import {
  Circle,
  Document,
  Ellipse,
  G,
  Line,
  Page,
  Path,
  Polygon,
  Polyline,
  pdf,
  Rect,
  StyleSheet,
  Svg,
  Text,
  View,
} from "@react-pdf/renderer";
import type { ReactElement } from "react";

import {
  type GlyphElement,
  glyphPaint,
  type IconProvider,
  parseGlyph,
  type ShapePaint,
  type UiGlyph,
} from "@mountaya/elements/icons";
import type { ManeuverType } from "@mountaya/studio";
import { maneuverIcon } from "@mountaya/studio/strings";

/**
 * The printed turn-by-turn sheet, laid out with `@react-pdf/renderer`.
 *
 * The one module of this package that imports the PDF renderer, and the directions dialog reaches
 * it through `import()` alone, when a reader asks for the sheet: the renderer is the heaviest
 * library this package brings, and a studio whose reader never prints pays nothing for it.
 *
 * Every word on the sheet arrives already resolved and formatted in the reader's language and
 * units, so this module decides only where each one is drawn. Every glyph is drawn from the
 * host's icon sets, parsed and painted by the same rules a glyph on screen is
 * (`parseGlyph`, `glyphPaint`): a set the host licensed draws on paper as it does in the studio,
 * and a glyph the set does not carry is left out of the row rather than replaced.
 */

/**
 * DirectionsPdfStats is the metric strip drawn under a title: the already-formatted distance,
 * duration, total ascent and total descent. Each is captioned by a glyph and left out when empty,
 * as the elevation panel's characteristics row leaves out a metric it has no figure for.
 */
interface DirectionsPdfStats {
  readonly ascent: string;
  readonly descent: string;
  readonly distance: string;
  readonly duration: string;
}

/**
 * DirectionsPdfStep is one turn-by-turn row: its order, the maneuver type (for the glyph), the
 * localized instruction, the leg to the next maneuver, and the running distance and time at
 * which it happens.
 */
interface DirectionsPdfStep {
  readonly cumulative: string;
  readonly cumulativeTime: string;
  readonly id: string;
  readonly kind: "step";
  readonly leg: string;
  readonly number: number;
  readonly text: string;
  readonly type: ManeuverType;
}

/**
 * DirectionsPdfWaypoint is a place the route passes: the marker glyph it is drawn with, its name,
 * its coordinates, and the running distance and time at which the route is nearest it. It is
 * interleaved with the steps in travel order.
 */
interface DirectionsPdfWaypoint {
  readonly coordinates: string;
  readonly cumulative: string;
  readonly cumulativeTime: string;
  /** The marker set's glyph for the place, resolved against the set the sheet is drawn from. */
  readonly glyph: string;
  readonly id: string;
  readonly kind: "waypoint";
  readonly name: string;
}

/** DirectionsPdfEntry is a row of a segment: a maneuver step or a passed waypoint. */
export type DirectionsPdfEntry = DirectionsPdfStep | DirectionsPdfWaypoint;

/**
 * DirectionsPdfSection is one segment's block: its name, its metric strip, a stable id, and its
 * ordered entries (steps and waypoints interleaved by distance).
 */
export interface DirectionsPdfSection {
  readonly entries: readonly DirectionsPdfEntry[];
  readonly id: string;
  readonly name: string;
  readonly stats: DirectionsPdfStats;
}

/**
 * DirectionsPdfContent is the whole sheet: the itinerary's name, the localized subtitle, the
 * itinerary's total metric strip, and the sections of the segments it covers.
 */
export interface DirectionsPdfContent {
  readonly sections: readonly DirectionsPdfSection[];
  readonly stats: DirectionsPdfStats;
  readonly subtitle: string;
  readonly title: string;
}

/**
 * DirectionsPdfIcons is what the sheet draws its glyphs from: the host's marker set for the
 * places it passes, and its interface set for the metric captions.
 */
interface DirectionsPdfIcons {
  readonly markers: IconProvider;
  readonly ui: IconProvider;
}

/** The glyph each metric of a strip is captioned with, the ones the characteristics panel shows. */
const statGlyphs = {
  ascent: "ascent",
  descent: "descent",
  distance: "datum-distance",
  duration: "datum-duration",
} as const satisfies Record<keyof DirectionsPdfStats, UiGlyph>;

/** The ink every glyph and word of the sheet is drawn in, unless a row states its own. */
const INK = "#1a1a1a";

/**
 * The waypoint accent, the marker default, used for a waypoint row's glyph and name so a place
 * reads apart from the maneuvers around it.
 */
const WAYPOINT_INK = "#9c36b5";

/** The Mountaya brand blue, which the mark below is filled with. */
const BRAND_BLUE = "#0049E5";

/** The side of the square view box the maneuver arrows are drawn in. */
const MANEUVER_VIEW_BOX = "0 0 24 24";

/**
 * The Mountaya mark, as the two silhouettes of the studio header's artwork on its 314 by 378 view
 * box. The header's gradients, highlight and blur are left out, because the PDF renderer's SVG
 * draws none of them, and a flat brand-blue fill reads cleanly at a footer's size.
 */
const BRAND_MARK_PATHS = [
  "M157 0C243.709 0 314 70.2913 314 157C314 191.062 303.968 218.192 286.21 244.157L157.5 113L28.2529 244.703C10.2556 218.53 0 191.177 0 157C0 70.2913 70.2913 0 157 0Z",
  "M159.104 114.635L286.214 244.151C258.768 284.286 212.862 321.638 157 377.5C154.021 374.521 151.068 371.595 148.145 368.716C139.365 356.87 130 336.08 130 303.5C130 255 187 236.5 187 184.5C187 144.83 169.32 125.098 159.104 114.635Z",
];

/** The mark's width over its height, from its view box. */
const BRAND_MARK_ASPECT = 314 / 378;

const styles = StyleSheet.create({
  brand: { alignItems: "center", flexDirection: "row", gap: 5, marginBottom: 12 },
  brandWordmark: { color: INK, fontFamily: "Helvetica-Bold", fontSize: 13 },
  footer: {
    alignItems: "center",
    bottom: 22,
    color: "#8a8a8a",
    flexDirection: "row",
    fontSize: 8,
    justifyContent: "space-between",
    left: 48,
    position: "absolute",
    right: 48,
  },
  footerBrand: { alignItems: "center", flexDirection: "row", gap: 5 },
  footerWordmark: { color: INK, fontFamily: "Helvetica-Bold", fontSize: 9 },
  header: { borderBottomColor: "#e5e5e5", borderBottomWidth: 1, marginBottom: 14 },
  page: {
    color: INK,
    fontFamily: "Helvetica",
    fontSize: 10,
    paddingHorizontal: 48,
    paddingVertical: 44,
  },
  section: { marginBottom: 16 },
  sectionHead: {
    borderBottomColor: "#e5e5e5",
    borderBottomWidth: 1,
    marginBottom: 4,
    paddingBottom: 6,
  },
  sectionName: { fontFamily: "Helvetica-Bold", fontSize: 12 },
  stat: { alignItems: "center", flexDirection: "row", gap: 4 },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: 14, marginBottom: 12, marginTop: 6 },
  statValue: { color: "#333333", fontSize: 10 },
  step: {
    alignItems: "flex-start",
    borderBottomColor: "#f2f2f2",
    borderBottomWidth: 0.5,
    flexDirection: "row",
    paddingVertical: 5,
  },
  stepAt: { alignItems: "flex-end", minWidth: 66, paddingLeft: 8 },
  stepAtDistance: { color: "#18181b", fontFamily: "Helvetica-Bold", fontSize: 10 },
  stepAtTime: { color: "#6b7280", fontSize: 8.5, marginTop: 2 },
  stepIcon: { paddingTop: 1, width: 20 },
  stepLeg: { color: "#8a8a8a", fontSize: 8, marginTop: 1 },
  stepMain: { flex: 1, paddingHorizontal: 6 },
  stepNumber: { color: "#b0b0b0", fontSize: 9, paddingTop: 1, width: 16 },
  stepText: { fontSize: 10 },
  subtitle: { color: "#555555", fontSize: 11, marginTop: 4 },
  title: { fontFamily: "Helvetica-Bold", fontSize: 20 },
  waypoint: {
    alignItems: "center",
    backgroundColor: "#faf5ff",
    borderRadius: 3,
    flexDirection: "row",
    marginVertical: 1,
    paddingVertical: 4,
  },
  waypointCoords: { color: "#a678c0", fontSize: 8, marginTop: 1 },
  waypointName: { color: "#7d2ba8", fontFamily: "Helvetica-Bold", fontSize: 10 },
});

/**
 * pdfLineJoin reads a shape's join as the PDF renderer spells one. SVG 2's `arcs` and
 * `miter-clip` are both a miter that ends differently past its limit, and the renderer knows
 * neither, so each is drawn as the miter it extends.
 */
const pdfLineJoin = (join: ShapePaint["lineJoin"]): "bevel" | "miter" | "round" =>
  join === "arcs" || join === "miter-clip" ? "miter" : join;

/**
 * shapeElement draws one parsed shape of a glyph with the PDF renderer's primitive for its tag,
 * painted as `glyphPaint` answers for it, the current colour standing as `ink`. A shape missing
 * the geometry its tag needs draws nothing.
 */
const shapeElement = (
  shape: GlyphElement,
  paint: ShapePaint,
  ink: string,
  key: string,
): ReactElement | null => {
  const { attributes } = shape;
  const transform = attributes.transform;
  const presentation = {
    fill: paint.fill === "current" ? ink : "none",
    fillRule: paint.fillRule,
    stroke: paint.stroke === "current" ? ink : "none",
    strokeLinecap: paint.lineCap,
    strokeLinejoin: pdfLineJoin(paint.lineJoin),
    strokeWidth: paint.strokeWidth,
    ...(transform === undefined ? {} : { transform }),
  };

  switch (shape.tag) {
    case "circle":
      return attributes.r === undefined ? null : (
        <Circle
          {...presentation}
          cx={attributes.cx ?? 0}
          cy={attributes.cy ?? 0}
          key={key}
          r={attributes.r}
        />
      );
    case "ellipse":
      return attributes.rx === undefined || attributes.ry === undefined ? null : (
        <Ellipse
          {...presentation}
          cx={attributes.cx ?? 0}
          cy={attributes.cy ?? 0}
          key={key}
          rx={attributes.rx}
          ry={attributes.ry}
        />
      );
    case "line":
      return (
        <Line
          {...presentation}
          key={key}
          x1={attributes.x1 ?? 0}
          x2={attributes.x2 ?? 0}
          y1={attributes.y1 ?? 0}
          y2={attributes.y2 ?? 0}
        />
      );
    case "path":
      return attributes.d === undefined ? null : (
        <Path {...presentation} d={attributes.d} key={key} />
      );
    case "polygon":
      return attributes.points === undefined ? null : (
        <Polygon {...presentation} key={key} points={attributes.points} />
      );
    case "polyline":
      return attributes.points === undefined ? null : (
        <Polyline {...presentation} key={key} points={attributes.points} />
      );
    case "rect":
      return attributes.width === undefined || attributes.height === undefined ? null : (
        <Rect
          {...presentation}
          height={attributes.height}
          key={key}
          width={attributes.width}
          x={attributes.x ?? 0}
          y={attributes.y ?? 0}
          {...(attributes.rx === undefined ? {} : { rx: attributes.rx })}
          {...(attributes.ry === undefined ? {} : { ry: attributes.ry })}
        />
      );
    default:
      return null;
  }
};

/** KeyedShape is one shape of a glyph and the key it is drawn under. */
interface KeyedShape {
  readonly key: string;
  readonly shape: GlyphElement;
}

/**
 * keyedShapes keys each shape of a glyph by what it draws, counting a repeat, so a key is stable
 * across renders and never the shape's place in the list.
 */
const keyedShapes = (shapes: readonly GlyphElement[]): readonly KeyedShape[] => {
  const seen = new Map<string, number>();

  return shapes.map((shape) => {
    const drawn = `${shape.tag}:${JSON.stringify(shape.attributes)}`;
    const repeat = seen.get(drawn) ?? 0;
    seen.set(drawn, repeat + 1);

    return { key: `${drawn}#${repeat}`, shape };
  });
};

/** PdfGlyphProps name a glyph of a set, and the size and ink it is drawn at. */
interface PdfGlyphProps {
  readonly icons: IconProvider;
  readonly ink: string;
  readonly name: string;
  readonly size: number;
}

/**
 * PdfGlyph draws one glyph of a host's set on the set's own view box, or nothing where the set
 * does not carry it.
 */
const PdfGlyph = ({ icons, ink, name, size }: PdfGlyphProps) => {
  const shapes = parseGlyph(icons.markup(name) ?? "");
  if (shapes.length === 0) {
    return null;
  }

  return (
    <Svg height={size} viewBox={`0 0 ${icons.viewBox} ${icons.viewBox}`} width={size}>
      {keyedShapes(shapes).map(({ key, shape }) =>
        shapeElement(shape, glyphPaint(icons, shape), ink, key),
      )}
    </Svg>
  );
};

/**
 * PdfStat is one metric of a strip: a glyph captioning an already-formatted value. It draws
 * nothing for an empty value, so an absent metric drops out of the row.
 *
 * Named apart from this package's `Stat`, which is the same idea for another renderer: that one
 * draws Mantine into a page, this one draws the PDF renderer's primitives into a document, and
 * neither can stand in for the other.
 */
const PdfStat = ({
  glyph,
  icons,
  value,
}: {
  glyph: UiGlyph;
  icons: IconProvider;
  value: string;
}) =>
  value.length > 0 ? (
    <View style={styles.stat}>
      <PdfGlyph icons={icons} ink={INK} name={glyph} size={11} />
      <Text style={styles.statValue}>{value}</Text>
    </View>
  ) : null;

/** PdfStatsStrip lays the distance, duration, ascent and descent out in a row. */
const PdfStatsStrip = ({ icons, stats }: { icons: IconProvider; stats: DirectionsPdfStats }) => (
  <View style={styles.stats}>
    <PdfStat glyph={statGlyphs.distance} icons={icons} value={stats.distance} />
    <PdfStat glyph={statGlyphs.duration} icons={icons} value={stats.duration} />
    <PdfStat glyph={statGlyphs.ascent} icons={icons} value={stats.ascent} />
    <PdfStat glyph={statGlyphs.descent} icons={icons} value={stats.descent} />
  </View>
);

/**
 * PdfBrandMark draws the Mountaya mark at `height`, its width following the artwork's aspect, so
 * it reads larger in the header lockup and smaller in the footer.
 */
const PdfBrandMark = ({ height }: { height: number }) => (
  <Svg height={height} viewBox="0 0 314 378" width={height * BRAND_MARK_ASPECT}>
    {BRAND_MARK_PATHS.map((d) => (
      <Path d={d} fill={BRAND_BLUE} key={d} />
    ))}
  </Svg>
);

/**
 * PdfManeuver draws a maneuver's arrow, stroked and rotated about the box's centre to the
 * maneuver's direction, or the destination's flag.
 */
const PdfManeuver = ({ type }: { type: ManeuverType }) => {
  const glyph = maneuverIcon[type];

  return (
    <Svg height={14} viewBox={MANEUVER_VIEW_BOX} width={14}>
      <G {...(glyph.rotate === undefined ? {} : { transform: `rotate(${glyph.rotate}, 12, 12)` })}>
        {glyph.paths.map((d) => (
          <Path
            d={d}
            fill="none"
            key={d}
            stroke={INK}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
          />
        ))}
      </G>
    </Svg>
  );
};

/**
 * PdfStepRow draws one maneuver: its number, its arrow, its instruction with the leg to the next
 * one, and the running distance and time at which it happens.
 */
const PdfStepRow = ({ step }: { step: DirectionsPdfStep }) => (
  <View style={styles.step} wrap={false}>
    <Text style={styles.stepNumber}>{step.number}</Text>
    <View style={styles.stepIcon}>
      <PdfManeuver type={step.type} />
    </View>
    <View style={styles.stepMain}>
      <Text style={styles.stepText}>{step.text}</Text>
      {step.leg ? <Text style={styles.stepLeg}>{step.leg}</Text> : null}
    </View>
    <View style={styles.stepAt}>
      <Text style={styles.stepAtDistance}>{step.cumulative}</Text>
      {step.cumulativeTime ? <Text style={styles.stepAtTime}>{step.cumulativeTime}</Text> : null}
    </View>
  </View>
);

/**
 * PdfWaypointRow draws one passed place: its glyph and name in the waypoint accent on a tinted
 * band, with the running distance and time, so it reads apart from the maneuvers around it.
 */
const PdfWaypointRow = ({
  markers,
  waypoint,
}: {
  markers: IconProvider;
  waypoint: DirectionsPdfWaypoint;
}) => (
  <View style={styles.waypoint} wrap={false}>
    <View style={styles.stepNumber} />
    <View style={styles.stepIcon}>
      <PdfGlyph icons={markers} ink={WAYPOINT_INK} name={waypoint.glyph} size={14} />
    </View>
    <View style={styles.stepMain}>
      <Text style={styles.waypointName}>{waypoint.name}</Text>
      {waypoint.coordinates ? (
        <Text style={styles.waypointCoords}>{waypoint.coordinates}</Text>
      ) : null}
    </View>
    <View style={styles.stepAt}>
      <Text style={styles.stepAtDistance}>{waypoint.cumulative}</Text>
      {waypoint.cumulativeTime ? (
        <Text style={styles.stepAtTime}>{waypoint.cumulativeTime}</Text>
      ) : null}
    </View>
  </View>
);

/**
 * DirectionsPdfDocument lays the sheet out: a header (the brand lockup, the title, the subtitle
 * and the total metric strip), then one block per segment, its name and metric strip over its
 * interleaved maneuver and waypoint rows. The page wraps for a long route, and each row stays
 * whole so an instruction never splits at a page break. A fixed footer repeats the brand and the
 * page number on every page, inside the page's bottom padding so no row runs under it.
 */
const DirectionsPdfDocument = ({
  content,
  icons,
}: {
  content: DirectionsPdfContent;
  icons: DirectionsPdfIcons;
}) => (
  <Document title={content.title}>
    <Page size="A4" style={styles.page} wrap>
      <View style={styles.header}>
        <View style={styles.brand}>
          <PdfBrandMark height={16} />
          <Text style={styles.brandWordmark}>Mountaya</Text>
        </View>
        <Text style={styles.title}>{content.title}</Text>
        <Text style={styles.subtitle}>{content.subtitle}</Text>
        <PdfStatsStrip icons={icons.ui} stats={content.stats} />
      </View>
      {content.sections.map((section) => (
        <View key={section.id} style={styles.section} wrap>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionName}>{section.name}</Text>
            <PdfStatsStrip icons={icons.ui} stats={section.stats} />
          </View>
          {section.entries.map((entry) =>
            entry.kind === "waypoint" ? (
              <PdfWaypointRow key={entry.id} markers={icons.markers} waypoint={entry} />
            ) : (
              <PdfStepRow key={entry.id} step={entry} />
            ),
          )}
        </View>
      ))}
      <View fixed style={styles.footer}>
        <View style={styles.footerBrand}>
          <PdfBrandMark height={12} />
          <Text style={styles.footerWordmark}>Mountaya</Text>
        </View>
        <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
      </View>
    </Page>
  </Document>
);

/**
 * buildDirectionsPdf renders the sheet to the bytes of a PDF file, drawing its glyphs from the
 * host's icon sets.
 *
 * @param content - The sheet's words and figures, already formatted for the reader.
 * @param icons - The marker set the waypoints are drawn from and the interface set the metric
 *   captions are drawn from.
 * @returns The PDF file's bytes.
 */
export const buildDirectionsPdf = async (
  content: DirectionsPdfContent,
  icons: DirectionsPdfIcons,
): Promise<ArrayBuffer> => {
  const blob = await pdf(<DirectionsPdfDocument content={content} icons={icons} />).toBlob();

  return blob.arrayBuffer();
};
