import { expect, test } from "vite-plus/test";

import {
  clampConfigToFieldDependencies,
  EMBED_CONFIG_FIELDS,
  type EmbedConfig,
  embedFieldDependencies,
  fieldDependenciesUnmet,
  resolveEmbedDefaults,
} from "../../index.js";
import type { EmbeddedStudioDefaultProps } from "../../rules/types.js";
import { enStrings } from "../../strings/rules/en.js";

/**
 * withChart is a resolved config with every profile section on, which is the state a
 * dependency is invisible in: nothing is blocked, so a clamp that did nothing would pass
 * every assertion made against it alone.
 */
const withChart = (props: Partial<EmbeddedStudioDefaultProps> = {}): EmbedConfig =>
  resolveEmbedDefaults({
    preferred_language: "en",
    preferred_theme: "light",
    preferred_unit_length: "metric",
    preferred_unit_pace: "per-time",
    preferred_unit_slope: "degrees",
    preferred_unit_temperature: "celsius",
    segments_color: "",
    terrain: "topo",
    terrain_variant: "light",
    with_collection_itineraries: true,
    with_collection_zones: true,
    with_directions_control: true,
    with_download_control: true,
    with_navigation_control: true,
    with_overlays: [],
    with_overlays_control: true,
    with_preferences_control: true,
    with_profile_analysis: true,
    with_profile_characteristics: true,
    with_profile_elevation: true,
    with_profile_pace_control: true,
    with_streetview_control: true,
    with_terrains: [],
    ...props,
  } as EmbeddedStudioDefaultProps);

test("every dependency names a field the descriptor list actually carries", () => {
  // The pairing is read by the wizard to name the control a publisher must turn on, off
  // the descriptor list. A dependency on a key no descriptor carries would disable a
  // switch and leave its tooltip empty, which is the one failure mode a greyed control
  // must not have.
  const keys = new Set(EMBED_CONFIG_FIELDS.map((field) => field.key));

  for (const [dependent, required] of Object.entries(embedFieldDependencies)) {
    expect(keys, `${dependent} is not a rendered field`).toContain(dependent);
    for (const field of required) {
      expect(keys, `${dependent} depends on ${field}`).toContain(field);
    }
  }
});

test("a blocked switch can name the control to turn on, in that control's own words", () => {
  // The wizard disables a dependent switch and explains it by naming the blocking field
  // through the descriptor list and the shared field copy. A dependency on a field with
  // no published label would leave a greyed switch with an empty tooltip, which reads as
  // a bug rather than as an instruction, so both halves are pinned here, where they
  // resolve deterministically, rather than through a Mantine tooltip that renders
  // nothing until it is hovered.
  for (const required of Object.values(embedFieldDependencies).flat()) {
    const descriptor = EMBED_CONFIG_FIELDS.find((field) => field.key === required);

    expect(descriptor, `${required} carries no descriptor`).toBeDefined();
    expect(
      enStrings.embed.fields[descriptor?.param as keyof typeof enStrings.embed.fields],
      `${required} has no label for a tooltip to name`,
    ).toBeTruthy();
  }

  // A control waiting on TWO is told about both, joined into one sentence, rather than
  // being sent back for a second round after the publisher fixes the first.
  const both = ['"Elevation graph"', '"Characteristics"'].join(
    enStrings.embed.requiresFieldSeparator,
  );

  expect(enStrings.embed.requiresField(both)).toContain("Elevation graph");
  expect(enStrings.embed.requiresField(both)).toContain("Characteristics");
});

test("nothing is blocked while the whole profile is on", () => {
  // The control. Every assertion below is about a field being forced off, and all of them
  // would pass against a clamp that simply forced everything off always.
  const config = withChart();

  expect(fieldDependenciesUnmet("withProfileAnalysis", config)).toEqual([]);
  expect(fieldDependenciesUnmet("withProfilePaceControl", config)).toEqual([]);
  expect(clampConfigToFieldDependencies(config)).toEqual(config);
});

test("the chart being off blocks the analysis and the pace control, and names why", () => {
  const config = withChart({ with_profile_elevation: false });

  // The BLOCKING KEYS rather than a boolean, so the wizard can say which switch to turn on.
  expect(fieldDependenciesUnmet("withProfileAnalysis", config)).toEqual(["withProfileElevation"]);
  expect(fieldDependenciesUnmet("withProfilePaceControl", config)).toContain(
    "withProfileElevation",
  );
});

test("the characteristics row blocks the pace control and nothing else", () => {
  // The pace field renders IN that row, beside the segment chooser, so with the row gone
  // it has nowhere to sit. The analysis bars are their own strip below the chart and do
  // not care, which is what makes this a per-field dependency rather than a profile-wide
  // one.
  const config = withChart({ with_profile_characteristics: false });

  expect(fieldDependenciesUnmet("withProfilePaceControl", config)).toEqual([
    "withProfileCharacteristics",
  ]);
  expect(fieldDependenciesUnmet("withProfileAnalysis", config)).toEqual([]);

  const clamped = clampConfigToFieldDependencies(config);
  expect(clamped.withProfilePaceControl).toBe(false);
  expect(clamped.withProfileAnalysis).toBe(true);
});

test("a pace control waiting on both is told about both", () => {
  // Naming one of two sends the publisher back for a second round: they turn the chart on
  // and the switch is still grey.
  const unmet = fieldDependenciesUnmet(
    "withProfilePaceControl",
    withChart({ with_profile_characteristics: false, with_profile_elevation: false }),
  );

  expect(unmet).toContain("withProfileElevation");
  expect(unmet).toContain("withProfileCharacteristics");
});

test("the clamp forces the dependents off rather than only disabling their switches", () => {
  // The half that keeps the wizard honest. Disabling a switch and leaving its value true
  // emits an embed whose analysis is on and whose chart is off (the exact combination
  // this rule exists to prevent) while the form looks correct.
  const clamped = clampConfigToFieldDependencies(withChart({ with_profile_elevation: false }));

  expect(clamped.withProfileAnalysis).toBe(false);
  expect(clamped.withProfilePaceControl).toBe(false);

  // And it touches nothing else: a clamp that reset the whole profile section would pass
  // the two assertions above.
  expect(clamped.withProfileCharacteristics).toBe(true);
  expect(clamped.withDownloadControl).toBe(true);
});

test("turning the chart back on does not recheck what it unchecked", () => {
  // Stated because the opposite is a defensible design and is NOT the one taken: a box
  // that silently rechecks itself is a worse surprise than one the publisher sets again.
  const off = clampConfigToFieldDependencies(withChart({ with_profile_elevation: false }));
  const backOn = clampConfigToFieldDependencies({ ...off, withProfileElevation: true });

  expect(backOn.withProfileAnalysis).toBe(false);
  expect(backOn.withProfilePaceControl).toBe(false);
});

test("the clamp is idempotent and returns the same object when nothing moves", () => {
  // Reference stability matters here: the wizard runs this on every patch inside a
  // setState, so a clamp that rebuilt the config each time would rerender the whole form
  // on a keystroke in an unrelated field.
  const config = withChart();

  expect(clampConfigToFieldDependencies(config)).toBe(config);

  const clamped = clampConfigToFieldDependencies(withChart({ with_profile_elevation: false }));
  expect(clampConfigToFieldDependencies(clamped)).toBe(clamped);
});
