import { Stack, Text } from "@mantine/core";
import { useEffect, useId, useState } from "react";

import { defaultUnits } from "@mountaya/elements/profile";
import { languageSchema, type RestLanguage, resolveViewerUnits } from "@mountaya/studio";
import {
  lengthUnitOptions,
  paceUnitOptions,
  slopeUnitOptions,
  temperatureUnitOptions,
  type UnitOption,
} from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioPreferences } from "../../headless/hooks/useStudioPreferences.js";
import {
  useStudioControlAnchors,
  useStudioLanguageMark,
  useStudioLanguages,
} from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { LanguageSelect } from "../../primitives/components/LanguageSelect.js";
import { UnitPickerGrid } from "../../primitives/components/UnitPickerGrid.js";
import { FloatingOverlay } from "./FloatingOverlay.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock", "preferences"] as const;

/**
 * listedUnit answers the unit a grid reported as the member of `options` it is, or undefined
 * for a value the grid does not list. A grid reports its card's value as a string, and the
 * option it came from is what types it.
 */
const listedUnit = <TUnit extends string>(
  options: readonly UnitOption<TUnit>[],
  value: string,
): TUnit | undefined => options.find((option) => option.value === value)?.value;

/**
 * StudioPreferencesPanel is the compact floating preferences picker: distance, travel-rate
 * form, slope, and temperature units, and the UI language. Each unit group is a UnitPickerGrid
 * (a centered unit symbol on top, the unit name below); the language is the shared
 * LanguageSelect with a flag in its left section and in every option. It reads each current
 * value through the viewer seam and dispatches studio.preferences.set on every change with only
 * the field that changed, so a click here and an agent tool call drive the same state. The
 * handler hands the change to the viewer seam's `setPreferences`, so whether it outlives the
 * session is the host's to decide.
 *
 * What a viewer has not stated reads as the studio's `resolveViewerUnits` resolves it, the rule
 * every formatter reads, so the panel shows the unit the surfaces beside it render in and states
 * no default of its own.
 *
 * Every input goes inert while an agent run drives: the run reads these preferences, so
 * a unit or language change mid-run desyncs the world view it was seeded with. The lock
 * is inherited from the shared shell (see FloatingOverlay), which is why no input here
 * restates it; the shell surfaces the reason beside the title.
 */
export const StudioPreferencesPanel = () => {
  const languageMark = useStudioLanguageMark();
  const languageOptions = useStudioLanguages();
  const words = useStudioScopedStrings(SECTIONS);
  // Each section's heading names the radio group under it.
  const headingId = useId();
  const headingIds = {
    length: `${headingId}-length`,
    pace: `${headingId}-pace`,
    slope: `${headingId}-slope`,
    temperature: `${headingId}-temperature`,
  };
  const { dispatch } = useStudioDispatch();
  const preferences = useStudioPreferences();

  // What is in force, with every preference the viewer left unstated resolved by the studio's
  // own rule.
  const units = resolveViewerUnits(preferences);
  const lengthOptions = lengthUnitOptions(words.preferences.units);
  const paceOptions = paceUnitOptions(words.preferences.units, units.length);
  const slopeOptions = slopeUnitOptions(words.preferences.units);
  const temperatureOptions = temperatureUnitOptions(words.preferences.units);

  // The current language resolves to a domain language type so the trigger flag reads
  // a typed value. The identity store widens language to a plain string, so it is narrowed
  // through languageSchema at this boundary: a tag the studio does not speak falls back to the
  // one the shared defaults state.
  const spoken = languageSchema.safeParse(units.language);
  const currentLanguage: RestLanguage = spoken.success
    ? spoken.data
    : languageSchema.parse(defaultUnits.language);

  // The control button that toggled the panel sits on the top-right cluster; the outside-click
  // handler must ignore it, or a press on the toggle closes the panel and the button's own
  // handler reopens it a frame later. The toggle publishes itself on the anchor registry rather
  // than being found by a `document.querySelector` on its `kind`, which would find the FIRST
  // match in the document, so two studios on one page would exempt each other's button.
  const anchors = useStudioControlAnchors();
  // Read AFTER the commit rather than during the render, because a ref attaches between the two:
  // a studio restored with this panel already open renders the toggle and the panel in one pass,
  // and a read during render would see nothing and exempt nothing for the life of the panel.
  const [preferencesControlButton, setPreferencesControlButton] = useState<HTMLElement | null>(
    null,
  );
  useEffect(() => {
    setPreferencesControlButton(anchors.anchorFor("preferences"));
  }, [anchors]);

  return (
    <FloatingOverlay
      ignoredOutsideRefs={[preferencesControlButton]}
      lockHint={words.agentLock.preferencesLocked}
      onClose={() => void dispatch("studio.panel.close", {})}
      title={words.preferences.title}
    >
      <Stack gap="md">
        <Stack gap="xxs">
          <Text id={headingIds.length} variant="section-label">
            {words.preferences.length}
          </Text>
          <UnitPickerGrid
            aria-labelledby={headingIds.length}
            kindSlug="length"
            onChange={(value) => {
              const length = listedUnit(lengthOptions, value);
              if (length !== undefined) {
                void dispatch("studio.preferences.set", { length });
              }
            }}
            options={lengthOptions}
            value={units.length}
          />
        </Stack>

        <Stack gap="xxs">
          <Text id={headingIds.pace} variant="section-label">
            {words.preferences.pace}
          </Text>
          <UnitPickerGrid
            aria-labelledby={headingIds.pace}
            kindSlug="pace"
            onChange={(value) => {
              const pace = listedUnit(paceOptions, value);
              if (pace !== undefined) {
                void dispatch("studio.preferences.set", { pace });
              }
            }}
            options={paceOptions}
            value={units.pace}
          />
        </Stack>

        <Stack gap="xxs">
          <Text id={headingIds.slope} variant="section-label">
            {words.preferences.slope}
          </Text>
          <UnitPickerGrid
            aria-labelledby={headingIds.slope}
            kindSlug="slope"
            onChange={(value) => {
              const slope = listedUnit(slopeOptions, value);
              if (slope !== undefined) {
                void dispatch("studio.preferences.set", { slope });
              }
            }}
            options={slopeOptions}
            value={units.slope}
          />
        </Stack>

        <Stack gap="xxs">
          <Text id={headingIds.temperature} variant="section-label">
            {words.preferences.temperature}
          </Text>
          <UnitPickerGrid
            aria-labelledby={headingIds.temperature}
            kindSlug="temperature"
            onChange={(value) => {
              const temperature = listedUnit(temperatureOptions, value);
              if (temperature !== undefined) {
                void dispatch("studio.preferences.set", { temperature });
              }
            }}
            options={temperatureOptions}
            value={units.temperature}
          />
        </Stack>

        <Stack gap="xxs">
          <Text variant="section-label">{words.preferences.language}</Text>
          <LanguageSelect
            aria-label={words.preferences.language}
            onChange={(language) => void dispatch("studio.preferences.set", { language })}
            options={languageOptions}
            renderMark={languageMark}
            value={currentLanguage}
          />
        </Stack>
      </Stack>
    </FloatingOverlay>
  );
};
