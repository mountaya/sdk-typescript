import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";

import type {
  ElevationPoint,
  ElevationSeries,
  PlacedDivider,
  ProfileRange,
} from "@mountaya/elements/profile";
import { convertProportion } from "@mountaya/elements/units";
import { type ElementStyle, SearchControl } from "@mountaya/elements-react";
import { ItineraryProfile } from "@mountaya/elements-react/elements";

import "@mountaya/elements-react/styles.css";

import type {
  AxisCullReport,
  AxisLabelReading,
  ProfileSceneOptions,
  StudioProfileHarness,
} from "./window";

/**
 * The harness renders the published distance scale at a width it chooses and reads the browser's
 * own layout back.
 *
 * `cullCrowdedLabels` is a pure function over boxes, and its own suite hands it boxes. Where the
 * boxes come from is the part nothing tests: the component measures every rendered label with
 * `getBoundingClientRect` and measures again through a `ResizeObserver`. happy-dom has neither
 * (it answers every rect with zeroes and defines no observer at all), so a test there feeds the
 * rule a row of identical empty boxes and learns what it does with them, which is not the
 * question.
 *
 * The scene is deliberately plain: no client, no provider, no map. The scale takes every value it
 * draws as a prop, so what is on the page is the element and this family's own stylesheet, and
 * the only variable is how much room the row was given.
 */

/** The names placed along the scale, evenly spread so crowding is a function of width alone. */
const DIVIDER_NAMES = [
  "Col de la Forclaz",
  "Refuge du Lac Blanc",
  "Aiguillette des Posettes",
  "Tête aux Vents",
  "Lac des Chéserys",
  "Plan de l'Aiguille",
  "Montenvers",
] as const;

/** The itinerary the scale describes, in metres. */
const TOTAL_DISTANCE = 42_000;

/** The elevation window the scale is drawn under. Only its presence matters to this row. */
const range = { from: 1_000, to: 2_600 };

/** Metric, French, so the distances render as a locale a reader of these names would use. */
const units = {
  language: "fr-CH",
  length: "metric",
  pace: "per-distance",
  slope: "percentage",
  temperature: "celsius",
} as const;

/**
 * dividers spreads the names evenly across the scale.
 *
 * Evenly, because the subject is the WIDTH: labels bunched by their own positions would crowd
 * at every width and the two cases would stop differing. `x` is a unit-space percentage, which
 * is what the stylesheet positions each label from.
 */
const dividers = (): PlacedDivider[] =>
  DIVIDER_NAMES.map((name, index) => {
    const fraction = index / (DIVIDER_NAMES.length - 1);

    return {
      distance: TOTAL_DISTANCE * fraction,
      id: `wpt-${index}`,
      key: `wpt-${index}`,
      name,
      x: convertProportion(fraction, "ratio", "percent"),
      y: null,
    };
  });

/** How long the flat itinerary of the chart and navigator scenes is, in metres. */
const FLAT_DISTANCE = 10_000;

/** How far apart two samples of the flat itinerary stand, in metres. */
const FLAT_SAMPLE_SPACING = 100;

/**
 * The flat itinerary: a sample every hundred metres, each at one elevation, so its curve is a
 * level line across the middle of the plot and a sample's index is its distance in hectometres.
 */
const flatPoints: readonly ElevationPoint[] = Array.from(
  { length: FLAT_DISTANCE / FLAT_SAMPLE_SPACING + 1 },
  (_, index) => ({
    distance: index * FLAT_SAMPLE_SPACING,
    elevation: 1_500,
    index,
    lngLat: [6.8 + index * 0.001, 45.9],
  }),
);

const flatSeries: ElevationSeries = {
  hasElevation: true,
  maxElevation: 1_500,
  minElevation: 1_500,
  points: flatPoints,
  totalDistance: FLAT_DISTANCE,
};

/** The elevation window the flat itinerary is drawn in, with the line halfway up it. */
const flatDomain = { max: 2_000, min: 1_000 };

const wholeFlatRange: ProfileRange = { from: 0, to: FLAT_DISTANCE };

/** The first half of the flat itinerary in a colour of the caller's, the rest left to the accent. */
const firstHalfRed = [{ color: "rgb(255, 0, 0)", from: 0, to: FLAT_DISTANCE / 2 }];

/** The style a scene is given: its box, and the accent where a case states one. */
const sceneStyle = (height: number, accent: string | undefined): ElementStyle =>
  accent === undefined ? { height } : { "--mtya-accent": accent, height };

/** A search that is never answered, so the list a case reads stays as the control opened it. */
const neverAnswered = (): Promise<never> => new Promise(() => {});

/**
 * NavigatorScene holds the window a navigator is dragged to, as the profile's root does, and
 * tells the harness every window it is handed.
 */
const NavigatorScene = ({ onRange }: { readonly onRange: (range: ProfileRange) => void }) => {
  const [range, setRange] = useState(wholeFlatRange);

  return (
    <ItineraryProfile.Navigator
      curveColors={[]}
      disabled={false}
      domain={flatDomain}
      onRangeChange={(next) => {
        onRange(next);
        setRange(next);
      }}
      range={range}
      series={flatSeries}
      units={units}
    />
  );
};

/** nextFrame resolves on the next animation frame. */
const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

class StudioProfileHarnessImpl implements StudioProfileHarness {
  private host: HTMLElement | null = null;
  private root: Root | null = null;
  private readonly heardScrubs: (number | null)[] = [];
  private readonly heardRanges: ProfileRange[] = [];

  init(): Promise<void> {
    if (this.host === null) {
      const host = document.createElement("div");
      host.id = "profile-host";
      // Relative, because the stylesheet positions each label absolutely against its row and an
      // unpositioned ancestor would send every one of them to the viewport instead.
      host.style.position = "relative";
      document.body.append(host);
      this.host = host;
      this.root = createRoot(host);
    }

    return Promise.resolve();
  }

  async proveAxisCulling(width: number): Promise<AxisCullReport> {
    const { host, root } = this.require();

    host.style.width = `${width}px`;
    root.render(
      <ItineraryProfile.XAxis
        dividers={dividers()}
        options={{ dropLines: false, ticks: 6 }}
        range={range}
        totalDistance={TOTAL_DISTANCE}
        units={units}
      />,
    );

    // The crowding pass runs in a layout effect and then again on the observer's first tick, so
    // the reading is taken once the row has stopped changing its mind rather than after a fixed
    // number of frames: a label measured mid-reflow is a label at the wrong place.
    await this.settled(host);

    const labels: AxisLabelReading[] = [];
    for (const item of host.querySelectorAll<HTMLElement>("li[data-key]")) {
      const box = item.getBoundingClientRect();
      labels.push({
        crowded: item.hasAttribute("data-crowded"),
        key: item.dataset.key ?? "",
        left: box.left,
        right: box.right,
      });
    }

    return { labels, width };
  }

  async mountChart(options: ProfileSceneOptions): Promise<void> {
    const { host, root } = this.require();

    host.style.width = `${options.width}px`;
    this.heardScrubs.length = 0;
    root.render(
      <ItineraryProfile.Chart
        activeIndex={null}
        curveColors={firstHalfRed}
        disabled={false}
        domain={flatDomain}
        label="Elevation profile"
        onScrub={(index) => this.heardScrubs.push(index)}
        points={flatPoints}
        range={wholeFlatRange}
        style={sceneStyle(120, options.accent)}
        totalDistance={FLAT_DISTANCE}
        valueText=""
      />,
    );
    await nextFrame();
    await nextFrame();
  }

  async mountNavigator(options: ProfileSceneOptions): Promise<void> {
    const { host, root } = this.require();

    host.style.width = `${options.width}px`;
    this.heardRanges.length = 0;
    root.render(<NavigatorScene onRange={(range) => this.heardRanges.push(range)} />);
    await nextFrame();
    await nextFrame();
  }

  async mountSearch(options: ProfileSceneOptions): Promise<void> {
    const { host, root } = this.require();

    host.style.width = `${options.width}px`;
    root.render(
      <SearchControl
        onSearch={neverAnswered}
        // The control takes its width from a token of its own, never from the box it sits in.
        style={{
          "--mtya-accent": options.accent,
          "--mtya-panel-width": `${options.width}px`,
        }}
      />,
    );
    await nextFrame();
    await nextFrame();
  }

  ranges(): ProfileRange[] {
    return [...this.heardRanges];
  }

  scrubs(): (number | null)[] {
    return [...this.heardScrubs];
  }

  /**
   * settled waits until two consecutive frames report the same crowding decision.
   *
   * The component measures, decides, and re-renders; the observer then measures the result. A
   * reading taken between those is a reading of a row that is about to change, and it would
   * differ between a warm run and a cold one rather than between a wide row and a narrow one.
   */
  private async settled(host: HTMLElement): Promise<void> {
    const signature = (): string =>
      [...host.querySelectorAll<HTMLElement>("li[data-key]")]
        .map((item) => `${item.dataset.key}:${item.hasAttribute("data-crowded")}`)
        .join("|");

    let previous = "";
    for (let attempt = 0; attempt < SETTLE_MAX_FRAMES; attempt += 1) {
      await nextFrame();

      const current = signature();
      if (current !== "" && current === previous) {
        return;
      }

      previous = current;
    }
  }

  /** require hands back the mounted host, or says it was never built. */
  private require(): { host: HTMLElement; root: Root } {
    if (this.host === null || this.root === null) {
      throw new Error("studioProfileHarness: nothing is mounted; call init() first");
    }

    return { host: this.host, root: this.root };
  }
}

/** How many frames a row is given to stop changing its crowding decision. */
const SETTLE_MAX_FRAMES = 60;

window.studioProfileHarness = new StudioProfileHarnessImpl();
