// @vitest-environment happy-dom

import { MantineProvider, type MantineThemeOverride } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { CategoryOverlays, Layers, Overlay, Terrain } from "@mountaya/client";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { StudioConfig } from "@mountaya/studio";
import {
  clampStudioConfigToSafetyRules,
  createStaticViewer,
  type StudioViewer,
  TIME_WINDOW_FUTURE_HOURS,
  TIME_WINDOW_PAST_HOURS,
} from "@mountaya/studio";
import { type Clock, systemClock } from "@mountaya/studio/seams";

import { useUiStore } from "../../headless/hooks/useUiStore.js";

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

/**
 * The host resolves its client, its cache and its activity catalogue through the data family.
 * None of them is what this suite is about (the panel reads its manifest off the MAP facade
 * and its entitlement off the viewer), so the package is stubbed at its own specifier, which is
 * what keeps a failed assertion here about the panel rather than about a transport. The same
 * call `MountayaStudioHost.test.tsx` makes, for the same reason.
 */
vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useActivities: () => ({ data: [] }),
  useItinerary: () => ({ data: undefined }),
  // A writing host asks its client at mount whether a session rides beside the key.
  useMountaya: () => ({
    transport: {
      actsAsMember: undefined,
      credentialScopePending: false,
      mapCredential: {},
      reachesSessionOperations: true,
      subscribeCredentialScope: () => () => {},
    },
  }),
  // The host PROBES for an inherited client through the nullable twin before it decides
  // whether to mount a provider, so a stub of one without the other is a tree with a
  // client for its reads and none for its host.
  useMountayaOrNull: () => ({}),
}));
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => ({ get: () => undefined, invalidate: () => {}, set: () => {} }),
}));

// The thumb's label is a metadata line, joined by the rule the rows' lines are joined by. A spy
// that calls through records what was joined, so a case can hold the label to that rule.
const joinedLabelParts = vi.hoisted(() => vi.fn<(parts: readonly string[]) => void>());

vi.mock("../../rows/components/RowMetadata.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../rows/components/RowMetadata.js")>();

  return {
    ...actual,
    joinMetadata: (parts: readonly string[]) => {
      joinedLabelParts(parts);

      return actual.joinMetadata(parts);
    },
  };
});

// Every render of a picker card, by the card's value. The count is taken inside the card's own
// memo boundary, so a card the panel hands the props it had is not counted.
const cardRenders = vi.hoisted(() => vi.fn<(value: string) => void>());

vi.mock("./PickerCard.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./PickerCard.js")>();
  const { memo } = await import("react");

  return {
    ...actual,
    PickerCard: memo(function CountedPickerCard(props: Parameters<typeof actual.PickerCard>[0]) {
      cardRenders(props.value);

      return <actual.PickerCard {...props} />;
    }),
  };
});

const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");
const { StudioLayersPanel } = await import("./StudioLayersPanel.js");

const terrain = (slug: string, name: string): Terrain => ({
  id: `terrain-${slug}`,
  locales: { de: null, en: { name }, es: null, fr: null, it: null, ja: null, zh: null },
  slug,
  variants: {
    dark: { style: { url: "" }, tiles: { size: 512, url: "" } },
    light: { style: { url: "" }, tiles: { size: 512, url: "" } },
  },
});

const overlay = (slug: string, name: string): Overlay => ({
  capabilities: { client: { timestamp: false }, server: { timestamp: false } },
  content_type: "application/x-protobuf",
  id: `overlay-${slug}`,
  locales: { de: null, en: { name }, es: null, fr: null, it: null, ja: null, zh: null },
  slug,
  sources: [],
});

const category = (slug: string, name: string, children: Overlay[]): CategoryOverlays => ({
  children,
  id: `category-${slug}`,
  locales: { de: null, en: { name }, es: null, fr: null, it: null, ja: null, zh: null },
  slug,
});

// Mirrors the real catalog's split: overlays under a category the panel offers as cards, and
// enrichments (the points of interest among them) it offers as switches. Every overlay is an
// organization member's, so a viewer outside one is offered neither section.
const layersFixture: Layers = {
  elevation: {
    id: "55763749-32b4-42d5-9f62-b6c51ef54d99",
    tile_size: 512,
    url: "https://tiles.test/terrain-rgb.json",
  },
  itineraries: overlay("itineraries", "Itineraries"),
  overlays: [
    category("conditions", "Conditions", [
      overlay("slopes", "Slopes"),
      overlay("weather", "Weather"),
    ]),
    category("enrichment", "Enrichment", [
      overlay("hillshade", "Hillshade"),
      overlay("slopeangle", "Slope angle"),
      overlay("pois", "Points of interest"),
    ]),
  ],
  terrains: [terrain("topo", "Topographic"), terrain("satellite", "Satellite")],
  zones: overlay("zones", "Zones"),
};

vi.mock("@mountaya/elements-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements-react")>()),
  // The manifest is read off the MAP rather than through a query of its own, so the override
  // names the package that owns the facade: on the data package it would name nothing and the
  // surface would render against a null catalogue.
  useMountayaLayersManifest: () => ({ error: null, manifest: layersFixture }),
}));

const config: StudioConfig = {
  terrain: "topo",
  terrainVariant: "light",
  withDirectionsControl: false,
  withDownloadControl: false,
  withLayersControl: true,
  withNavigationControl: true,
  withOverlays: [],
  withOverlaysControl: true,
  withPreferencesControl: true,
  withStreetviewControl: false,
  withTerrains: [],
};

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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * EditOpener opens a segment edit session on mount so a test can render the panel
 * with the base map already locked, then assert the terrain cards reflect it. It
 * drives the real store through useUiStore (the same surface the edit tools
 * mutate), so the lock derives exactly as it does in the app.
 */
const EditOpener = () => {
  const beginSegmentEdit = useUiStore((state) => state.beginSegmentEdit);
  useEffect(() => {
    beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });
  }, [beginSegmentEdit]);

  return null;
};

/** StoreProbe surfaces the UI-store values the panel's controls mutate. */
const StoreProbe = () => {
  const terrainSlug = useUiStore((state) => state.terrain);
  const activeOverlay = useUiStore((state) => state.activeOverlay);
  const activeEnrichments = useUiStore((state) => state.activeEnrichments);
  const overlayTimestamp = useUiStore((state) => state.overlayTimestamp);

  return (
    <div>
      <span data-testid="terrain">{terrainSlug}</span>
      <span data-testid="overlay">{activeOverlay ?? "none"}</span>
      <span data-testid="enrichments">{activeEnrichments.join(",") || "none"}</span>
      <span data-testid="timestamp">{overlayTimestamp ?? "none"}</span>
    </div>
  );
};

/**
 * mountPanel is the one harness every case below renders through: the published host, which
 * brings the bus with every handler registered, the UI store those handlers write, and the
 * confirm gate, so a click here travels the same path it does in a running studio and the
 * store probe reads the result.
 *
 * A bare Mantine provider by default, which is enough for the behavioural cases. A case
 * asserting that a control INHERITS a size rather than pinning its own passes a theme instead:
 * the inheritance is invisible against Mantine's stock defaults.
 */
const mountPanel = (options: {
  before?: ReactNode;
  behavior?: { seams: { clock: Clock } };
  panelConfig?: StudioConfig;
  probe?: boolean;
  theme?: MantineThemeOverride;
  viewer?: StudioViewer;
}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider theme={options.theme}>
        <MountayaElementsProvider>
          <MountayaStudioHost
            assets={{ layerThumbnail: layerThumbnail }}
            behavior={options.behavior}
            data={{ viewer: options.viewer ?? memberViewer() }}
          >
            {options.before}
            <StudioLayersPanel config={options.panelConfig ?? config} />
            {options.probe === false ? null : <StoreProbe />}
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

/**
 * layerThumbnail stands in for the host's own artwork, which is where a layer's picture comes
 * from: the seam's ABSENCE is a grid of cards with no pictures, so a suite asserting the
 * pictures has to install one. It answers per KIND, which is what the assertion below is about.
 */
const layerThumbnail = (kind: "overlay" | "terrain", slug: string) =>
  kind === "terrain" ? `/terrains/${slug}.webp` : `/overlays/${slug}.webp`;

/** memberViewer belongs to an organization and holds `map-overlays`, so overlays are offered. */
const memberViewer = (): StudioViewer =>
  createStaticViewer({ getUserId: () => "user-1", hasEntitlement: () => true });

/** soloViewer belongs to no organization, so it holds no `map-overlays`. */
const soloViewer = (): StudioViewer =>
  createStaticViewer({
    getUserId: () => "user-1",
    hasEntitlement: (entitlement) => entitlement !== "map-overlays",
  });

const renderPanel = (panelConfig: StudioConfig = config, theme?: MantineThemeOverride) =>
  mountPanel({ panelConfig, theme });

/**
 * renderLockedPanel renders the panel with a segment edit open, so the base-map
 * lock derives true and the terrain cards reflect it.
 */
const renderLockedPanel = () => mountPanel({ before: <EditOpener />, probe: false });

/**
 * drivingSetter holds the shared run-lock setter {@link DrivingPrimer} hands the harness, so a
 * test can flip it AFTER the mount pass, which is where a real run's flip lands.
 *
 * Written after mount rather than in an effect of its own, and the reason is a real invariant:
 * `AgentThreadsProvider` (mounted by the host, above everything) MIRRORS the threads store's
 * run state into this flag, and a child effect runs before the provider's, so a write made
 * during mount is overwritten a moment later by the mirror. One source of truth, and this is
 * the harness agreeing with it.
 */
const drivingSetter: { current: ((driving: boolean) => void) | null } = { current: null };

const DrivingPrimer = () => {
  drivingSetter.current = useUiStore((state) => state.setAgentDriving);

  return null;
};

/** renderDrivingPanel renders the panel with the co-pilot driving, so the layers lock. */
const renderDrivingPanel = () => {
  const view = mountPanel({ before: <DrivingPrimer />, probe: false });
  act(() => drivingSetter.current?.(true));

  return view;
};

/**
 * cardByName picks a Mantine Radio.Card / Checkbox.Card by the name text
 * rendered inside it. Each card carries its label as its only text content, so
 * a substring match locates it without depending on radio's labelling
 * semantics (Mantine renders cards as buttons rather than labeled inputs).
 */
const cardByName = (name: RegExp): HTMLElement => {
  const buttons = screen.getAllByRole("radio");
  const match = buttons.find((button) => name.test(button.textContent ?? ""));
  if (!match) {
    throw new Error(`No radio card matches ${name}`);
  }

  return match;
};

test("the topographic base map reads as the checked radio card", () => {
  renderPanel();

  // The base-map cards render as role="radio" buttons; the active terrain
  // (topo) carries aria-checked=true.
  const topo = cardByName(/Topographic/);
  expect(topo.getAttribute("aria-checked")).toBe("true");
});

test("both card grids draw their pictures through the one host seam", () => {
  renderPanel();

  // The terrain and the overlay grids read ONE resolver, which is what stops the same layer
  // showing two different pictures, and what makes the kind load-bearing: the two catalogues
  // share a slug namespace, so a host serving both from one directory would answer a terrain's
  // picture for an overlay of the same name.
  expect(screen.getByAltText("Topographic").getAttribute("src")).toBe("/terrains/topo.webp");
  expect(screen.getByAltText("Slopes").getAttribute("src")).toBe("/overlays/slopes.webp");
});

test("clicking a terrain card dispatches studio.terrain.set through the bus", async () => {
  renderPanel();

  fireEvent.click(cardByName(/Satellite/));

  await waitFor(() => expect(screen.getByTestId("terrain").textContent).toBe("satellite"));
});

test("clicking an overlay card dispatches studio.overlay.set through the bus", async () => {
  renderPanel();

  fireEvent.click(cardByName(/^Weather$/));

  await waitFor(() => expect(screen.getByTestId("overlay").textContent).toBe("weather"));
});

test("the overlay grid excludes the enrichment category", () => {
  renderPanel();

  // The enrichment overlay (Points of interest) is not in the overlay radio
  // group: only the active category's children are present.
  const cards = screen.getAllByRole("radio").map((c) => c.textContent ?? "");
  expect(cards.some((label) => /Weather/.test(label))).toBe(true);
  expect(cards.some((label) => /Slopes/.test(label))).toBe(true);
  expect(cards.some((label) => /Points of interest/.test(label))).toBe(false);
});

test("re-clicking the active overlay card clears it through the bus", async () => {
  renderPanel();

  // First click activates the overlay; the second click on the same card
  // toggles it back to null. The Radio.Group onChange skips repeat
  // selections, so the toggle path runs from each Radio.Card's onClick.
  fireEvent.click(cardByName(/^Weather$/));
  await waitFor(() => expect(screen.getByTestId("overlay").textContent).toBe("weather"));

  fireEvent.click(cardByName(/^Weather$/));
  await waitFor(() => expect(screen.getByTestId("overlay").textContent).toBe("none"));
});

test("the segmented control is hidden when only one overlay category remains", () => {
  renderPanel();

  // The fixture exposes two categories (conditions + enrichment); enrichment
  // is excluded so only conditions remains. With a single category the
  // segmented control is omitted and the card grid renders directly.
  const segments = screen.queryAllByRole("radio").filter((node) => {
    const label = node.textContent ?? "";

    return /^Conditions$/.test(label);
  });
  expect(segments).toHaveLength(0);
});

test("the enrichment section renders one switch per non-POI manifest enrichment", () => {
  renderPanel();

  // The fixture lists three enrichment overlays (hillshade, slopeangle, pois);
  // POIs are filtered out (toggled programmatically, not from this panel), so
  // only hillshade and slopeangle surface as switches.
  expect(screen.getByRole("switch", { name: /Hillshade/i })).not.toBeNull();
  expect(screen.getByRole("switch", { name: /Slope angle/i })).not.toBeNull();
  expect(screen.queryByRole("switch", { name: /Points of interest/i })).toBeNull();
});

/**
 * userEnrichments reads the enrichments probe and drops the POIs source, which
 * the store seeds on for the default-on POI groups. These switch tests assert
 * the user-toggled enrichment slugs in isolation, so the always-present `pois`
 * member is filtered out.
 */
const userEnrichments = (): string[] =>
  (screen.getByTestId("enrichments").textContent ?? "")
    .split(",")
    .filter((slug) => slug !== "pois" && slug !== "none" && slug.length > 0)
    .sort();

test("the hillshade switch toggles the enrichment through the bus", async () => {
  renderPanel();

  fireEvent.click(screen.getByRole("switch", { name: /Hillshade/i }));

  await waitFor(() => expect(userEnrichments()).toEqual(["hillshade"]));
});

test("toggling a second enrichment dispatches only the flipped slug and stacks both", async () => {
  renderPanel();

  // First, turn hillshade on. The store now carries it; the next click on the
  // slope-angle switch must add itself without disturbing hillshade because each
  // switch dispatches only its own slug.
  fireEvent.click(screen.getByRole("switch", { name: /Hillshade/i }));
  await waitFor(() => expect(userEnrichments()).toEqual(["hillshade"]));

  fireEvent.click(screen.getByRole("switch", { name: /Slope angle/i }));

  await waitFor(() => {
    // Both user-toggled enrichments stack (the seeded POIs source is filtered out).
    expect(userEnrichments()).toEqual(["hillshade", "slopeangle"]);
  });
});

test("a switch flipped renders the panel and none of its cards", async () => {
  // The panel renders at every write of the store it reads. A card is handed what it compares
  // equal on, so the grids stand while a switch beside them flips.
  renderPanel();
  cardRenders.mockClear();

  fireEvent.click(screen.getByRole("switch", { name: /Hillshade/i }));
  await waitFor(() => expect(userEnrichments()).toEqual(["hillshade"]));

  expect(cardRenders.mock.calls.map(([value]) => value)).toEqual([]);
});

test("an overlay picked renders the card it leaves and the card it lands on", async () => {
  renderPanel();
  fireEvent.click(cardByName(/^Slopes$/));
  await waitFor(() => expect(screen.getByTestId("overlay").textContent).toBe("slopes"));
  cardRenders.mockClear();

  fireEvent.click(cardByName(/^Weather$/));
  await waitFor(() => expect(screen.getByTestId("overlay").textContent).toBe("weather"));

  // The two cards whose toggle changed meaning, and neither base map.
  expect([...new Set(cardRenders.mock.calls.map(([value]) => value))].sort()).toEqual([
    "slopes",
    "weather",
  ]);
});

test("the terrain cards are enabled when no segment edit is open", () => {
  renderPanel();

  expect(cardByName(/Satellite/).hasAttribute("disabled")).toBe(false);
});

test("an open segment edit disables every terrain card", async () => {
  renderLockedPanel();

  // The edit session opens on mount via the effect, so the lock derives on the
  // next render: wait for the satellite card to reflect disabled.
  await waitFor(() => {
    expect(cardByName(/Satellite/).hasAttribute("disabled")).toBe(true);
  });
});

test("the section-header lock paints orange and the terrain cards drop the per-card badge in favour of a data-locked attribute", async () => {
  renderLockedPanel();

  // The header lock renders inside the base-map section label group; once the
  // edit session opens on mount the icon paints in the orange-filled token so
  // the lock reads as the active blocker, not a passive dimmed glyph. The hue
  // rides the tooltip target that wraps the glyph (the glyph itself paints from
  // `currentColor` and takes no colour), so the assertion reads the declaration
  // the rendered DOM actually carries.
  const headerLock = await waitFor(() => {
    const node = document.querySelector('[data-testid="layers-terrain-lock"]');
    if (!node) {
      throw new Error("header lock icon not mounted");
    }

    return node;
  });
  expect((headerLock as HTMLElement).style.color).toBe("var(--mantine-color-orange-filled)");

  // The header tooltip's anchoring is only observable in the DOM once the tooltip
  // opens: Mantine's floating primitives wire opening through native pointer
  // events that happy-dom does not faithfully emulate. The structural assertions
  // below cover the rest of the contract; the direction is not a literal at this
  // call site at all: the panel's nested theme points every tooltip in the surface
  // inward (see `densityThemes`).

  // No card carries a lock badge of its own: the disabled visual rides on the
  // root's `data-locked` attribute (forwarded by Mantine to the underlying
  // DOM) and a CSS rule that desaturates + flips the cursor to not-allowed.
  expect(document.querySelectorAll('[data-testid="layer-card-lock-badge"]').length).toBe(0);
  const satelliteCard = cardByName(/Satellite/);
  expect(satelliteCard.getAttribute("data-locked")).toBe("true");
});

test("a held section's padlock is an image named by its sentence", async () => {
  renderLockedPanel();

  // The tooltip opens on hover alone; the glyph's own name carries the reason to everyone else.
  expect(
    await screen.findByRole("img", { name: "Finish editing the segment to switch the terrain." }),
  ).toBeTruthy();
});

test("while the co-pilot drives: the terrain, enrichment, and overlays sections each show a lock glyph", async () => {
  renderDrivingPanel();

  // Each section header carries the lock glyph while driving (the terrain lock is either
  // baseMapLocked OR agentDriving; the enrichment/overlay locks are the drive alone), so the
  // whole layers surface reads as frozen under the run.
  await waitFor(() => {
    expect(document.querySelector('[data-testid="layers-terrain-lock"]')).not.toBeNull();
  });
  expect(document.querySelector('[data-testid="layers-enrichment-lock"]')).not.toBeNull();
  expect(document.querySelector('[data-testid="layers-overlays-lock"]')).not.toBeNull();
});

test("while the co-pilot drives: the enrichment switches and the timestamp slider are disabled", async () => {
  renderDrivingPanel();

  // The enrichment toggles freeze so the tiles the run reasons over cannot shift.
  await waitFor(() => {
    const switches = screen.getAllByRole("switch");
    expect(switches.length).toBeGreaterThan(0);
    for (const toggle of switches) {
      expect((toggle as HTMLInputElement).disabled).toBe(true);
    }
  });

  // The timestamp scrubber freezes too: Mantine forwards the disabled state onto the
  // slider root as data-disabled.
  const slider = screen.getByRole("slider");
  expect(slider.closest("[data-disabled]")).not.toBeNull();
});

test("the timestamp slider is always shown and starts at now", () => {
  renderPanel();

  // The slider renders even with no weather overlay active (time-bound zones +
  // hillshade justify it) and the thumb sits at the "now" hour (71) until the user
  // picks a time.
  const slider = screen.getByRole("slider");
  expect(slider.getAttribute("aria-valuenow")).toBe("71");
});

test("the timestamp slider is withheld where the configuration offers no time slider, and the overlays stay", () => {
  // `withOverlaysControl` is the overlay time slider: an embed whose organization keeps overlays
  // at the present instant still offers every overlay its cap admits, and no slider whose
  // instants would draw nothing.
  renderPanel({ ...config, withOverlaysControl: false });

  expect(cardByName(/^Weather$/)).toBeTruthy();
  expect(screen.queryByRole("slider")).toBeNull();
});

test("the timestamp slider shows where the time slider is offered, whatever the layers button's gate", () => {
  // The two gates are apart: a panel opened with the layers button's own gate off (by the bus,
  // or by a terrain list that names terrains) still offers the slider the configuration grants.
  renderPanel({ ...config, withLayersControl: false, withOverlaysControl: true });

  expect(screen.getByRole("slider")).toBeTruthy();
});

test("under an allowlist of points of interest and hillshade, and no time control, the panel lists those alone and no slider", () => {
  // What an Embedded Studio and a share view are held to: the catalog their credential reads
  // lists the admitted overlays, and the configuration is clamped to the organization's rules.
  renderPanel(
    clampStudioConfigToSafetyRules(config, {
      with_overlays: ["pois", "hillshade"],
      with_overlays_control: false,
    }),
  );

  // The hillshade switch, and no overlay card at all: the conditions category is not admitted.
  expect(screen.getByText("Hillshade")).toBeTruthy();
  expect(screen.queryByText("Slope angle")).toBeNull();
  expect(
    screen.queryAllByRole("radio").some((card) => /Weather|Slopes/.test(card.textContent ?? "")),
  ).toBe(false);
  expect(screen.queryByRole("slider")).toBeNull();
});

test("moving the timestamp slider commits an RFC3339 instant to the store", async () => {
  renderPanel();

  // A keyboard nudge moves the thumb and commits on key-up (Mantine fires
  // onChangeEnd then), writing a parseable instant into the store.
  const slider = screen.getByRole("slider");
  slider.focus();
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  fireEvent.keyUp(slider, { key: "ArrowRight" });

  await waitFor(() => {
    const value = screen.getByTestId("timestamp").textContent ?? "";
    expect(value).not.toBe("none");
    expect(Number.isNaN(Date.parse(value))).toBe(false);
  });
});

/**
 * TimestampPrimer writes an overlay instant into the store once the panel has mounted, where a
 * restored session's instant would already be, so a case can place the thumb.
 */
const TimestampPrimer = ({ iso }: { iso: string }) => {
  const setOverlayTimestamp = useUiStore((state) => state.setOverlayTimestamp);
  useEffect(() => {
    setOverlayTimestamp(iso);
  }, [iso, setOverlayTimestamp]);

  return null;
};

test("a nudge from now commits the instant one whole hour later", async () => {
  // Only the machine's clock is faked, which the studio's default clock reads: the panel lays
  // its window out around that clock's now on every render.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-05-26T12:00:00.000Z"));
  try {
    renderPanel();

    const slider = screen.getByRole("slider");
    slider.focus();
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    fireEvent.keyUp(slider, { key: "ArrowRight" });

    await waitFor(() => {
      expect(screen.getByTestId("timestamp").textContent).toBe("2026-05-26T13:00:00.000Z");
    });
  } finally {
    vi.useRealTimers();
  }
});

test("a release on the Now stop clears the pin, so the overlays follow the clock again", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-05-26T12:00:00.000Z"));
  try {
    // An instant pinned one hour ahead puts the thumb one stop past now.
    mountPanel({ before: <TimestampPrimer iso="2026-05-26T13:00:00.000Z" /> });

    const slider = screen.getByRole("slider");
    await waitFor(() => expect(slider.getAttribute("aria-valuenow")).toBe("72"));

    // One stop back is Now. Committed as the instant the clock read at this render, "now"
    // would be pinned from then on, and nothing in the panel would return the tiles, the
    // light and the zone windows to the clock.
    slider.focus();
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    fireEvent.keyUp(slider, { key: "ArrowLeft" });

    await waitFor(() => {
      expect(screen.getByTestId("timestamp").textContent).toBe("none");
    });
    expect(slider.getAttribute("aria-valuenow")).toBe("71");
  } finally {
    vi.useRealTimers();
  }
});

test("the thumb's label is its moment and its offset, joined as a metadata line", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-05-26T12:00:00.000Z"));
  try {
    joinedLabelParts.mockClear();
    mountPanel({ before: <TimestampPrimer iso="2026-05-26T18:00:00.000Z" />, probe: false });

    // The slider reads its label at each render, shown or not, so the parts were joined by the
    // render that placed the thumb.
    const slider = screen.getByRole("slider");
    await waitFor(() => expect(slider.getAttribute("aria-valuenow")).toBe("77"));
    act(() => slider.focus());

    const label = await screen.findByText(/· in 6 hours$/);
    const moment = (label.textContent ?? "").replace(/ · in 6 hours$/, "");
    expect(joinedLabelParts).toHaveBeenCalledWith([moment, "in 6 hours"]);
  } finally {
    vi.useRealTimers();
  }
});

test("a stored instant sits at its whole-hour offset, and the tooltip states it in hours or days", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-05-26T12:00:00.000Z"));
  try {
    // Hour 71 is now, so six hours ahead is 77. A whole day reads in days and 23 hours does not:
    // 23 hours ahead reads in hours, while exactly 24 hours ahead is tomorrow and 24 hours back
    // yesterday. Past a whole day the offset truncates toward now, so thirty hours ahead is still
    // tomorrow and fifty hours back two days ago.
    const cases = [
      { iso: "2026-05-26T18:00:00.000Z", relative: "in 6 hours", value: "77" },
      { iso: "2026-05-27T11:00:00.000Z", relative: "in 23 hours", value: "94" },
      { iso: "2026-05-27T12:00:00.000Z", relative: "tomorrow", value: "95" },
      { iso: "2026-05-27T18:00:00.000Z", relative: "tomorrow", value: "101" },
      { iso: "2026-05-25T12:00:00.000Z", relative: "yesterday", value: "47" },
      { iso: "2026-05-24T10:00:00.000Z", relative: "2 days ago", value: "21" },
    ];

    for (const { iso, relative, value } of cases) {
      mountPanel({ before: <TimestampPrimer iso={iso} />, probe: false });

      const slider = screen.getByRole("slider");
      await waitFor(() => expect(slider.getAttribute("aria-valuenow")).toBe(value));

      act(() => slider.focus());
      expect(await screen.findByText(new RegExp(`· ${relative}$`))).toBeTruthy();

      cleanup();
    }
  } finally {
    vi.useRealTimers();
  }
});

test("the slider's window is laid out around the studio clock's now", async () => {
  // A host that pins or replays time moves the window with it: the thumb's "now" is the clock's,
  // and a nudge commits the hour after the clock's now, wherever the machine's clock stands.
  const pinned = {
    seams: { clock: { ...systemClock(), now: () => Date.parse("2031-02-03T04:00:00.000Z") } },
  };
  mountPanel({ behavior: pinned });

  const slider = screen.getByRole("slider");
  expect(slider.getAttribute("aria-valuenow")).toBe("71");

  slider.focus();
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  fireEvent.keyUp(slider, { key: "ArrowRight" });

  await waitFor(() => {
    expect(screen.getByTestId("timestamp").textContent).toBe("2031-02-03T05:00:00.000Z");
  });
});

test.each([
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
])(
  "under a clock that reads no instant (%s) the scrubber stays at now, inert, and commits nothing",
  (_name, reading) => {
    // A replay clock built on an unparseable start reads no instant, so the window has none to
    // place the thumb against and none to commit. The panel renders all the same.
    const unreadable = { seams: { clock: { ...systemClock(), now: () => reading } } };
    mountPanel({
      before: <TimestampPrimer iso="2026-05-26T18:00:00.000Z" />,
      behavior: unreadable,
    });

    const slider = screen.getByRole("slider");
    expect(slider.getAttribute("aria-valuenow")).toBe(String(TIME_WINDOW_PAST_HOURS));
    expect(slider.closest("[data-disabled]")).not.toBeNull();

    // The thumb's tooltip has no absolute moment to state, so it is the relative offset alone.
    act(() => slider.focus());
    expect(document.querySelector(".mantine-Slider-label")?.textContent).toBe("Now");

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    fireEvent.keyUp(slider, { key: "ArrowRight" });
    expect(screen.getByTestId("timestamp").textContent).toBe("2026-05-26T18:00:00.000Z");
  },
);

test("under a clock that reads no instant the scrubber's padlock says why", async () => {
  // The slider goes inert; the sentence written for that state names the reason.
  mountPanel({ behavior: { seams: { clock: { ...systemClock(), now: () => Number.NaN } } } });

  expect(
    await screen.findByRole("img", {
      name: "The current time could not be read, so the time can't be changed.",
    }),
  ).toBeTruthy();
});

test("the slider spans the studio's forecast window: one stop per hour, a tick per day", () => {
  renderPanel();

  const slider = screen.getByRole("slider");
  expect(slider.getAttribute("aria-valuemin")).toBe("0");
  expect(slider.getAttribute("aria-valuenow")).toBe(String(TIME_WINDOW_PAST_HOURS));
  expect(slider.getAttribute("aria-valuemax")).toBe(
    String(TIME_WINDOW_PAST_HOURS + TIME_WINDOW_FUTURE_HOURS),
  );

  // A tick per day across the window, with now on one of them, and the labelled ones.
  expect(document.querySelectorAll(".mantine-Slider-mark")).toHaveLength(9);
  for (const label of ["-2d", "Now", "+2d", "+5d"]) {
    expect(screen.getByText(label), label).toBeTruthy();
  }
});

test("the slider's window is the studio's rule, and no figures of its own", async () => {
  // A window planted in the rule moves the slider with it, which a restated 71 and 215 would
  // not: the slider, a shared link's offset and the overlays' tiles hold one window. The tree is
  // imported again beside the panel, because a fresh module registry carries fresh contexts.
  vi.resetModules();
  vi.doMock("@mountaya/studio", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@mountaya/studio")>();

    return {
      ...actual,
      // One day back and two ahead, around the same now.
      timeSliderWindow: (nowMs: number) => {
        const startMs = nowMs - 24 * 3_600_000;

        return {
          dateAt: (value: number) => new Date(startMs + value * 3_600_000),
          maxValue: 72,
          nowValue: 24,
          startMs,
          valueAt: (iso: string | null) =>
            iso === null ? 24 : Math.round((Date.parse(iso) - startMs) / 3_600_000),
        };
      },
    };
  });

  try {
    const planted = await import("./StudioLayersPanel.js");
    const plantedHost = await import("../../host/components/MountayaStudioHost.js");
    const plantedElements = await import("@mountaya/elements-react");

    render(
      <QueryClientProvider client={new QueryClient()}>
        <MantineProvider>
          <plantedElements.MountayaElementsProvider>
            <plantedHost.MountayaStudioHost data={{ viewer: memberViewer() }}>
              <planted.StudioLayersPanel config={config} />
            </plantedHost.MountayaStudioHost>
          </plantedElements.MountayaElementsProvider>
        </MantineProvider>
      </QueryClientProvider>,
    );

    const slider = screen.getByRole("slider");
    expect(slider.getAttribute("aria-valuenow")).toBe("24");
    expect(slider.getAttribute("aria-valuemax")).toBe("72");
    // A tick per day of the planted window: one day back, now, and two days ahead.
    expect(document.querySelectorAll(".mantine-Slider-mark")).toHaveLength(4);
  } finally {
    vi.doUnmock("@mountaya/studio");
    vi.resetModules();
  }
});

test("the timestamp slider states no size of its own and rides the theme's compact tier", () => {
  // Mounted under a theme that registers a Slider size, because that is the only condition
  // under which the claim is observable: the point is that the scrubber pins NOTHING of its
  // own, so whatever the consumer's theme registers is what it draws at. A stock provider
  // registers nothing and the assertion would read the component's own default either way.
  renderPanel(config, { components: { Slider: { defaultProps: { size: "xs" } } } });

  // The scrubber restated size="md" + thumbSize={14}, leaving it visibly heavier than the xs
  // switches and segmented control it shares the panel with. Mantine resolves the registered
  // size into --slider-size on the root and derives the thumb from it, so both halves of the
  // override are observable rather than review-only.
  const root = screen.getByRole("slider").closest("[style*='--slider-size']");
  const style = root?.getAttribute("style") ?? "";
  expect(style).toContain("--slider-size-xs");
  expect(style).toContain("--slider-thumb-size: calc(var(--slider-size) * 2)");
});

test("an organization member gets the overlay grid, the enrichment switches, and the time scrubber", () => {
  renderPanel();

  expect(screen.getByText("Terrain")).toBeTruthy();
  expect(screen.getByText("Overlays")).toBeTruthy();
  expect(screen.getByText("Enrichment")).toBeTruthy();
  expect(screen.getByText("Time")).toBeTruthy();
  expect(screen.getByRole("slider")).toBeTruthy();
});

test("a viewer who does not hold the overlays sees them locked, rather than not at all", async () => {
  // The reader's own space and an organization without Map Studio: the catalog lists every
  // overlay there, and the panel shows the ones the space does not draw, so the reader knows they
  // exist and where they come from.
  mountPanel({ viewer: soloViewer() });

  // Terrain carries no membership gate, so every base map stays switchable.
  expect(screen.getByText("Topographic")).toBeTruthy();
  expect(screen.queryByTestId("layers-terrain-lock")).toBeNull();

  // Each of the three sections is drawn under a padlock that says why, and nothing in it fires:
  // no card, switch or slider can ask for a tile the API refuses.
  const reason =
    "Overlays, enrichments and the time come with Map Studio. Switch to an organization whose agreement includes it to use them.";
  for (const testId of [
    "layers-overlays-lock",
    "layers-enrichment-lock",
    "layers-timestamp-lock",
  ]) {
    expect(screen.getByTestId(testId)).toBeTruthy();
  }
  expect((await screen.findAllByRole("img", { name: reason })).length).toBe(3);

  expect((screen.getByTestId("picker-card-overlay-slopes") as HTMLButtonElement).disabled).toBe(
    true,
  );
  const hillshade = screen.getByRole("switch", { name: /Hillshade/i }) as HTMLInputElement;
  expect(hillshade.disabled).toBe(true);
  expect(screen.getByRole("slider").closest("[data-disabled]")).not.toBeNull();

  // A click on a locked card or switch changes nothing.
  fireEvent.click(screen.getByTestId("picker-card-overlay-slopes"));
  fireEvent.click(hillshade);
  await act(async () => {});
  expect(screen.getByTestId("overlay").textContent).toBe("none");
  expect(userEnrichments()).toEqual([]);
});

test("the co-pilot's lock keeps the scrubber's calendar, because it clears on its own", () => {
  renderDrivingPanel();

  // A transient lock hands back the rail the user was reading.
  expect(screen.getByText("Now")).toBeTruthy();
});

test("an organization member's panel locks nothing", () => {
  renderPanel();

  expect(screen.queryByTestId("layers-overlays-lock")).toBeNull();
  expect(screen.queryByTestId("layers-enrichment-lock")).toBeNull();
  expect(screen.queryByTestId("layers-timestamp-lock")).toBeNull();
  expect((screen.getByTestId("picker-card-overlay-slopes") as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("the terrain and overlay grids are radio groups named by their section's heading", () => {
  renderPanel();

  expect(screen.getByRole("radiogroup", { name: "Terrain" })).toBeTruthy();
  expect(screen.getByRole("radiogroup", { name: "Overlays" })).toBeTruthy();
});
