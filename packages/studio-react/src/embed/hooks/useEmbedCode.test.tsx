// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  buildEmbedTableCode,
  defaultEmbedTableOptions,
  type EmbedConfig,
  type EmbeddedStudioDefaultProps,
  type EmbedTableOptions,
  type EmbedViewAnchor,
  resolveEmbedDefaults,
} from "@mountaya/studio";

import { studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { type UseEmbedCodeInput, useEmbedCode } from "./useEmbedCode.js";

/**
 * useEmbedCode writes the code of the element the wizard is open on. These tests pin what makes
 * it VISITOR-truthful: it is built on the public origin and the publishable key, carries the
 * captured view as the `#view` hash and never the preview flag or a token, and is withheld
 * while there is no key to serve it through. They pin the element it follows, and that a
 * control dragged across its range rebuilds the code once.
 */

afterEach(() => {
  // A case that fakes the clock leaves the next one the real one, whatever it asserted.
  vi.useRealTimers();
});

// A fully-set organization default_props the resolved EmbedConfig seeds from, so the snippet
// diff has a complete baseline.
const defaultProps: EmbeddedStudioDefaultProps = {
  preferred_language: "en",
  preferred_theme: "light",
  preferred_unit_length: "metric",
  preferred_unit_pace: "per-time",
  preferred_unit_slope: "degrees",
  preferred_unit_temperature: "celsius",
  segments_color: "",
  terrain: "topo",
  terrain_variant: "light",
  with_access_restrictions: true,
  with_collection_itineraries: true,
  with_collection_zones: true,
  with_directions_control: false,
  with_download_control: false,
  with_navigation_control: true,
  with_overlays: [],
  with_overlays_control: false,
  with_preferences_control: true,
  with_profile_analysis: true,
  with_profile_characteristics: true,
  with_profile_elevation: true,
  with_profile_pace_control: true,
  with_streetview_control: false,
  with_terrains: [],
};

const defaults: EmbedConfig = resolveEmbedDefaults(defaultProps);

/** No view captured: the embed opens at its plain fit. */
const noView: EmbedViewAnchor = { bearing: null, center: null, pitch: null, zoom: null };
const aView: EmbedViewAnchor = { bearing: 45, center: [6.12, 45.6], pitch: 30, zoom: 13.5 };

/**
 * APP_ORIGIN is the published origin the code is built from: a seam the host declares, so this
 * harness states it. Code carrying the wrong origin is the failure the seam exists to prevent.
 */
const APP_ORIGIN = "https://app.test";

/** The hosted map of one itinerary, with a key selected and nothing set. */
const mapOfItinerary: UseEmbedCodeInput = {
  collectionId: null,
  config: defaults,
  defaults,
  defaultView: noView,
  element: "map",
  itineraryId: "itin-1",
  name: "Mont Blanc",
  publishableKey: "pk_live_test",
  requireSessionToken: false,
  tableItineraryId: "itin-1",
  tables: defaultEmbedTableOptions,
};

const wrapperIn =
  (language: "en" | "fr") =>
  ({ children }: { children: ReactNode }) => (
    <StudioProvider behavior={{ appOrigin: APP_ORIGIN }} i18n={{ language, studioTranslations }}>
      {children}
    </StudioProvider>
  );

/** codeOf renders the hook once over `input` and answers what it wrote. */
const codeOf = (input: UseEmbedCodeInput, language: "en" | "fr" = "en") =>
  renderHook(() => useEmbedCode(input), { wrapper: wrapperIn(language) }).result.current;

test("the hosted map's code is an iframe to the public embed route, on the host's origin", () => {
  const code = codeOf(mapOfItinerary);

  expect(code?.language).toBe("html");
  expect(code?.code.startsWith("<iframe")).toBe(true);
  expect(code?.code).toContain(
    'src="https://app.test/studio/embed?publishable_key=pk_live_test&amp;itinerary_id=itin-1"',
  );
  // The size a publisher tunes in the pasted HTML, shipped at one sensible default.
  expect(code?.code).toContain('width="100%"');
  expect(code?.code).toContain('height="480"');
});

test("the iframe is titled with the itinerary's name, in the reader's language", () => {
  expect(codeOf(mapOfItinerary)?.code).toContain('title="Mont Blanc - Mountaya"');
  expect(codeOf(mapOfItinerary, "fr")?.code).toContain('title="Mont Blanc - Mountaya"');
});

test("the code is the visitor's: it carries no preview flag and no organization id", () => {
  const code = codeOf(mapOfItinerary)?.code ?? "";

  // Both ride the publisher's own preview alone, which reads over their session.
  expect(code).not.toContain("preview=true");
  expect(code).not.toContain("organization_id");
});

test("the captured view rides the hosted map's address as the MapLibre #view hash, not search params", () => {
  const code = codeOf({ ...mapOfItinerary, defaultView: aView })?.code ?? "";

  // aView (zoom 13.5, center [6.12, 45.6], bearing 45, pitch 30) encodes as MapLibre's
  // `#view=<zoom>/<lat>/<lng>/<bearing>/<pitch>` so a `hash:"view"` embed frames there on load.
  expect(code).toContain("#view=13.50/45.600000/6.120000/45/30");
  expect(code).not.toContain("center=");
  expect(code).not.toContain("zoom=");
  expect(code).not.toContain("bearing=");
  expect(code).not.toContain("pitch=");
});

test("only what differs from the organization's defaults is stated", () => {
  const code =
    codeOf({
      ...mapOfItinerary,
      config: { ...defaults, preferredTheme: "dark", withDownloadControl: true },
    })?.code ?? "";

  expect(code).toContain("preferred_theme=dark");
  expect(code).toContain("with_download_control=true");
  expect(code).not.toContain("preferred_language");
  expect(code).not.toContain("with_navigation_control");
});

test("a map framed in a collection states the collection beside its itinerary", () => {
  const code = codeOf({ ...mapOfItinerary, collectionId: "col-1" })?.code ?? "";

  expect(code).toContain("collection_id=col-1");
  expect(code).toContain("itinerary_id=itin-1");
});

test("the map of a whole collection states the collection and no itinerary", () => {
  const code = codeOf({ ...mapOfItinerary, collectionId: "col-1", itineraryId: null })?.code ?? "";

  expect(code).toContain("collection_id=col-1");
  expect(code).not.toContain("itinerary_id");
});

test("an organization that requires a session token gets the session script, and never a token", () => {
  const code = codeOf({ ...mapOfItinerary, requireSessionToken: true })?.code ?? "";

  // The iframe first, then the script that answers its requests, to the embed's origin.
  expect(code.indexOf("<iframe")).toBeLessThan(code.indexOf("<script>"));
  expect(code).toContain('var origin = "https://app.test";');
  expect(code).toContain("mountaya:requestSessionToken");
  expect(code).toContain("mountaya:setSessionToken");
  // No token rides the code, script or src: the page hands one over when the embed asks.
  expect(code).not.toContain("session_token=");
  expect(code).not.toContain("sess_");
});

test("an organization that requires no session token gets no script", () => {
  const code = codeOf(mapOfItinerary)?.code ?? "";

  expect(code).toContain("</iframe>");
  expect(code).not.toContain("<script>");
});

test("with no key selected there is no code to hand over, whichever element is open", () => {
  // Code is served to an anonymous visitor through a key, so without one there is nothing
  // honest to copy.
  for (const element of ["map", "segment-table", "waypoint-table"] as const) {
    expect(codeOf({ ...mapOfItinerary, element, publishableKey: null })).toBeNull();
    expect(codeOf({ ...mapOfItinerary, element, publishableKey: "" })).toBeNull();
  }
});

test.each(["segment-table", "waypoint-table"] as const)(
  "the %s's code is the React module the headless builder writes, from what the wizard holds",
  (element) => {
    const tables: EmbedTableOptions = {
      segmentColumns: ["segment", "distance", "duration"],
      serviceFilter: true,
      waypointColumns: ["waypoint", "amenities", "cutoff"],
    };
    const code = codeOf({
      ...mapOfItinerary,
      config: { ...defaults, preferredLanguage: "fr", preferredUnitLength: "imperial" },
      element,
      requireSessionToken: true,
      tableItineraryId: "itin-7",
      tables,
    });

    expect(code?.language).toBe("tsx");
    // The table's own columns, the language and the units the configuration holds for every
    // element, the key, and the itinerary the TABLE reads.
    expect(code?.code).toBe(
      buildEmbedTableCode({
        columns: element === "segment-table" ? tables.segmentColumns : tables.waypointColumns,
        element,
        itineraryId: "itin-7",
        language: "fr",
        length: "imperial",
        publishableKey: "pk_live_test",
        requireSessionToken: true,
        serviceFilter: true,
      }),
    );
  },
);

test("a table's code reads the itinerary the publisher chose, not the wizard's target", () => {
  // Over a collection the hosted map names no itinerary, and a table names the one chosen of it.
  const code = codeOf({
    ...mapOfItinerary,
    collectionId: "col-1",
    element: "segment-table",
    itineraryId: null,
    tableItineraryId: "itin-9",
  });

  expect(code?.code).toContain('itineraryId="itin-9"');
  // A table has no URL and no parameter: the collection is no part of its code.
  expect(code?.code).not.toContain("col-1");
});

test("a table with no itinerary to read has no code, where the map of the collection still has", () => {
  const empty = {
    ...mapOfItinerary,
    collectionId: "col-1",
    itineraryId: null,
    tableItineraryId: null,
  };

  expect(codeOf({ ...empty, element: "segment-table" })).toBeNull();
  expect(codeOf({ ...empty, element: "waypoint-table" })).toBeNull();
  expect(codeOf({ ...empty, element: "map" })?.language).toBe("html");
});

test("a table's code carries nothing of the map's configuration", () => {
  const code =
    codeOf({
      ...mapOfItinerary,
      config: { ...defaults, preferredTheme: "dark", withDownloadControl: true },
      defaultView: aView,
      element: "segment-table",
    })?.code ?? "";

  // No embed URL, no parameter of one and no camera: what configures a table is its props.
  expect(code).not.toContain("studio/embed");
  expect(code).not.toContain("preferred_theme");
  expect(code).not.toContain("with_download_control");
  expect(code).not.toContain("#view");
});

test("a control dragged across its range rebuilds the code once, when it rests", () => {
  vi.useFakeTimers();
  const { rerender, result } = renderHook((input: UseEmbedCodeInput) => useEmbedCode(input), {
    initialProps: mapOfItinerary,
    wrapper: wrapperIn("en"),
  });
  const before = result.current?.code;
  const written = new Set([before]);

  // One patch per pointer move, as the colour input reports a drag.
  for (const segmentsColor of ["#ff0000", "#ff2200", "#ff4400", "#ff6600"]) {
    rerender({ ...mapOfItinerary, config: { ...defaults, segmentsColor } });
    written.add(result.current?.code);
  }

  expect(written.size).toBe(1);

  act(() => {
    vi.advanceTimersByTime(1_000);
  });

  expect(result.current?.code).not.toBe(before);
  expect(result.current?.code).toContain("segments_color=%23ff6600");
});

test("the element and the key are followed at once: neither is something a hand drags", () => {
  vi.useFakeTimers();
  const { rerender, result } = renderHook((input: UseEmbedCodeInput) => useEmbedCode(input), {
    initialProps: mapOfItinerary,
    wrapper: wrapperIn("en"),
  });

  rerender({ ...mapOfItinerary, element: "segment-table" });
  expect(result.current?.language).toBe("tsx");

  rerender({ ...mapOfItinerary, publishableKey: "pk_live_other" });
  expect(result.current?.code).toContain("publishable_key=pk_live_other");

  rerender({ ...mapOfItinerary, publishableKey: null });
  expect(result.current).toBeNull();
});

test("the code keeps one identity while nothing it is written from changes", () => {
  const { rerender, result } = renderHook((input: UseEmbedCodeInput) => useEmbedCode(input), {
    initialProps: mapOfItinerary,
    wrapper: wrapperIn("en"),
  });
  const first = result.current;

  rerender({ ...mapOfItinerary });

  expect(result.current).toBe(first);
});
