import { Radio, Stack, Switch, Text } from "@mantine/core";
import { useCallback, useId } from "react";

import type { ProfileDesign } from "@mountaya/elements/camera";
import { languageEndonym } from "@mountaya/elements/i18n";
import type { UiGlyph } from "@mountaya/elements/icons";
import {
  languageSchema,
  profileDesignSchema,
  type RestLanguage,
  unitLengthSchema,
  unitPaceSchema,
  unitSlopeSchema,
} from "@mountaya/studio";
import { lengthUnitOptions, paceUnitOptions, slopeUnitOptions } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioLanguageMark } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { RadioOptionCard } from "../../panels/components/RadioOptionCard.js";
import { LanguageSelect } from "../../primitives/components/LanguageSelect.js";
import { UnitPickerGrid } from "../../primitives/components/UnitPickerGrid.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["preferences", "video"] as const;

/**
 * DESIGN_OPTIONS is the static design table the overlay's Radio.Cards render from,
 * hoisted so one array drives the group rather than the step minting it per render.
 * Each entry pairs a ProfileDesign with its Nucleo glyph and the locale keys for its
 * title + description (resolved under the studio video.profile.design namespace), so
 * a future design is one more entry plus its renderer + enum member.
 */
const DESIGN_OPTIONS: readonly {
  glyph: UiGlyph;
  value: ProfileDesign;
}[] = [
  {
    glyph: "profile-graph",
    value: "graph",
  },
  {
    glyph: "profile-strip",
    value: "strip",
  },
  {
    glyph: "profile-minimal",
    value: "minimal",
  },
];

/**
 * LANGUAGE_OPTIONS lists the overlay's localization languages by their endonym,
 * derived from the language enum so the set tracks the schema rather than a
 * parallel list, each labelled from the shared endonym source. The value is the
 * domain language type the profile-language tool validates against.
 */
const LANGUAGE_OPTIONS: readonly { label: string; value: RestLanguage }[] =
  languageSchema.options.map((value) => ({ label: languageEndonym[value], value }));

/**
 * ProfileStep is the wizard's profile step: it composites a Tour-de-France-style live data overlay
 * onto the preview and the recording. An enable Switch toggles the overlay through
 * studio.video.profile.toggle; while it is on, the design Radio.Cards (the full elevation Graph,
 * the compact Strip, or the Minimal distance chip) dispatch studio.video.profile.design.set, the
 * length (metric/imperial) and slope (degrees/percentage) unit grids dispatch
 * studio.video.profile.units.set with both unit fields, and a language Select dispatches
 * studio.video.profile.language.set. The design, unit, and language sections render only while the
 * overlay is on; with it off there is nothing to format, so the step is just the Switch and its
 * hint. Every mutation flows through the bus, so a clicking user and the director agent drive the
 * same profile settings; the step holds no state, and the wizard's profile slice is the source of
 * truth, read through narrow selectors so a units change does not re-render the design cards'
 * siblings.
 */
export const ProfileStep = () => {
  const languageMark = useStudioLanguageMark();
  const words = useStudioScopedStrings(SECTIONS);
  // Each unit grid is named by the heading above it.
  const headingId = useId();
  const units = useStudioScopedStrings(SECTIONS).preferences.units;
  const { dispatch } = useStudioDispatch();

  // Narrow selectors per field so a change to one (the units) does not re-render the
  // others' subscriptions; each falls back to the schema default for the frame between
  // a close dispatch and the wizard guard unmounting.
  const enabled = useUiStore((state) => state.videoExport?.profile?.enabled ?? false);
  const design = useUiStore((state) => state.videoExport?.profile?.design ?? "graph");
  const length = useUiStore((state) => state.videoExport?.profile?.length ?? "metric");
  const pace = useUiStore((state) => state.videoExport?.profile?.pace ?? "per-time");
  const slope = useUiStore((state) => state.videoExport?.profile?.slope ?? "degrees");
  const language = useUiStore((state) => state.videoExport?.profile?.language ?? "en");

  const onToggle = useCallback(
    (next: boolean) => {
      void dispatch("studio.video.profile.toggle", { enabled: next });
    },
    [dispatch],
  );

  const onDesignChange = useCallback(
    (value: string) => {
      void dispatch("studio.video.profile.design.set", {
        design: profileDesignSchema.parse(value),
      });
    },
    [dispatch],
  );

  // Each grid changes only its own unit, but the units tool takes all three, so every
  // handler re-sends the other two alongside the changed one: the tool merges the whole
  // object, so pairing them keeps each dispatch a complete unit set.
  const onLengthChange = useCallback(
    (value: string) => {
      void dispatch("studio.video.profile.units.set", {
        length: unitLengthSchema.parse(value),
        pace,
        slope,
      });
    },
    [dispatch, pace, slope],
  );

  const onPaceChange = useCallback(
    (value: string) => {
      void dispatch("studio.video.profile.units.set", {
        length,
        pace: unitPaceSchema.parse(value),
        slope,
      });
    },
    [dispatch, length, slope],
  );

  const onSlopeChange = useCallback(
    (value: string) => {
      void dispatch("studio.video.profile.units.set", {
        length,
        pace,
        slope: unitSlopeSchema.parse(value),
      });
    },
    [dispatch, length, pace],
  );

  // LanguageSelect narrows the choice to a `RestLanguage` before it reaches here, so the
  // dispatch passes it straight through; the bus re-validates at its boundary.
  const onLanguageChange = useCallback(
    (value: RestLanguage) => {
      void dispatch("studio.video.profile.language.set", { language: value });
    },
    [dispatch],
  );

  return (
    <Stack gap="lg">
      <Stack gap="xxs">
        <Switch
          checked={enabled}
          label={words.video.profile.enable}
          onChange={(event) => onToggle(event.currentTarget.checked)}
        />
        {/* The overlay genuinely paints live onto the preview map (the same renderer
            the recording composites), so say so: the design/unit picks are WYSIWYG. */}
        <Text c="dimmed" size="xs">
          {words.video.profile.hint}
        </Text>
      </Stack>

      {/* The format sections only exist while the overlay is on: a disabled wall
          of pickers would just be noise against a toggle that says "off". */}
      {enabled ? (
        <>
          <Stack gap="xxs">
            {/* The heading is the shared section-label treatment every studio
                panel group uses (a Radio.Group's own label prop renders Mantine's
                default label style, which reads as a stranger next to them). */}
            <Text variant="section-label">{words.video.profile.designLabel}</Text>
            <Radio.Group
              aria-label={words.video.profile.designLabel}
              onChange={onDesignChange}
              value={design}
            >
              {/* One design per row, each card carrying its own description,
                  the same chooser grammar as the Camera step's mode column. */}
              <Stack gap="xs">
                {DESIGN_OPTIONS.map((option) => (
                  <RadioOptionCard
                    checked={option.value === design}
                    description={words.video.profile.design[option.value].description}
                    glyph={option.glyph}
                    key={option.value}
                    title={words.video.profile.design[option.value].title}
                    value={option.value}
                  />
                ))}
              </Stack>
            </Radio.Group>
          </Stack>

          <Stack gap="xxs">
            <Text id={`${headingId}-length`} variant="section-label">
              {words.video.profile.lengthLabel}
            </Text>
            <UnitPickerGrid
              aria-labelledby={`${headingId}-length`}
              kindSlug="video-length"
              onChange={onLengthChange}
              options={lengthUnitOptions(units)}
              value={length}
            />
          </Stack>

          <Stack gap="xxs">
            <Text id={`${headingId}-pace`} variant="section-label">
              {words.video.profile.paceLabel}
            </Text>
            <UnitPickerGrid
              aria-labelledby={`${headingId}-pace`}
              kindSlug="video-pace"
              onChange={onPaceChange}
              options={paceUnitOptions(units, length)}
              value={pace}
            />
          </Stack>

          <Stack gap="xxs">
            <Text id={`${headingId}-slope`} variant="section-label">
              {words.video.profile.slopeLabel}
            </Text>
            <UnitPickerGrid
              aria-labelledby={`${headingId}-slope`}
              kindSlug="video-slope"
              onChange={onSlopeChange}
              options={slopeUnitOptions(units)}
              value={slope}
            />
          </Stack>

          <Stack gap="xxs">
            <Text variant="section-label">{words.video.profile.languageLabel}</Text>
            <LanguageSelect
              aria-label={words.video.profile.languageLabel}
              onChange={onLanguageChange}
              options={LANGUAGE_OPTIONS}
              renderMark={languageMark}
              value={language}
            />
          </Stack>
        </>
      ) : null}
    </Stack>
  );
};
