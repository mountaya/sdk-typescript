// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  EMBED_CONFIG_FIELDS,
  type EmbedConfig,
  type EmbedConfigField,
  type EmbeddedStudioDefaultProps,
  type EmbedSafetyRules,
  resolveEmbedDefaults,
} from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";

import { useStudioLanguageMark } from "../../headless/providers/studio.js";
import type { EmbedLayerOptions } from "../hooks/useEmbedLayerOptions.js";

// A hook every render of a field's control calls once, wrapped where the control imports it:
// it still answers, and a case counts the renders by it.
vi.mock("../../headless/providers/studio.js", async (importOriginal) => {
  const studio = await importOriginal<typeof import("../../headless/providers/studio.js")>();

  return { ...studio, useStudioLanguageMark: vi.fn(studio.useStudioLanguageMark) };
});

const { EmbedFieldControl } = await import("./EmbedFieldControl.js");

/**
 * EmbedFieldControl renders one embed configuration field as the control its kind
 * calls for. These tests cover the controls that are not plain Selects: the base
 * map renders the terrain card grid, the map tint renders the light/dark card grid,
 * and the overlay allowlist renders an AllowlistField whose All / Specific select
 * adds a grouped MultiSelect that reports the slug. They render a single field
 * directly (no accordion Collapse) so the MultiSelect dropdown is reachable in
 * happy-dom.
 */

// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine MultiSelect reads matchMedia + the ResizeObserver to position its dropdown;
// happy-dom omits both, so stub them per test.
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

const Providers = ({ children }: { children: ReactNode }) => (
  <MantineProvider>{children}</MantineProvider>
);

// A minimal organization default_props the resolved EmbedConfig seeds from.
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

const defaultLayerOptions: EmbedLayerOptions = {
  overlayGroups: [
    {
      group: "Winter",
      items: [
        { label: "Slopes", value: "slopes" },
        { label: "Avalanche", value: "avalanche" },
      ],
    },
  ],
  terrains: [
    { label: "Topographic", value: "topo" },
    { label: "Satellite", value: "satellite" },
  ],
};

/**
 * fieldFor returns the descriptor for the given EmbedConfig key, throwing if the
 * shared descriptor list does not carry it (so a renamed key fails loudly).
 */
const fieldFor = (key: EmbedConfigField["key"]): EmbedConfigField => {
  const field = EMBED_CONFIG_FIELDS.find((descriptor) => descriptor.key === key);
  if (!field) {
    throw new Error(`no descriptor for ${key}`);
  }

  return field;
};

const renderField = (
  key: EmbedConfigField["key"],
  config: EmbedConfig,
  onPatch: (patch: Partial<EmbedConfig>) => void,
) =>
  render(
    <Providers>
      <EmbedFieldControl
        config={config}
        field={fieldFor(key)}
        layerOptions={defaultLayerOptions}
        onPatch={onPatch}
        safetyRules={undefined}
      />
    </Providers>,
  );

test("the base map renders the terrain card grid and selecting a card emits the slug", () => {
  const onPatch = vi.fn();
  renderField("terrain", defaults, onPatch);

  // The terrain field renders the card grid (not a Select), with a card per catalog
  // terrain under the shared picker-card testid.
  expect(screen.getByTestId("picker-card-embed-terrain-topo")).toBeTruthy();
  expect(screen.getByTestId("picker-card-embed-terrain-satellite")).toBeTruthy();

  fireEvent.click(screen.getByTestId("picker-card-embed-terrain-satellite"));

  expect(onPatch).toHaveBeenCalledWith({ terrain: "satellite" });
});

test("the map tint renders the light/dark card grid and selecting a card emits the tint", () => {
  const onPatch = vi.fn();
  renderField("terrainVariant", defaults, onPatch);

  expect(screen.getByTestId("picker-card-embed-tint-light")).toBeTruthy();
  expect(screen.getByTestId("picker-card-embed-tint-dark")).toBeTruthy();

  fireEvent.click(screen.getByTestId("picker-card-embed-tint-dark"));

  expect(onPatch).toHaveBeenCalledWith({ terrainVariant: "dark" });
});

/** allowlistModeSelect is the allowlist's select of its mode, the first of its comboboxes. */
const allowlistModeSelect = (): HTMLInputElement =>
  screen.getAllByRole("combobox")[0] as HTMLInputElement;

/**
 * allowlistPicker is the allowlist's picker of a specific set, the combobox beside the mode
 * select, there only while the mode is Specific.
 */
const allowlistPicker = (): HTMLInputElement => {
  const picker = screen.getAllByRole("combobox")[1];
  if (!(picker instanceof HTMLInputElement)) {
    throw new Error("expected the picker of a specific set");
  }

  return picker;
};

/** chooseSpecific opens the allowlist's mode select and picks Specific. */
const chooseSpecific = async () => {
  fireEvent.click(allowlistModeSelect());
  fireEvent.click(await screen.findByRole("option", { name: "Specific" }));
};

test("the overlay allowlist renders grouped options and selecting one emits the slug", async () => {
  const onPatch = vi.fn();
  // The default withOverlays is empty, which the display-variant AllowlistField reads as All
  // (show every overlay), so the picker starts away: choose Specific to show and open it.
  renderField("withOverlays", defaults, onPatch);
  await chooseSpecific();

  // Open the grouped overlay MultiSelect by clicking its combobox input, the one beside the
  // mode select in this single-field render.
  fireEvent.click(allowlistPicker());

  // Both overlays render as options, organized under their category group label.
  const options = screen.getAllByRole("option");
  const labels = options.map((option) => option.textContent);
  expect(labels).toContain("Slopes");
  expect(labels).toContain("Avalanche");
  expect(screen.getByText("Winter")).toBeTruthy();

  // Selecting an overlay reports it as the withOverlays allowlist.
  const slopes = options.find((option) => option.textContent === "Slopes");
  if (!slopes) {
    throw new Error("expected a Slopes option");
  }

  fireEvent.click(slopes);

  expect(onPatch).toHaveBeenCalledWith({ withOverlays: ["slopes"] });
});

test("the terrain and overlay allowlists stay live whatever the time slider says", () => {
  // `withOverlaysControl` is the overlay time slider: it decides when an overlay draws, never
  // which overlays the picker offers, so switching it off leaves both lists to configure. The
  // terrain list in particular is what raises the picker for an embed whose cap offers none.
  for (const withOverlaysControl of [false, true]) {
    for (const key of ["withOverlays", "withTerrains"] as const) {
      renderField(key, { ...defaults, withOverlaysControl }, () => {});
      expect(allowlistModeSelect().disabled, `${key}, slider ${withOverlaysControl}`).toBe(false);
      cleanup();
    }
  }
});

test("the terrain allowlist stays live under a cap that admits no overlay", () => {
  render(
    <Providers>
      <EmbedFieldControl
        config={defaults}
        field={fieldFor("withTerrains")}
        layerOptions={defaultLayerOptions}
        onPatch={() => {}}
        safetyRules={{ with_overlays: [], with_overlays_control: false }}
      />
    </Providers>,
  );

  expect(allowlistModeSelect().disabled).toBe(false);
});

test("each allowlist prompts for its own layer kind rather than a shared terrains-or-overlays hint", async () => {
  // The overlay and terrain allowlists carry single-kind placeholders, so a publisher
  // configuring one reads the matching prompt rather than one "terrains or overlays"
  // prompt naming both.
  renderField("withOverlays", defaults, () => {});
  await chooseSpecific();
  expect(allowlistPicker().placeholder).toBe("Select overlays…");

  cleanup();

  renderField("withTerrains", defaults, () => {});
  await chooseSpecific();
  expect(allowlistPicker().placeholder).toBe("Select terrains…");
});

test("a selected-but-dropped overlay slug stays selectable via the uncategorized group", () => {
  const onPatch = vi.fn();
  // The config selects an overlay the catalog groups no longer list; the hook would
  // surface it in a trailing uncategorized group. Render that resilient shape and
  // assert it stays selectable (its slug label shows as a pill).
  const layerOptions: EmbedLayerOptions = {
    overlayGroups: [
      ...defaultLayerOptions.overlayGroups,
      { group: "Other", items: [{ label: "ghost-overlay", value: "ghost-overlay" }] },
    ],
    terrains: defaultLayerOptions.terrains,
  };
  const config: EmbedConfig = {
    ...defaults,
    withOverlays: ["ghost-overlay"],
    withOverlaysControl: true,
  };

  render(
    <Providers>
      <EmbedFieldControl
        config={config}
        field={fieldFor("withOverlays")}
        layerOptions={layerOptions}
        onPatch={onPatch}
        safetyRules={undefined}
      />
    </Providers>,
  );

  // The dropped slug is selected and named in the picker's summary under its own spelling
  // rather than dropped, so the publisher can still see and remove it.
  expect(screen.getByTitle("ghost-overlay")).toBeTruthy();
});

/** The words a safety-restricted control explains itself with, in the default copy. */
const SAFETY_RESTRICTED = studioStrings.en.embed.safetyRestricted;

/** An organization whose enforced cap permits no overlay in an embed, where a new one starts. */
const rulesPermittingNoOverlay: EmbedSafetyRules = { with_overlays: [] };

/**
 * renderOverlays renders the overlay allowlist with the given safety rules, and the grouped
 * options the hook would resolve under them.
 */
const renderOverlays = (
  safetyRules: EmbedSafetyRules,
  overlayGroups: EmbedLayerOptions["overlayGroups"],
  withOverlays: string[],
  onPatch: (patch: Partial<EmbedConfig>) => void = () => {},
) =>
  render(
    <Providers>
      <EmbedFieldControl
        config={{ ...defaults, withOverlays, withOverlaysControl: true }}
        field={fieldFor("withOverlays")}
        layerOptions={{ overlayGroups, terrains: defaultLayerOptions.terrains }}
        onPatch={onPatch}
        safetyRules={safetyRules}
      />
    </Providers>,
  );

test("the overlay allowlist disables and says why when the org's cap permits no overlay", () => {
  // Under an empty cap the hook offers no overlay at all, so there is nothing to choose.
  // The field says why in the words a restricted switch uses, rather than showing an All
  // that reads as every overlay being on offer.
  renderOverlays(rulesPermittingNoOverlay, [], []);

  expect(screen.getByText(SAFETY_RESTRICTED)).toBeTruthy();
  expect(allowlistModeSelect().disabled).toBe(true);

  cleanup();

  // The control: a cap holding the wildcard permits every overlay, so the same field
  // carries no note and its mode select is live.
  renderOverlays({ with_overlays: ["*"] }, defaultLayerOptions.overlayGroups, []);

  expect(screen.queryByText(SAFETY_RESTRICTED)).toBeNull();
  expect(allowlistModeSelect().disabled).toBe(false);
});

test("the overlay allowlist stays live under an empty cap while an overlay is left to clear", async () => {
  const onPatch = vi.fn();
  // The config still selects an overlay the cap now excludes, which the hook keeps in the
  // trailing group. The field says why nothing else is offered, and stays live so the
  // publisher can clear it.
  renderOverlays(
    rulesPermittingNoOverlay,
    [{ group: "Other", items: [{ label: "slopes", value: "slopes" }] }],
    ["slopes"],
    onPatch,
  );

  expect(screen.getByText(SAFETY_RESTRICTED)).toBeTruthy();
  expect(allowlistModeSelect().disabled).toBe(false);
  expect(allowlistPicker().disabled).toBe(false);

  // The overlay is taken out by unchecking it in the picker's dropdown.
  fireEvent.click(allowlistPicker());
  fireEvent.click(await screen.findByRole("option", { name: "slopes" }));
  expect(onPatch).toHaveBeenCalledWith({ withOverlays: [] });
});

test("the analysis and pace switches disable when the elevation chart is off, and say why", () => {
  // Both are read AGAINST the curve (the bars are revealed by hovering it and aligned to
  // its distance axis, the pace field re-times the figures it is drawn from), so with the
  // chart off neither is configurable. The tooltip names the control to turn on rather
  // than leaving a greyed switch with no reason, which is indistinguishable from a bug.
  for (const key of ["withProfileAnalysis", "withProfilePaceControl"] as const) {
    renderField(key, { ...defaults, withProfileElevation: false }, () => {});

    expect((screen.getByRole("switch") as HTMLInputElement).disabled, `${key} is enabled`).toBe(
      true,
    );
    // The tooltip naming the blocking control is NOT asserted here. It is a Mantine
    // hover surface that renders nothing until it opens, which is why the
    // safety-restricted tooltip beside it is not asserted in this file either. That the
    // blocking key resolves to a label a publisher can act on is pinned where it is
    // deterministic, in fieldDependencies.test.ts.

    cleanup();
  }

  // The control: with the chart ON the same switches are live, so the assertions
  // above are about the dependency rather than about these fields never being editable.
  for (const key of ["withProfileAnalysis", "withProfilePaceControl"] as const) {
    renderField(key, { ...defaults, withProfileElevation: true }, () => {});

    expect((screen.getByRole("switch") as HTMLInputElement).disabled, `${key} is disabled`).toBe(
      false,
    );

    cleanup();
  }
});

/** How many times a field's control has rendered so far, in the tree a case mounted. */
const controlRenders = (): number => vi.mocked(useStudioLanguageMark).mock.calls.length;

/** fieldTree is one field's control over `config`, with every other prop held to one identity. */
const fieldTree = (key: EmbedConfigField["key"], config: EmbedConfig, onPatch: () => void) => (
  <Providers>
    <EmbedFieldControl
      config={config}
      field={fieldFor(key)}
      layerOptions={defaultLayerOptions}
      onPatch={onPatch}
      safetyRules={undefined}
    />
  </Providers>
);

test("a control is not rendered again by a patch of a field it reads nothing of", () => {
  // Every patch hands the form a new configuration, and the form hands it to every control.
  const onPatch = vi.fn();
  const { rerender } = render(fieldTree("withStreetviewControl", defaults, onPatch));
  const rendered = controlRenders();

  rerender(fieldTree("withStreetviewControl", { ...defaults, segmentsColor: "#ff0000" }, onPatch));
  rerender(fieldTree("withStreetviewControl", { ...defaults, terrain: "satellite" }, onPatch));

  expect(controlRenders()).toBe(rendered);
});

/** Another value each field of the configuration can hold, by its key. */
const otherValues: EmbedConfig = {
  ...defaults,
  preferredLanguage: "fr",
  preferredTheme: "dark",
  preferredUnitLength: "imperial",
  preferredUnitPace: "per-distance",
  preferredUnitSlope: "percentage",
  preferredUnitTemperature: "fahrenheit",
  segmentsColor: "#ff0000",
  terrain: "satellite",
  terrainVariant: "dark",
  withAccessRestrictions: true,
  withOverlays: ["slopes"],
  withTerrains: ["satellite"],
};

/** withKeyChanged is `config` with one key at another value: a switch flipped, or the value above. */
const withKeyChanged = (config: EmbedConfig, key: EmbedConfigField["key"]): EmbedConfig => {
  const value = config[key];

  return { ...config, [key]: typeof value === "boolean" ? !value : otherValues[key] };
};

/** withoutMintedIds takes the ids Mantine and React mint per mount out of a string. */
const withoutMintedIds = (text: string): string =>
  text.replace(/mantine-[A-Za-z0-9]+|[:«_]r_?[A-Za-z0-9]+[:»_]/g, "id");

/**
 * drawnBy reads what a mounted control draws, as a string two mounts of one control over one
 * configuration share: the ids minted per mount are taken out, and each element's attributes
 * are listed in one order, since an attribute a later render adds is serialized after the ones
 * the mount wrote.
 */
const drawnBy = (node: Element): string => {
  const attributes = [...node.attributes]
    .map((attribute) => `${attribute.name}="${withoutMintedIds(attribute.value)}"`)
    .sort();
  const children = [...node.childNodes].map((child) =>
    child instanceof Element ? drawnBy(child) : withoutMintedIds(child.textContent ?? ""),
  );

  return `<${node.tagName} ${attributes.join(" ")}>${children.join("")}</${node.tagName}>`;
};

/** freshlyDrawn mounts one field's control over `config`, reads what it draws, and unmounts it. */
const freshlyDrawn = (key: EmbedConfigField["key"], config: EmbedConfig): string => {
  const mounted = render(fieldTree(key, config, () => {}));
  const drawn = drawnBy(mounted.container);
  mounted.unmount();

  return drawn;
};

/**
 * How long the case below may take, in milliseconds: it mounts every field's control over every
 * key changed, which is a few hundred mounts.
 */
const EVERY_FIELD_OVER_EVERY_KEY_MS = 60_000;

test(
  "a control drawn again after any one key changed draws what a fresh mount over it draws",
  () => {
    // The control compares two configurations by the keys it reads. A read left out of that
    // list would keep the control on what it drew before: this holds every field over every key.
    const onPatch = vi.fn();
    // The layers button on, so an allowlist that reads it is drawn enabled before it is flipped.
    const base: EmbedConfig = { ...defaults, withOverlaysControl: true };
    const stale: string[] = [];

    for (const field of EMBED_CONFIG_FIELDS) {
      const drawnOverBase = freshlyDrawn(field.key, base);

      for (const changed of EMBED_CONFIG_FIELDS) {
        // A control's own key is what it is compared by first, and the cases above hold what
        // each draws for it. A switch and an allowlist also hold state of their own across a
        // change of their value, which a fresh mount does not have.
        if (changed.key === field.key) {
          continue;
        }

        const next = withKeyChanged(base, changed.key);
        const drawnFresh = freshlyDrawn(field.key, next);
        if (drawnFresh === drawnOverBase) {
          // The key changes nothing this control draws, so a control left as it was is right.
          continue;
        }

        const mounted = render(fieldTree(field.key, base, onPatch));
        mounted.rerender(fieldTree(field.key, next, onPatch));
        if (drawnBy(mounted.container) !== drawnFresh) {
          stale.push(`${field.key} after ${changed.key}`);
        }
        mounted.unmount();
      }
    }

    expect(stale).toEqual([]);
  },
  EVERY_FIELD_OVER_EVERY_KEY_MS,
);

test("a control is rendered again by a patch of a field it reads beside its own", () => {
  const onPatch = vi.fn();

  // A switch waits on the fields it depends on, and says which one is off.
  const dependent = render(fieldTree("withProfileAnalysis", defaults, onPatch));
  expect(screen.getByRole("switch").hasAttribute("disabled")).toBe(false);
  dependent.rerender(
    fieldTree("withProfileAnalysis", { ...defaults, withProfileElevation: false }, onPatch),
  );
  expect(screen.getByRole("switch").hasAttribute("disabled")).toBe(true);
  dependent.unmount();

  // A unit picker words its cards in the length system the configuration selects.
  const pace = render(fieldTree("preferredUnitPace", defaults, onPatch));
  const metric = drawnBy(pace.container);
  pace.rerender(
    fieldTree("preferredUnitPace", { ...defaults, preferredUnitLength: "imperial" }, onPatch),
  );
  expect(drawnBy(pace.container)).not.toBe(metric);
});
