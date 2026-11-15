// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  type EmbedConfig,
  type EmbeddedStudioDefaultProps,
  resolveEmbedDefaults,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { type DefaultView, emptyDefaultView } from "./DefaultViewControl.js";
import { EmbedStage } from "./EmbedStage.js";

/**
 * EmbedStage is the wizard's right column (preview iframe and copyable snippet). These
 * tests pin the deliberate handling of the captured default view: it always rides the
 * SNIPPET so the published embed opens on the anchor, and it is re-applied to the preview
 * src on a config-driven reload so a param change keeps the framed camera, while a bare
 * capture/reset never reloads the live preview the publisher framed by hand. They also
 * pin the unpublished branch, where neither half of the stage has anything real to show.
 */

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

const stageTree = (
  defaultView: DefaultView,
  config: EmbedConfig = defaults,
  requireSessionToken = false,
) => (
  <Providers>
    <EmbedStage
      collectionId={null}
      config={config}
      defaults={defaults}
      defaultView={defaultView}
      dirty={false}
      gated={null}
      itineraryId="itin-1"
      name="Mont Blanc"
      onPreviewWindow={() => {}}
      organizationId="org-1"
      publishableKey="pk_live_test"
      requireSessionToken={requireSessionToken}
      unpublished={false}
    />
  </Providers>
);

const previewSrc = (): string => document.querySelector("iframe")?.getAttribute("src") ?? "";

// The snippet block is `React.lazy`, and its module pulls `@mantine/code-highlight`. Importing
// it here, while the file is collected, keeps that cold import out of the first test that waits
// for a snippet: the stage's own import then resolves from the module cache.
await import("./EmbedSnippetCode.js");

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

test("the preview of an organization that requires a session token carries no token", () => {
  // The preview reads over the owner's session cookie, flagged `preview`, so a token in its
  // address would change nothing it shows.
  vi.useFakeTimers();
  render(stageTree(emptyDefaultView, defaults, true));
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

test("the captured view rides the copyable snippet as the MapLibre #view hash, not search params", async () => {
  render(stageTree(aView));

  // aView (zoom 13.5, center [6.12, 45.6], bearing 45, pitch 30) encodes as MapLibre's
  // `#view=<zoom>/<lat>/<lng>/<bearing>/<pitch>` so a `hash:"view"` embed frames there on
  // load. The snippet is debounced + lazily highlighted, so wait for it to settle.
  await waitFor(() => {
    const snippet = document.querySelector("pre")?.textContent ?? "";
    expect(snippet).toContain("#view=13.50/45.600000/6.120000/45/30");
  });

  const snippet = document.querySelector("pre")?.textContent ?? "";
  // The camera is the hash, NOT search params; the snippet never carries the preview flag.
  expect(snippet).not.toContain("center=");
  expect(snippet).not.toContain("zoom=");
  expect(snippet).not.toContain("bearing=");
  expect(snippet).not.toContain("pitch=");
  expect(snippet).not.toContain("preview=true");
});

test("the snippet of an organization that requires a session token carries the session script, and never a token", async () => {
  render(stageTree(emptyDefaultView, defaults, true));

  await waitFor(() => {
    const snippet = document.querySelector("pre")?.textContent ?? "";
    expect(snippet).toContain("<script>");
  });

  const snippet = document.querySelector("pre")?.textContent ?? "";
  // The iframe first, then the script that answers its requests, to the embed's origin.
  expect(snippet.indexOf("<iframe")).toBeLessThan(snippet.indexOf("<script>"));
  expect(snippet).toContain('var origin = "https://app.test";');
  expect(snippet).toContain("mountaya:requestSessionToken");
  expect(snippet).toContain("mountaya:setSessionToken");
  // No token rides the snippet, script or src: the page hands one over when the embed asks.
  expect(snippet).not.toContain("session_token=");
  expect(snippet).not.toContain("sess_");
});

test("the snippet of an organization that requires no session token carries no script", async () => {
  render(stageTree(emptyDefaultView));

  await waitFor(() => {
    const snippet = document.querySelector("pre")?.textContent ?? "";
    expect(snippet).toContain("</iframe>");
  });

  expect(document.querySelector("pre")?.textContent ?? "").not.toContain("<script>");
});

test("an unpublished itinerary replaces the whole stage with the publish panel, with no preview and no snippet", async () => {
  render(
    <Providers>
      <EmbedStage
        collectionId={null}
        config={defaults}
        defaults={defaults}
        defaultView={emptyDefaultView}
        dirty={false}
        gated={null}
        itineraryId="itin-1"
        name="Mont Blanc"
        onPreviewWindow={() => {}}
        organizationId="org-1"
        publishableKey="pk_live_test"
        requireSessionToken={false}
        unpublished
      />
    </Providers>,
  );

  expect(screen.getByText("Nothing published yet")).not.toBeNull();

  // Both halves are gone, not just the map: the preview reads the published surface (it
  // would render empty) and the snippet would be pasteable HTML for that same empty
  // embed, the broken artifact this branch exists to prevent.
  expect(document.querySelector("iframe")).toBeNull();
  expect(document.querySelector("pre")).toBeNull();

  // The panel's action is the fix, dispatched through the bus like every other mutation.
  fireEvent.click(screen.getByRole("button", { name: "Publish" }));
  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.itinerary.publish", {
      itineraryId: "itin-1",
    }),
  );
});
