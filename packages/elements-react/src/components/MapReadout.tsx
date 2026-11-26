import { type ReactNode, useEffect, useMemo, useState } from "react";

import type { MountayaMap, MountayaMapOptions, QueriedFeature } from "@mountaya/elements";
import { localizedName } from "@mountaya/elements/i18n";
import { type ReadoutInput, type ReadoutRow, readoutRows } from "@mountaya/elements/layers";
import {
  dateTimeFormat,
  defaultUnits,
  formatDistance,
  formatElevation,
  formatHumidity,
  formatNumber,
  formatSlope,
  formatSnowfall,
  formatSpeed,
  formatTemperature,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

import {
  useMountayaClock,
  useMountayaLanguage,
  useMountayaLocale,
} from "../headless/providers/MountayaElementsProvider.js";
import { useMountayaLayers } from "../hooks/useMountayaLayers.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../hooks/useMountayaScopedStrings.js";
import { useMapReadout } from "../readout/hooks/useMapReadout.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../theme/providers/tokenScope.js";

/** The sections these words come from. */
const SECTIONS = ["readout"] as const;

/** The readout's width, as the embed draws it, in pixels. */
const READOUT_WIDTH = 288;

/** The gap the readout keeps from the point pressed and from the map's edges, in pixels. */
const READOUT_GAP = 8;

/** How long the copy button says the coordinates were copied, in milliseconds. */
const COPIED_MS = 1000;

/** The content type the Tile API serves a vector overlay's tiles as. */
const VECTOR_TILES = "application/x-protobuf";

/** The parts of a moment the readout states. */
const momentParts: Intl.DateTimeFormatOptions = {
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  month: "short",
  weekday: "short",
};

/** The props of {@link MapReadout}. */
interface MapReadoutProps {
  /** The client the map was built with, which reads the elevation tiles. */
  readonly client: MountayaMapOptions["client"] | null | undefined;
  /** The map the readout opens on. */
  readonly map: MountayaMap;
  /** Overrides the words the readout renders. */
  readonly strings?: ScopedElementStrings<(typeof SECTIONS)[number]> | undefined;
}

/** A tile property read as text, or `""`. */
const text = (feature: QueriedFeature | undefined, key: string): string => {
  const value = feature?.properties[key];

  return typeof value === "string" ? value : "";
};

/** A tile property read as a number, or `null`. */
const numeric = (feature: QueriedFeature | undefined, key: string): number | null => {
  const value = feature?.properties[key];

  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

/** The topmost point of interest drawn at a point: one naming a place or a category. */
const poiAt = (features: readonly QueriedFeature[]): ReadoutInput["poi"] => {
  for (const feature of features) {
    const name = text(feature, "name");
    const category = text(feature, "subclass") || text(feature, "class");
    if (name !== "" || category !== "") {
      return { category, name };
    }
  }

  return null;
};

/** The topmost zone drawn at a point, its window in Unix seconds as its tile states it. */
const zoneAt = (features: readonly QueriedFeature[]): ReadoutInput["zone"] => {
  const [zone] = features;

  return zone === undefined
    ? null
    : {
        description: text(zone, "description"),
        endAt: numeric(zone, "end_at"),
        level: text(zone, "level"),
        name: text(zone, "name"),
        startAt: numeric(zone, "start_at"),
      };
};

/** The band of the first feature at a point stating one, as a vector weather overlay draws it. */
const bandAt = (features: readonly QueriedFeature[]): ReadoutInput["band"] => {
  for (const feature of features) {
    const min = numeric(feature, "minValue");
    const max = numeric(feature, "maxValue");
    if (min !== null || max !== null) {
      return { max, min };
    }
  }

  return null;
};

/** A band's bound written in its measure, in the reader's units. */
const measured = (
  row: Extract<ReadoutRow, { row: "band" }>,
  value: number,
  units: UnitFormatOptions,
): string => {
  switch (row.measure) {
    case "distance":
      return formatDistance(value, units);
    case "humidity":
      return formatHumidity(value, units);
    case "snowfall":
      return formatSnowfall(value, units);
    case "speed":
      return formatSpeed(value, { ...units, pace: row.pace ?? units.pace });
    default:
      return formatTemperature(value, units);
  }
};

/**
 * MapReadout is the readout a right-click or a long press opens on a {@link MapView}, as the
 * embed's: the point of interest there, the overlay's reading, the terrain's altitude, slope and
 * aspect, the moment the map shows, the coordinates with a copy button, and the zone there. Below
 * the detail zoom it states the coordinates and an overlay's reading alone, and asks the reader to
 * zoom in. The rows are `readoutRows` of `@mountaya/elements/layers`, which every SDK follows.
 */
export const MapReadout = ({ client, map, strings }: MapReadoutProps) => {
  const { close, open } = useMapReadout(map, client, true);
  const { readout } = useMountayaScopedStrings(SECTIONS, strings);
  const language = useMountayaLanguage();
  const locale = useMountayaLocale();
  const clock = useMountayaClock();
  const { manifest, overlay } = useMountayaLayers();
  const [copied, setCopied] = useState(false);
  // The provider's tokens, as every element mounted on its own takes them: the readout stands
  // beside the control stack rather than inside it.
  const tokenStyle = useMountayaTokenStyle(undefined);

  // The SDK's units in the reader's language, as the preferences panel starts on them.
  const units = useMemo(() => ({ ...defaultUnits, language }), [language]);

  // Escape closes the readout, as a press elsewhere on the map does.
  useEffect(() => {
    if (open === null) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close, open]);

  // A new readout says nothing of a copy made from the last one.
  useEffect(() => {
    if (open !== null) {
      setCopied(false);
    }
  }, [open]);

  if (open === null) {
    return null;
  }

  const position: [number, number] = [open.position[0], open.position[1]];
  const point = map.project(position);
  const entry =
    overlay === null
      ? undefined
      : manifest?.overlays
          .flatMap((category) => category.children)
          .find((candidate) => candidate.slug === overlay);
  const instant = map.getInstant()?.getTime() ?? clock.now();
  const rows = readoutRows({
    band: bandAt(map.featuresAt(point)),
    instant,
    overlay:
      entry === undefined
        ? null
        : {
            name: localizedName(entry, language),
            slug: entry.slug,
            vector: entry.content_type === VECTOR_TILES,
          },
    poi: poiAt(map.poisAt(point)),
    position,
    terrain: open.terrain,
    zone: zoneAt(map.zonesAt(point)),
    zoom: open.zoom,
  });
  const moment = (at: number): string =>
    dateTimeFormat(locale, momentParts)?.format(at) ?? new Date(at).toISOString();

  // Placed beside the point, kept inside the map, and above the point in the map's lower half.
  const frame = map.raw.getContainer();
  const width = frame.clientWidth;
  const height = frame.clientHeight;
  const left =
    width === 0
      ? point[0] + READOUT_GAP
      : Math.max(
          READOUT_GAP,
          Math.min(point[0] + READOUT_GAP, width - READOUT_WIDTH - READOUT_GAP),
        );
  const above = height !== 0 && point[1] > height / 2;

  const copy = (value: string) => {
    void navigator.clipboard?.writeText(value).then(
      () => {
        setCopied(true);
        clock.after(COPIED_MS, () => setCopied(false));
      },
      () => {
        // A page the clipboard refuses keeps the coordinates on screen to select.
      },
    );
  };

  const rendered = rows.map((row): ReactNode => {
    switch (row.row) {
      case "poi":
        return (
          <div className="mtya-readout-poi" key="poi">
            <p className="mtya-readout-title">{row.name ?? row.label}</p>
            {row.name === null ? null : <p className="mtya-readout-dimmed">{row.label}</p>}
          </div>
        );
      case "band": {
        const [first = 0, second = first] = row.values;
        const value =
          row.word === null
            ? measured(row, first, units)
            : readout.overlayRange({
                max: measured(row, second, units),
                min: measured(row, first, units),
              });

        return (
          <div className="mtya-readout-band" key="band">
            <p className="mtya-readout-label">{row.overlay}</p>
            <p className="mtya-readout-value">{value}</p>
            {row.time === null ? null : (
              <p className="mtya-readout-dimmed">
                {readout.overlayTime({ moment: moment(row.time.moment) })}
              </p>
            )}
          </div>
        );
      }
      case "terrain":
        return (
          <dl className="mtya-readout-terrain" key="terrain">
            {row.readings.map((reading) => (
              <div className="mtya-readout-reading" key={reading.reading}>
                <dt className="mtya-readout-label">
                  {reading.reading === "altitude"
                    ? readout.altitude
                    : reading.reading === "slope"
                      ? readout.slope
                      : readout.aspect}
                </dt>
                <dd className="mtya-readout-value">
                  {reading.reading === "slope" ? (
                    <span
                      aria-hidden="true"
                      className="mtya-readout-dot"
                      style={{ background: reading.color }}
                    />
                  ) : null}
                  {reading.reading === "altitude"
                    ? formatElevation(reading.value, units)
                    : reading.reading === "slope"
                      ? formatSlope(reading.value, units)
                      : reading.cardinal === null
                        ? `${formatNumber(reading.value, units, 0)}°`
                        : readout.aspects[reading.cardinal]}
                </dd>
              </div>
            ))}
          </dl>
        );
      case "instant":
        return (
          <p className="mtya-readout-dimmed" key="instant">
            {readout.overlayTime({ moment: moment(row.moment) })}
          </p>
        );
      case "coordinates":
        return (
          <div className="mtya-readout-coordinates" key="coordinates">
            <div>
              <p className="mtya-readout-label">{readout.coordinates}</p>
              <p className="mtya-readout-value">{row.text}</p>
            </div>
            <button
              aria-label={readout.copyCoordinates}
              className="mtya-readout-copy"
              onClick={() => copy(row.copy)}
              type="button"
            >
              {copied ? readout.copied : readout.copyCoordinates}
            </button>
          </div>
        );
      case "zoom-in":
        return (
          <p className="mtya-readout-dimmed" key="zoom-in">
            {readout.zoomInForDetails}
          </p>
        );
      default: {
        const window =
          row.window === null
            ? null
            : row.window.word === "readout.zoneWindowRange"
              ? readout.zoneWindowRange({
                  end: moment(row.window.end ?? 0),
                  start: moment(row.window.start ?? 0),
                })
              : row.window.word === "readout.zoneWindowFrom"
                ? readout.zoneWindowFrom({ start: moment(row.window.start ?? 0) })
                : readout.zoneWindowUntil({ end: moment(row.window.end ?? 0) });
        // The reader's word for a level the contract names, and the tile's own for another.
        const level =
          Object.entries(readout.zoneLevels).find(([key]) => key === row.level)?.[1] ?? row.level;

        return (
          <div className="mtya-readout-zone" key="zone">
            <p className="mtya-readout-label">
              <span
                aria-hidden="true"
                className="mtya-readout-dot"
                style={{ background: row.color }}
              />
              {readout.zone} · {level}
            </p>
            {row.name === null ? null : <p className="mtya-readout-title">{row.name}</p>}
            {row.description === null ? null : (
              <p className="mtya-readout-dimmed">{row.description}</p>
            )}
            {window === null ? null : <p className="mtya-readout-dimmed">{window}</p>}
          </div>
        );
      }
    }
  });

  return (
    <ElementTokenScope>
      <section
        aria-label={readout.coordinates}
        className="mtya-readout"
        data-placement={above ? "above" : "below"}
        style={{
          ...tokenStyle,
          left,
          top: above ? point[1] - READOUT_GAP : point[1] + READOUT_GAP,
          width: READOUT_WIDTH,
        }}
      >
        {rendered}
      </section>
    </ElementTokenScope>
  );
};
