// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  defaultEmbedTableOptions,
  type EmbedConfig,
  type EmbeddedStudioDefaultProps,
  type EmbedElement,
  type EmbedTableOptions,
  resolveEmbedDefaults,
} from "@mountaya/studio";
import { type PublicationState, studioStrings } from "@mountaya/studio/strings";

import { StudioProvider } from "../../headless/providers/studio.js";
import { type DefaultView, emptyDefaultView } from "./DefaultViewControl.js";

/**
 * EmbedStage is the wizard's stage: the live preview of the element being embedded. These tests
 * pin the deliberate handling of the hosted map's captured default view: it is re-applied to
 * the preview src on a config-driven reload so a param change keeps the framed camera, while a
 * bare capture/reset never reloads the live preview the publisher framed by hand. They pin
 * what a table's side of the stage shows for each state of its itinerary's publication, and
 * that the map's preview stays mounted under a table.
 */

// A table's preview is the published element over a read of its own, which its own suite
// covers. Here it is a marker that states what it was handed.
vi.mock("./EmbedTablePreview.js", () => ({
  EmbedTablePreview: (props: Record<string, unknown>) => (
    <div data-props={JSON.stringify(props)} data-testid="table-preview" />
  ),
}));

const { EmbedStage } = await import("./EmbedStage.js");

// The unpublished panel publishes through the bus; this suite's provider carries no bus, so
// the hook is stubbed with a dispatch that resolves ok.
const dispatch = vi.hoisted(() => vi.fn(async () => ({ ok: true })));

// The publish act the publication surfaces offer is the `publish` entitlement's, which this
// harness's context carries no viewer to answer: a member who holds it is the case here.
vi.mock("../../headless/hooks/useStudioEntitlement.js", () => ({
  useStudioEntitlement: (entitlement: string) => entitlement === "publish",
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));
// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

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
const aView: DefaultView = { bearing: 45, center: [6.12, 45.6], pitch: 30, zoom: 13.5 };

/**
 * APP_ORIGIN is the published origin the snippet is built from: a seam the host declares,
 * so this harness states it. A snippet carrying the wrong origin is the failure the seam
 * exists to prevent, and it is worth stating where the assertion reads it.
 */
const APP_ORIGIN = "https://app.test";

const Providers = ({ children }: { children: ReactNode }) => (
  <StudioProvider behavior={{ appOrigin: APP_ORIGIN }}>
    <MantineProvider>{children}</MantineProvider>
  </StudioProvider>
);

// The Mantine color-scheme + code-highlight read matchMedia under happy-dom (which
// omits it); stub a non-matching query per test.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  // A case that fakes the clock leaves the next one the real one, whatever it asserted.
  vi.useRealTimers();
});

/** What a case states of the stage, beside the view and the configuration every case passes. */
interface StageOptions {
  readonly dirty?: boolean;
  readonly element?: EmbedElement;
  readonly itineraryId?: string | null;
  readonly tableItineraryId?: string | null;
  readonly tablePublication?: PublicationState;
  readonly tables?: EmbedTableOptions;
  readonly unpublished?: boolean;
}

const stageTree = (
  defaultView: DefaultView,
  config: EmbedConfig = defaults,
  {
    dirty = false,
    element = "map",
    itineraryId = "itin-1",
    tableItineraryId = "itin-1",
    tablePublication = "published",
    tables = defaultEmbedTableOptions,
    unpublished = false,
  }: StageOptions = {},
) => (
  <Providers>
    <EmbedStage
      collectionId={itineraryId === null ? "col-1" : null}
      config={config}
      defaults={defaults}
      defaultView={defaultView}
      dirty={dirty}
      element={element}
      itineraryId={itineraryId}
      name="Mont Blanc"
      onPreviewWindow={() => {}}
      organizationId="org-1"
      publishableKey="pk_live_test"
      tableItineraryId={tableItineraryId}
      tablePublication={tablePublication}
      tables={tables}
      unpublished={unpublished}
    />
  </Providers>
);

const previewSrc = (): string => document.querySelector("iframe")?.getAttribute("src") ?? "";

/**
 * What the table's preview was handed, as the marker that stands in for it states it. The
 * preview is code-split, so it is awaited.
 */
const tablePreviewProps = async (): Promise<Record<string, unknown>> =>
  JSON.parse((await screen.findByTestId("table-preview")).getAttribute("data-props") ?? "{}");

test("the preview src omits the captured camera, so capturing a view does not reload the iframe", () => {
  const { rerender } = render(stageTree(emptyDefaultView));

  const before = previewSrc();
  expect(before).toContain("https://app.test/studio/embed");

  // Set a captured default view (config unchanged): the publisher framed it in the preview
  // by hand, so previewSrc is not rebuilt and its src must NOT change. An unchanged src
  // means the iframe is never reloaded.
  rerender(stageTree(aView));

  const after = previewSrc();
  expect(after).toBe(before);
  // And explicitly: a bare capture never adds the camera to the preview src (no `#view`
  // hash, no params), so the framed preview is left exactly as the publisher set it.
  expect(after).not.toContain("#view");
  expect(after).not.toContain("center=");
  expect(after).not.toContain("zoom=");
});

test("a config change after a view is captured carries the #view hash into the preview so the framed camera survives the reload", () => {
  // Open with no default view: the preview opens at its plain fit-to-route, no `#view`.
  const { rerender } = render(stageTree(emptyDefaultView));
  expect(previewSrc()).not.toContain("#view");

  // Capture a view (config unchanged): previewSrc is not rebuilt, so the bare capture does
  // not reload the preview yet; the hash is only latched into the ref.
  rerender(stageTree(aView));
  expect(previewSrc()).not.toContain("#view");

  // Change a config param: previewSearch changes, so previewSrc rebuilds and picks up the
  // latched hash. The reloaded preview frames the captured camera instead of snapping
  // back to fit-to-route. aView encodes as the same `#view` anchor the snippet carries.
  const toggled: EmbedConfig = {
    ...defaults,
    withNavigationControl: !defaults.withNavigationControl,
  };
  rerender(stageTree(aView, toggled));
  expect(previewSrc()).toContain("#view=13.50/45.600000/6.120000/45/30");
});

/** How long a case lets pass for a value to have rested, well past the span the stage waits. */
const RESTED_MS = 1_000;

/** The colours a drag across the picker reports, one per pointer move. */
const draggedColors = ["#ff0000", "#ff2200", "#ff4400", "#ff6600", "#ff8800", "#ffaa00"];

test("a colour dragged across the picker navigates the preview once, when it rests", () => {
  vi.useFakeTimers();
  const { rerender } = render(stageTree(emptyDefaultView));
  const navigations = new Set([previewSrc()]);

  // One patch per pointer move, as the colour input reports a drag.
  for (const segmentsColor of draggedColors) {
    rerender(stageTree(emptyDefaultView, { ...defaults, segmentsColor }));
    navigations.add(previewSrc());
  }

  // An iframe navigates when its src changes: none did while the colour moved.
  expect(navigations.size).toBe(1);

  act(() => {
    vi.advanceTimersByTime(RESTED_MS);
  });
  navigations.add(previewSrc());

  expect(navigations.size).toBe(2);
  expect(new URL(previewSrc()).searchParams.get("segments_color")).toBe("#ffaa00");
});

test("the preview reads over the owner's session, and carries no session token", () => {
  // The preview reads over the owner's session cookie, flagged `preview`, so a token in its
  // address would change nothing it shows: the stage is not even told whether the
  // organization requires one.
  vi.useFakeTimers();
  render(stageTree(emptyDefaultView));
  act(() => {
    vi.advanceTimersByTime(RESTED_MS);
  });

  const preview = new URL(previewSrc());
  expect(preview.searchParams.get("preview")).toBe("true");
  expect(preview.searchParams.get("organization_id")).toBe("org-1");
  expect(preview.searchParams.has("session_token")).toBe(false);
  expect(previewSrc()).not.toContain("sess_");
});

test("a change that is one step navigates the preview at once, also while a colour is still moving", () => {
  vi.useFakeTimers();
  const { rerender } = render(stageTree(emptyDefaultView));
  const before = previewSrc();

  // The colour is moving, and has not rested.
  rerender(stageTree(emptyDefaultView, { ...defaults, segmentsColor: "#ff0000" }));
  expect(previewSrc()).toBe(before);

  // A toggle is one step: the preview follows it in the render that brings it, and takes the
  // configuration whole, the colour included, so the colour's rest navigates nothing more.
  const toggled: EmbedConfig = {
    ...defaults,
    segmentsColor: "#ff0000",
    withNavigationControl: !defaults.withNavigationControl,
  };
  rerender(stageTree(emptyDefaultView, toggled));
  const stepped = previewSrc();
  expect(stepped).not.toBe(before);
  expect(new URL(stepped).searchParams.get("segments_color")).toBe("#ff0000");

  act(() => {
    vi.advanceTimersByTime(RESTED_MS);
  });
  expect(previewSrc()).toBe(stepped);
});

test("a reset that moves the colour with another key navigates the preview once", () => {
  vi.useFakeTimers();
  const { rerender } = render(stageTree(emptyDefaultView));
  const navigations = new Set([previewSrc()]);

  // A section reset patches several keys at once, the colour among them.
  rerender(
    stageTree(emptyDefaultView, {
      ...defaults,
      segmentsColor: "#00aa55",
      withNavigationControl: !defaults.withNavigationControl,
    }),
  );
  navigations.add(previewSrc());
  act(() => {
    vi.advanceTimersByTime(RESTED_MS);
  });
  navigations.add(previewSrc());

  expect(navigations.size).toBe(2);
  expect(new URL(previewSrc()).searchParams.get("segments_color")).toBe("#00aa55");
});

test("the stage holds no code: the snippet is the wizard's last section", () => {
  render(stageTree(emptyDefaultView));

  expect(document.querySelector("pre")).toBeNull();
  expect(document.body.textContent).not.toContain("<iframe");
});

test("the preview frame is titled with what it previews", () => {
  render(stageTree(emptyDefaultView));

  expect(document.querySelector("iframe")?.getAttribute("title")).toBe(
    studioStrings.en.embed.preview.title("Mont Blanc"),
  );
});

test("an unpublished itinerary replaces the map's preview with the publish panel", async () => {
  render(stageTree(emptyDefaultView, defaults, { unpublished: true }));

  expect(screen.getByText("Nothing published yet")).not.toBeNull();

  // The preview reads the published surface: before there is one it would frame an empty map.
  expect(document.querySelector("iframe")).toBeNull();

  // The panel's action is the fix, dispatched through the bus like every other mutation.
  fireEvent.click(screen.getByRole("button", { name: "Publish" }));
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.itinerary.publish", {
      itineraryId: "itin-1",
    }),
  );
});

test("a draft ahead of its publication says so above the map's preview", () => {
  render(stageTree(emptyDefaultView, defaults, { dirty: true }));

  expect(screen.getByText(studioStrings.en.publish.notice.dirty)).toBeTruthy();
  // The preview stands under the notice: the published surface, which is what it qualifies.
  expect(document.querySelector("iframe")).not.toBeNull();
});

test("a collection has no publication, so its map is previewed whatever the flags say", () => {
  // Both publication states are an itinerary's answers. A wizard open on a whole collection
  // names no itinerary, and neither the panel nor the notice has one to act on.
  render(
    stageTree(emptyDefaultView, defaults, { dirty: true, itineraryId: null, unpublished: true }),
  );

  expect(screen.queryByText("Nothing published yet")).toBeNull();
  expect(screen.queryByText(studioStrings.en.publish.notice.dirty)).toBeNull();
  expect(new URL(previewSrc()).searchParams.get("collection_id")).toBe("col-1");
  expect(new URL(previewSrc()).searchParams.has("itinerary_id")).toBe(false);
});

test.each(["segment-table", "waypoint-table"] as const)(
  "the %s is previewed as the element itself, handed what the publisher set",
  async (element) => {
    const tables: EmbedTableOptions = {
      segmentColumns: ["segment", "distance"],
      serviceFilter: true,
      waypointColumns: ["waypoint", "amenities", "cutoff"],
    };
    render(
      stageTree(
        emptyDefaultView,
        { ...defaults, preferredLanguage: "fr", preferredUnitLength: "imperial" },
        { element, tableItineraryId: "itin-7", tables },
      ),
    );

    // The language and the units are the configuration's, shared with the map. The columns
    // and the filter are the tables' own.
    expect(await tablePreviewProps()).toEqual({
      element,
      itineraryId: "itin-7",
      language: "fr",
      length: "imperial",
      options: tables,
    });
  },
);

test("the map's preview stays mounted under a table, and is not loaded again on the way back", async () => {
  const { rerender } = render(stageTree(emptyDefaultView));
  const frame = document.querySelector("iframe");
  const src = previewSrc();

  rerender(stageTree(emptyDefaultView, defaults, { element: "segment-table" }));

  // Not drawn, and not unmounted: a publisher who framed the map by hand and looks at a
  // table finds the map as they left it.
  expect(document.querySelector("iframe")).toBe(frame);
  expect(frame?.closest(".mtya-fullscreen-stage")?.getAttribute("style")).toContain(
    "display: none",
  );
  expect(await screen.findByTestId("table-preview")).toBeTruthy();

  rerender(stageTree(emptyDefaultView));

  expect(document.querySelector("iframe")).toBe(frame);
  expect(previewSrc()).toBe(src);
  expect(frame?.closest(".mtya-fullscreen-stage")?.getAttribute("style") ?? "").not.toContain(
    "display: none",
  );
  expect(screen.queryByTestId("table-preview")).toBeNull();
});

test("a table over an itinerary with nothing published offers to publish it", async () => {
  render(
    stageTree(emptyDefaultView, defaults, {
      element: "waypoint-table",
      tableItineraryId: "itin-7",
      tablePublication: "unpublished",
    }),
  );

  // A table of nothing is no preview.
  expect(screen.queryByTestId("table-preview")).toBeNull();

  // The panel acts on the TABLE's itinerary, which over a collection is the one the publisher
  // chose and not the wizard's target. The map's hidden panel offers the same act for its own.
  const publish = screen
    .getAllByRole("button", { hidden: true, name: "Publish" })
    .filter((button) => button.closest('[style*="display: none"]') === null);
  expect(publish).toHaveLength(1);
  fireEvent.click(publish[0] as HTMLElement);

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.itinerary.publish", { itineraryId: "itin-7" }),
  );
});

test("a table whose draft moved past its publication says so above the table", async () => {
  render(
    stageTree(emptyDefaultView, defaults, { element: "segment-table", tablePublication: "dirty" }),
  );

  // The gap between the editor and the preview is stated, and the table is still drawn: it is
  // what a visitor is served.
  expect(screen.getByText(studioStrings.en.publish.notice.dirty)).toBeTruthy();
  expect(await screen.findByTestId("table-preview")).toBeTruthy();
});

test("the table's preview is code-split: a publisher who embeds the map alone never mounts it", async () => {
  // The preview mounts the published tables, which the map's side of the stage never draws.
  render(stageTree(emptyDefaultView));

  expect(screen.queryByTestId("table-preview")).toBeNull();
  cleanup();

  // Opened on a table, the stage holds its place until the preview is there to draw.
  render(stageTree(emptyDefaultView, defaults, { element: "segment-table" }));

  expect(await screen.findByTestId("table-preview")).toBeTruthy();
  expect(screen.getByTestId("table-preview").closest(".mtya-embed-table-frame")).not.toBeNull();
});

test("a table waits for its itinerary's publication to be known before it draws anything", () => {
  const { container } = render(
    stageTree(emptyDefaultView, defaults, {
      element: "segment-table",
      tablePublication: "loading",
    }),
  );

  expect(container.querySelector(".mantine-Loader-root")).not.toBeNull();
  expect(screen.queryByTestId("table-preview")).toBeNull();
  expect(screen.queryByText("Nothing published yet")).toBeNull();
});

test("while a collection's listing is on its way, a table waits and calls the collection nothing", () => {
  // No itinerary is named yet because none is known yet: a wait, not an empty collection.
  const { container } = render(
    stageTree(emptyDefaultView, defaults, {
      element: "segment-table",
      itineraryId: null,
      tableItineraryId: null,
      tablePublication: "loading",
    }),
  );

  expect(container.querySelector(".mantine-Loader-root")).not.toBeNull();
  expect(screen.queryByText(studioStrings.en.embed.itinerary.pickerEmpty)).toBeNull();
  expect(screen.queryByTestId("table-preview")).toBeNull();
});

test("a collection that holds no itinerary has no table to draw, and says so", () => {
  render(
    stageTree(emptyDefaultView, defaults, {
      element: "segment-table",
      itineraryId: null,
      tableItineraryId: null,
    }),
  );

  expect(screen.getByText(studioStrings.en.embed.itinerary.pickerEmpty)).toBeTruthy();
  expect(screen.queryByTestId("table-preview")).toBeNull();
});
