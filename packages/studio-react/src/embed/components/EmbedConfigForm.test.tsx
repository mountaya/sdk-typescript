// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  type EmbedConfig,
  type EmbeddedStudioDefaultProps,
  resolveEmbedDefaults,
} from "@mountaya/studio";

import type { EmbedLayerOptions } from "../hooks/useEmbedLayerOptions.js";
import { type DefaultView, emptyDefaultView } from "./DefaultViewControl.js";
import { EmbedConfigForm } from "./EmbedConfigForm.js";

/**
 * EmbedConfigForm is the grouped configuration rail. These tests cover the rail's
 * structural behavior independent of the snippet: every section starts collapsed,
 * each section's reset patches only its own fields and disables itself when the
 * section already equals its defaults, the Default view reset clears the captured
 * camera (and disables itself with no view), and the overlay allowlist renders the
 * catalog overlays grouped by category.
 */

// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * resetAt returns the section reset button at the given index, throwing when it is
 * absent so a wrong index fails loudly rather than clicking undefined. The section
 * resets share one accessible name, so a test targets a specific section's reset by
 * its position in the rail.
 */
const resetAt = (resets: readonly HTMLElement[], index: number): HTMLElement => {
  const reset = resets[index];
  if (!reset) {
    throw new Error(`no reset button at index ${index}`);
  }

  return reset;
};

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
  defaultView?: DefaultView;
  onDefaultViewReset?: () => void;
  onPatch?: (patch: Partial<EmbedConfig>) => void;
}

const renderForm = ({
  config = defaults,
  defaultView = emptyDefaultView,
  onDefaultViewReset = () => {},
  onPatch = () => {},
}: RenderOptions = {}) =>
  render(
    <Providers>
      <EmbedConfigForm
        config={config}
        defaults={defaults}
        defaultView={defaultView}
        layerOptions={layerOptions}
        onCaptureCamera={() => Promise.resolve()}
        onDefaultViewReset={onDefaultViewReset}
        onPatch={onPatch}
        safetyRules={undefined}
      />
    </Providers>,
  );

test("starts with every section collapsed", () => {
  renderForm();

  // Every section header is collapsed: its accordion control reports aria-expanded
  // false. (Mantine keeps panels mounted when collapsed, so collapse is read off the
  // control's expanded state, not the absence of its panel content.)
  // No Collection section: its toggles are organization clamps the server applies
  // to a collection-target embed, so the wizard has nothing to offer for them.
  for (const name of ["Appearance", "Default View", "Map Controls", "Profile Panel", "Layers"]) {
    expect(screen.getByRole("button", { name }).getAttribute("aria-expanded")).toBe("false");
  }
});

test("a section reset patches only that section's fields", () => {
  const onPatch = vi.fn();
  // The Map controls section differs from the defaults (streetview flipped on), so its
  // reset is active and returns just that section's fields.
  const config: EmbedConfig = { ...defaults, withStreetviewControl: true };
  renderForm({ config, onPatch });

  // The section resets exclude the Default view reset (which carries its own "Reset
  // default view" label), so in DOM order they are Appearance, Map controls, Profile
  // panel, Layers; Map controls is the second section reset, at index 1.
  const resets = screen.getAllByRole("button", { name: "Reset section" });
  fireEvent.click(resetAt(resets, 1));

  expect(onPatch).toHaveBeenCalledTimes(1);
  const patch = onPatch.mock.calls[0]?.[0];

  // The patch carries the Map controls fields (reset to the defaults) but none of the
  // Appearance fields: the reset is scoped to its own section.
  expect(patch).toHaveProperty("withStreetviewControl", false);
  expect(patch).toHaveProperty("withNavigationControl", true);
  expect(patch).not.toHaveProperty("terrain");
  expect(patch).not.toHaveProperty("preferredTheme");
});

test("a section reset is disabled when the section already equals its defaults", () => {
  renderForm();

  // With config === defaults, every section's reset is disabled (nothing to reset).
  for (const reset of screen.getAllByRole("button", { name: "Reset section" })) {
    expect((reset as HTMLButtonElement).disabled).toBe(true);
  }
});

test("the allowlist reset ignores order, so a reordered-but-equal list stays at defaults", () => {
  // The Layers section owns the allowlist fields; a reordered but equal list must
  // not count as a change, so the section's reset stays disabled.
  const reordered: EmbedConfig = {
    ...defaults,
    withOverlays: ["avalanche", "slopes"],
  };
  const defaultsWithOverlays: EmbedConfig = {
    ...defaults,
    withOverlays: ["slopes", "avalanche"],
  };
  render(
    <Providers>
      <EmbedConfigForm
        config={reordered}
        defaults={defaultsWithOverlays}
        defaultView={emptyDefaultView}
        layerOptions={layerOptions}
        onCaptureCamera={() => Promise.resolve()}
        onDefaultViewReset={() => {}}
        onPatch={() => {}}
        safetyRules={undefined}
      />
    </Providers>,
  );

  // The section resets (excluding the Default view reset) are Appearance, Map controls,
  // Profile panel, Layers; Layers is the fourth, at index 3. Its reset is
  // disabled because the lists match by contents.
  const resets = screen.getAllByRole("button", { name: "Reset section" });
  expect((resetAt(resets, 3) as HTMLButtonElement).disabled).toBe(true);
});

test("the Default view reset clears the captured camera", () => {
  const onDefaultViewReset = vi.fn();
  // A captured view makes the Default view reset active.
  renderForm({ defaultView: aView, onDefaultViewReset });

  // The Default view reset carries its own "Reset default view" label, distinct from
  // the section resets.
  fireEvent.click(screen.getByRole("button", { name: "Reset default view" }));

  expect(onDefaultViewReset).toHaveBeenCalledTimes(1);
});

test("the Default view reset is disabled when no view is captured", () => {
  renderForm({ defaultView: emptyDefaultView });

  expect(
    (screen.getByRole("button", { name: "Reset default view" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});
