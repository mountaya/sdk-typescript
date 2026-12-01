// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  EMBED_SECTION_ORDER,
  type EmbedConfig,
  type EmbeddedStudioDefaultProps,
  type EmbedElement,
  embedElementSectionFields,
  resolveEmbedDefaults,
} from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";

import type { EmbedLayerOptions } from "../hooks/useEmbedLayerOptions.js";
import { type DefaultView, emptyDefaultView } from "./DefaultViewControl.js";
import { EmbedConfigForm, EmbedDefaultViewSection, EmbedSectionReset } from "./EmbedConfigForm.js";

/**
 * EmbedConfigForm is ONE section of an embed's configuration, opened by a row of the wizard's
 * list. These tests cover the section independent of the snippet: its heading says what it is
 * and what it changes, it draws the fields the open element reads of its group and no other, its
 * reset patches only those fields and disables itself when they already equal their defaults,
 * and the default-view section's reset clears the captured camera.
 */

// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/** The words the sections say, in the language these cases render in. */
const words = studioStrings.en.embed;

/** A section of the form: a configuration group a publisher sets per embed. */
type Section = "appearance" | "controls" | "layers" | "profile";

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

// A minimal organization default_props the resolved EmbedConfig seeds from. Every field is set
// so resolveEmbedDefaults yields a fully-resolved config with no fallbacks in play.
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
const aView: DefaultView = { bearing: 30, center: [6.1, 45.6], pitch: 20, zoom: 12 };

// A grouped layer catalog the layer controls render from: one terrain and one overlay
// category holding two overlays.
const layerOptions: EmbedLayerOptions = {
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
 * Providers wraps the form in the Mantine theme, the only context the form depends on,
 * so these structural tests mount in isolation, under no studio provider.
 */
const Providers = ({ children }: { children: ReactNode }) => (
  <MantineProvider>{children}</MantineProvider>
);

interface RenderOptions {
  config?: EmbedConfig;
  defaults?: EmbedConfig;
  element?: EmbedElement;
  onPatch?: (patch: Partial<EmbedConfig>) => void;
  section?: Section;
}

const renderForm = ({
  config = defaults,
  defaults: fallback = defaults,
  element = "map",
  onPatch = () => {},
  section = "controls",
}: RenderOptions = {}) =>
  render(
    <Providers>
      <EmbedConfigForm
        config={config}
        defaults={fallback}
        element={element}
        layerOptions={layerOptions}
        onPatch={onPatch}
        safetyRules={undefined}
        section={section}
      />
    </Providers>,
  );

/** The section's one reset, by the name every section's reset shares. */
const reset = (): HTMLButtonElement =>
  screen.getByRole("button", { name: words.reset.section.title });

/** The label of each field the section draws: one switch's, or one labelled control's. */
const fieldLabels = (section: Section, element: EmbedElement): string[] =>
  embedElementSectionFields(element, section).map(
    (field) => words.fields[field.param as keyof typeof words.fields],
  );

test.each(EMBED_SECTION_ORDER.filter((section): section is Section => section !== "collection"))(
  "the %s section opens on its name and the sentence saying what it changes",
  (section) => {
    renderForm({ section });

    expect(screen.getByRole("heading", { level: 3, name: words.sections[section] })).toBeTruthy();
    expect(screen.getByText(words.sectionHelp[section])).toBeTruthy();
  },
);

/**
 * The label of every field a rendered section draws, in the order it draws them: a switch's own
 * label, or the label over a control. Each is read once, since Mantine writes a Select's label
 * twice under happy-dom.
 */
const drawnLabels = (container: HTMLElement): string[] => [
  ...new Set(
    [...container.querySelectorAll(".mantine-Switch-label, .mantine-InputWrapper-label")].map(
      (label) => label.textContent ?? "",
    ),
  ),
];

test.each(EMBED_SECTION_ORDER.filter((section): section is Section => section !== "collection"))(
  "the %s section draws the map every field of its group, and no field of another",
  (section) => {
    const { container } = renderForm({ section });
    const own = fieldLabels(section, "map");

    // Exactly the group's fields, in the group's order: a section is its own group and nothing
    // else, and a field added to the group surfaces here with no layout to restate.
    expect(own.length).toBeGreaterThan(0);
    expect(drawnLabels(container)).toEqual(own);
  },
);

test("a table's appearance is its language and its distance units, and nothing of the map's", () => {
  for (const element of ["segment-table", "waypoint-table"] as const) {
    const { container } = renderForm({ element, section: "appearance" });

    // The theme, the terrain and the segment colour are the map's: a table draws no map, and
    // takes its look from the page it stands in.
    expect(drawnLabels(container)).toEqual([
      words.fields.preferred_language,
      words.fields.preferred_unit_length,
    ]);
    cleanup();
  }
});

test("a table's appearance says what a table's appearance is", () => {
  renderForm({ element: "segment-table", section: "appearance" });

  expect(screen.getByText(words.sectionHelp.appearanceTable)).toBeTruthy();
  expect(screen.queryByText(words.sectionHelp.appearance)).toBeNull();
});

test("a field's control reports its change as a one-key patch", () => {
  const onPatch = vi.fn();
  renderForm({ onPatch, section: "controls" });

  // A switch is named by its label and the sentence under it, so it is found by how it opens.
  fireEvent.click(
    screen.getByRole("switch", { name: new RegExp(`^${words.fields.with_download_control}`) }),
  );

  expect(onPatch).toHaveBeenCalledExactlyOnceWith({ withDownloadControl: true });
});

test("a section reset patches only that section's fields", () => {
  const onPatch = vi.fn();
  // The Map controls section differs from the defaults (streetview flipped on), so its
  // reset is active and returns just that section's fields.
  const config: EmbedConfig = { ...defaults, withStreetviewControl: true };
  renderForm({ config, onPatch, section: "controls" });

  fireEvent.click(reset());

  expect(onPatch).toHaveBeenCalledTimes(1);
  const patch = onPatch.mock.calls[0]?.[0];

  // The patch carries the Map controls fields (reset to the defaults) but none of the
  // Appearance fields: the reset is scoped to its own section.
  expect(patch).toHaveProperty("withStreetviewControl", false);
  expect(patch).toHaveProperty("withNavigationControl", true);
  expect(patch).not.toHaveProperty("terrain");
  expect(patch).not.toHaveProperty("preferredTheme");
});

test("a table's reset returns the fields a table reads, and leaves the map's where they stand", () => {
  const onPatch = vi.fn();
  // The publisher set the map's theme, then opened a table and changed its units. Resetting
  // the table's appearance must not undo a choice made for the map.
  const config: EmbedConfig = {
    ...defaults,
    preferredTheme: "dark",
    preferredUnitLength: "imperial",
  };
  renderForm({ config, element: "segment-table", onPatch, section: "appearance" });

  fireEvent.click(reset());

  expect(onPatch).toHaveBeenCalledExactlyOnceWith({
    preferredLanguage: "en",
    preferredUnitLength: "metric",
  });
});

test("a section reset is disabled when the section already equals its defaults", () => {
  for (const section of ["appearance", "controls", "layers", "profile"] as const) {
    renderForm({ section });

    // With config === defaults there is nothing to return to.
    expect(reset().disabled, section).toBe(true);
    cleanup();
  }
});

test("a change in another section leaves this section's reset disabled", () => {
  renderForm({ config: { ...defaults, withStreetviewControl: true }, section: "appearance" });

  expect(reset().disabled).toBe(true);
});

test("a table's reset is disabled by a change only the map reads", () => {
  // The theme is the map's field. Over a table it is no change of the table's, so the table's
  // reset has nothing to return to.
  renderForm({
    config: { ...defaults, preferredTheme: "dark" },
    element: "waypoint-table",
    section: "appearance",
  });

  expect(reset().disabled).toBe(true);
});

test("the allowlist reset ignores order, so a reordered-but-equal list stays at defaults", () => {
  // The Layers section owns the allowlist fields; a reordered but equal list must
  // not count as a change, so the section's reset stays disabled.
  renderForm({
    config: { ...defaults, withOverlays: ["avalanche", "slopes"] },
    defaults: { ...defaults, withOverlays: ["slopes", "avalanche"] },
    section: "layers",
  });

  expect(reset().disabled).toBe(true);
});

test("the reset's tooltip names the act over what it returns to", async () => {
  render(
    <Providers>
      <EmbedSectionReset
        description="Show the table's default columns again."
        disabled={false}
        onClick={() => {}}
        title="Reset columns"
      />
    </Providers>,
  );

  // Named by its title, so every section's reset is found the same way.
  const button = screen.getByRole("button", { name: "Reset columns" });
  fireEvent.mouseEnter(button);

  expect(await screen.findByText("Show the table's default columns again.")).toBeTruthy();
});

test("a reset with nothing to return to is disabled and acts on nothing", () => {
  const onClick = vi.fn();
  render(
    <Providers>
      <EmbedSectionReset description="…" disabled onClick={onClick} title="Reset section" />
    </Providers>,
  );

  const button = screen.getByRole("button", { name: "Reset section" });
  fireEvent.click(button);

  expect(button).toHaveProperty("disabled", true);
  expect(onClick).not.toHaveBeenCalled();
});

interface DefaultViewOptions {
  defaultView?: DefaultView;
  onCaptureCamera?: () => Promise<void>;
  onDefaultViewReset?: () => void;
}

const renderDefaultView = ({
  defaultView = emptyDefaultView,
  onCaptureCamera = () => Promise.resolve(),
  onDefaultViewReset = () => {},
}: DefaultViewOptions = {}) =>
  render(
    <Providers>
      <EmbedDefaultViewSection
        defaultView={defaultView}
        onCaptureCamera={onCaptureCamera}
        onDefaultViewReset={onDefaultViewReset}
      />
    </Providers>,
  );

test("the default view opens on its name and how a view is captured", () => {
  renderDefaultView();

  expect(screen.getByRole("heading", { level: 3, name: words.sections.defaultView })).toBeTruthy();
  // The instruction is the section's sentence, said once: the control under it repeats none.
  expect(screen.getAllByText(words.defaultView.help)).toHaveLength(1);
});

test("the Default view reset clears the captured camera", () => {
  const onDefaultViewReset = vi.fn();
  // A captured view makes the Default view reset active.
  renderDefaultView({ defaultView: aView, onDefaultViewReset });

  // The Default view reset carries its own "Reset default view" label, distinct from
  // the section resets.
  fireEvent.click(screen.getByRole("button", { name: words.reset.defaultView.title }));

  expect(onDefaultViewReset).toHaveBeenCalledTimes(1);
});

test("the Default view reset is disabled when no view is captured", () => {
  renderDefaultView({ defaultView: emptyDefaultView });

  expect(screen.getByRole("button", { name: words.reset.defaultView.title })).toHaveProperty(
    "disabled",
    true,
  );
});

test("a view captured on one channel alone is a view to clear", () => {
  // The reset reads every channel: a zoom with no centre is still a camera the embed opens on.
  renderDefaultView({ defaultView: { ...emptyDefaultView, zoom: 11 } });

  expect(screen.getByRole("button", { name: words.reset.defaultView.title })).toHaveProperty(
    "disabled",
    false,
  );
});

test("capturing asks the wizard for the preview's camera", async () => {
  const onCaptureCamera = vi.fn(() => Promise.resolve());
  renderDefaultView({ onCaptureCamera });

  fireEvent.click(screen.getByRole("button", { name: words.defaultView.capture }));

  expect(onCaptureCamera).toHaveBeenCalledTimes(1);
  // The control awaits the capture: let it settle inside the test.
  await screen.findByRole("button", { name: words.defaultView.capture });
});
