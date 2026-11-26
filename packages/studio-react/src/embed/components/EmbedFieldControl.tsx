import { CloseButton, ColorInput, Input, Switch, Tooltip } from "@mantine/core";
import { memo, useId } from "react";

import type { UnitLength } from "@mountaya/elements/units";
import {
  EMBED_CONFIG_FIELDS,
  type EmbedConfig,
  type EmbedConfigField,
  type EmbedConfigFieldKey,
  type EmbedSafetyRules,
  embedFieldDependencies,
  enumFieldOptions,
  fieldDependenciesUnmet,
  isFieldRestricted,
  overlaysOffered,
  terrainVariantOptions,
} from "@mountaya/studio";
import {
  lengthUnitOptions,
  paceUnitOptions,
  slopeUnitOptions,
  temperatureUnitOptions,
  type UnitCopy,
  type UnitOption,
} from "@mountaya/studio/strings";

import { useStudioLanguageMark, useStudioLanguages } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { AllowlistField } from "../../primitives/components/AllowlistField.js";
import { LanguageSelect } from "../../primitives/components/LanguageSelect.js";
import { UnitPickerGrid } from "../../primitives/components/UnitPickerGrid.js";
import type { EmbedLayerOptions } from "../hooks/useEmbedLayerOptions.js";
import { EmbedBaseMapPicker } from "./EmbedBaseMapPicker.js";
import { EmbedThemePicker } from "./EmbedThemePicker.js";
import { EmbedTintPicker } from "./EmbedTintPicker.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls", "embed", "preferences"] as const;

/**
 * dependencyParam resolves a blocking field's key to the wire name the copy is keyed by,
 * so a disabled switch names the control to turn on in that control's OWN words.
 *
 * Read off the descriptor list rather than a map here, because a second table of the same
 * pairs is a second thing to keep in step, and the one place the key/param pairing is
 * already stated is the list the form iterates to render these switches.
 */
const dependencyParam = (key: EmbedConfigFieldKey): string | null =>
  EMBED_CONFIG_FIELDS.find((candidate) => candidate.key === key)?.param ?? null;

/**
 * EmbedToggleSwitchProps drive one labelled embed feature toggle: the checked state,
 * the change handler (receiving the next boolean), an optional disabled flag, the row
 * label, the plain-language description shown dimmed beneath it, and an optional
 * tooltip, passed only to explain a disabled row: the organization locked the capability off, or
 * a field it waits on is off.
 */
export interface EmbedToggleSwitchProps {
  checked: boolean;
  description?: string | undefined;
  disabled?: boolean | undefined;
  label: string;
  onChange: (checked: boolean) => void;
  tooltip?: string | undefined;
}

/**
 * EmbedToggleSwitch is the embed's feature toggle, published so a host's own embed settings
 * draw the same row the wizard does: a Mantine Switch carrying its label and a dimmed
 * description in the Switch's own description slot, so every with_* control reads
 * identically (label and help text, consistent spacing). When a tooltip is passed (a toggle
 * the organization locked off, or one waiting on another field) the Switch is wrapped so the
 * disabled row explains itself; the Tooltip wraps the Switch directly so its target ref
 * lands on a DOM-backed element.
 */
export const EmbedToggleSwitch = ({
  checked,
  description,
  disabled,
  label,
  onChange,
  tooltip,
}: EmbedToggleSwitchProps) => {
  const control = (
    <Switch
      checked={checked}
      description={description}
      disabled={disabled}
      label={label}
      onChange={(event) => onChange(event.currentTarget.checked)}
    />
  );

  return tooltip ? (
    <Tooltip label={tooltip} position="top-start">
      {control}
    </Tooltip>
  ) : (
    control
  );
};

/**
 * EmbedConfigPatch is a single-field update to the live EmbedConfig the wizard
 * holds: a one-key partial keyed by the descriptor's EmbedConfig key. A control
 * reports its change as a patch so the wizard merges it into the config without
 * the control knowing the rest of the shape.
 */
export type EmbedConfigPatch = Partial<EmbedConfig>;

/**
 * unitPickerFields maps each unit-preference embed field to the kind slug its
 * picker cards are tagged with and the option builder that supplies its localized
 * cards. Every builder takes the configured LENGTH as well as the copy, because one of
 * them needs it (the travel-rate cards state `km/h`/`min/km` or `mph`/`min/mi`
 * depending on the system the same config selects), and a uniform signature is what
 * lets the lookup below stay a single call rather than a branch per field. The shared
 * UnitPickerGrid (the same picker the Preferences panel renders) draws every one of
 * them, so a publisher configures embed units with the exact control and copy they set
 * their own preferences with. Keyed by EmbedConfig field, so the enum branch can look up
 * whether a field is a unit picker in one O(1) read.
 */
const unitPickerFields = {
  preferredUnitLength: { kindSlug: "embed-length", options: lengthUnitOptions },
  preferredUnitPace: { kindSlug: "embed-pace", options: paceUnitOptions },
  preferredUnitSlope: { kindSlug: "embed-slope", options: slopeUnitOptions },
  preferredUnitTemperature: { kindSlug: "embed-temperature", options: temperatureUnitOptions },
} as const satisfies Record<
  string,
  { kindSlug: string; options: (units: UnitCopy, length: UnitLength) => readonly UnitOption[] }
>;

/**
 * isUnitPickerKey narrows an EmbedConfig field key to one of the unit preferences
 * the shared UnitPickerGrid renders, so the enum branch can route those to the grid
 * and leave the remaining enum (theme) on its card grid.
 */
const isUnitPickerKey = (key: string): key is keyof typeof unitPickerFields =>
  key in unitPickerFields;

/**
 * flagOf reads a boolean field of the configuration. A key of another kind reads false.
 */
const flagOf = (config: EmbedConfig, key: EmbedConfigFieldKey): boolean => config[key] === true;

/** textOf reads a string or an enum field of the configuration. A key of another kind reads "". */
const textOf = (config: EmbedConfig, key: EmbedConfigFieldKey): string => {
  const value = config[key];

  return typeof value === "string" ? value : "";
};

/** listOf reads an allowlist field of the configuration. A key of another kind reads none. */
const listOf = (config: EmbedConfig, key: EmbedConfigFieldKey): string[] => {
  const value = config[key];

  return Array.isArray(value) ? value : [];
};

/**
 * The fields each field waits on, read as a table any key indexes: a field that waits on none
 * has no entry.
 */
const fieldDependencies: Partial<Record<EmbedConfigFieldKey, readonly EmbedConfigFieldKey[]>> =
  embedFieldDependencies;

/**
 * configKeysRead answers the keys of the configuration a field's control reads: its own, and
 * the ones its kind reads beside it.
 *
 * - A switch reads the fields it waits on, which disable it while one is off.
 * - A unit picker reads the length system, which words the cards of every unit.
 * - An allowlist reads its own list alone: the organization's cap, which disables the overlay
 *   list where it admits nothing, arrives as the safety rules rather than in the configuration.
 *
 * It is what {@link EmbedFieldControl} compares two configurations by, so it states every read
 * the control makes: `EmbedFieldControl.test.tsx` renders each field over each key changed and
 * holds that a key left out of this list changes nothing the control draws.
 */
const configKeysRead = (field: EmbedConfigField): readonly EmbedConfigFieldKey[] => {
  if (field.kind === "boolean") {
    return [field.key, ...(fieldDependencies[field.key] ?? [])];
  }

  if (field.kind === "enum") {
    return isUnitPickerKey(field.key) ? [field.key, "preferredUnitLength"] : [field.key];
  }

  return [field.key];
};

/**
 * EmbedFieldControlProps drive one configuration control: the descriptor that
 * names the field + its kind, the live config the control reads its current value
 * from, the patch callback it reports a change through, and the resolved
 * terrain/overlay options the base-map picker and the allowlist MultiSelects read
 * their choices from. The label comes from `embed.fields.<param>`, keyed by the
 * descriptor's stable snake_case param so the label set is DRY with the serializer.
 */
export interface EmbedFieldControlProps {
  config: EmbedConfig;
  field: EmbedConfigField;
  layerOptions: EmbedLayerOptions;
  onPatch: (patch: EmbedConfigPatch) => void;
  safetyRules: EmbedSafetyRules | undefined;
}

/**
 * fieldCopy reads one embed field's wording out of a copy bank keyed by the field's wire
 * param name, falling back to the param itself when the bank has no entry.
 *
 * The fallback is deliberate and is not a translation: a param with no copy is a field the
 * bundle has not caught up with, and showing its name keeps the control operable and names
 * exactly what is missing. Rendering `undefined`, which a blind index does, hides both.
 */
const fieldCopy = (bank: Record<string, string>, param: string): string => bank[param] ?? param;

/**
 * EmbedFieldControlBase renders one embed configuration field as the control its kind
 * calls for. A boolean is the shared EmbedToggleSwitch (label and dimmed description,
 * and a tooltip when restricted or waiting on another field). The string `terrain` is
 * the base-map card grid and the string `segmentsColor` a clearable ColorInput. A
 * stringArray is a searchable MultiSelect of the terrain allowlist (flat) or the overlay
 * allowlist (grouped by category), the overlay list disabled when the organization's enforced
 * cap permits none and nothing is left to clear, and neither ever by the time slider. An
 * enum is one of several things: the preferred language is the shared flag-decorated
 * LanguageSelect, the map tint and the theme are light/dark glyph card grids, and the
 * unit preferences are the shared UnitPickerGrid (all reused from the studio, so the
 * wizard and the panels read identically). Each control is fully controlled off the
 * live config and reports its change as a one-key patch, so the wizard owns the single
 * source of truth and a value left at the organization default emits no snippet param. The
 * boolean, enum and string kinds branch explicitly; stringArray is the trailing default,
 * so a new kind in EmbedConfigFieldKind means revisiting that fall-through here.
 */
const EmbedFieldControlBase = ({
  config,
  field,
  layerOptions,
  onPatch,
  safetyRules,
}: EmbedFieldControlProps) => {
  const languageMark = useStudioLanguageMark();
  const languageOptions = useStudioLanguages();
  const words = useStudioScopedStrings(SECTIONS);
  const units = useStudioScopedStrings(SECTIONS).preferences.units;
  // Looked up through a helper rather than indexed, because the descriptor types `param`
  // as a plain `string`: it is the snake_case name the embed URL carries, and the copy
  // banks happen to be keyed by it. An index into a typed literal object with a `string`
  // compiles to `any` and renders `undefined`, which reads as a control with no label
  // rather than as a missing translation.
  const label = fieldCopy(words.embed.fields, field.param);
  // The id of the label a group of cards is named by, where the field draws one.
  const labelId = useId();

  if (field.kind === "boolean") {
    // A boolean the organization locked off for embeds renders disabled and forced off (the
    // config is already clamped upstream), with a tooltip naming the organization's security
    // rules as the reason. The control stays visible (capped, not hidden), so the
    // publisher sees the capability exists but is restricted. The organization's safety rules
    // are the only thing that can lock a control: every field the wizard renders is
    // one the publisher owns. The shared EmbedToggleSwitch carries the label, the
    // plain-language description and the explanatory tooltip.
    const restricted = isFieldRestricted(field.key, safetyRules);

    // A field the publisher's OWN configuration has switched off the ground under: the
    // analysis bars and the pace control are both read against the elevation chart, so
    // with the chart off they are disabled here and forced off in the config. The two
    // reasons are kept apart in the copy because the answers differ: a safety rule is
    // the organization's to change, and this one is the publisher's own next click.
    const unmet = fieldDependenciesUnmet(field.key, config);
    const blocked = restricted || unmet.length > 0;

    // The blocking fields' own labels, so the tooltip reads "Turn \"Elevation graph\" on
    // first" rather than naming a key. ALL of them, joined: a control waiting on two and
    // told about one sends the publisher back for a second round. A key the descriptor
    // list does not carry drops out rather than printing itself, and a tooltip left with
    // nothing to name is omitted entirely: a wrong name is worse than none.
    const blockingLabels = unmet
      .map((key) => dependencyParam(key))
      .filter((param): param is string => param !== null)
      // Quoted HERE rather than inside the sentence, because the sentence receives one
      // already-joined string: quoting in the template would put one pair of quotes around
      // the whole list and read as a single control with a very long name.
      .map((param) => `"${fieldCopy(words.embed.fields, param)}"`);
    const dependencyTooltip =
      blockingLabels.length === 0
        ? undefined
        : words.embed.requiresField(blockingLabels.join(words.embed.requiresFieldSeparator));

    return (
      <EmbedToggleSwitch
        checked={flagOf(config, field.key)}
        description={fieldCopy(words.embed.fieldsDesc, field.param)}
        disabled={blocked}
        label={label}
        onChange={(checked) => onPatch({ [field.key]: checked })}
        tooltip={restricted ? words.embed.safetyRestricted : dependencyTooltip}
      />
    );
  }

  if (field.kind === "enum") {
    // The preferred language reuses the Preferences panel's flag-decorated picker AND its
    // option list, read off the studio seam, so a host that narrows the set narrows both at
    // once and the wizard offers exactly what a publisher sets their own preferences from.
    // onChange hands back a typed Language.
    if (field.key === "preferredLanguage") {
      return (
        <LanguageSelect
          label={label}
          onChange={(language) => onPatch({ preferredLanguage: language })}
          options={languageOptions}
          renderMark={languageMark}
          value={config.preferredLanguage}
        />
      );
    }

    // The map tint is a two-up light/dark card grid mirroring the unit picker, so it
    // reads with the same control language as the appearance section's unit cards.
    if (field.key === "terrainVariant") {
      return (
        <EmbedTintPicker
          label={label}
          onChange={(value) => onPatch({ terrainVariant: value === "dark" ? "dark" : "light" })}
          options={terrainVariantOptions(words)}
          value={config.terrainVariant}
        />
      );
    }

    // The unit preferences reuse the Preferences panel's UnitPickerGrid; the grid
    // carries no label of its own, so an Input.Wrapper supplies the field label, which names
    // the group of cards for a reader who hears them one at a time.
    // onChange hands back the raw value, narrowed to the field's unit union on patch.
    if (isUnitPickerKey(field.key)) {
      const picker = unitPickerFields[field.key];

      return (
        <Input.Wrapper label={label} labelProps={{ id: labelId }}>
          <UnitPickerGrid
            aria-labelledby={labelId}
            kindSlug={picker.kindSlug}
            onChange={(value) => onPatch({ [field.key]: value })}
            options={picker.options(units, config.preferredUnitLength)}
            value={textOf(config, field.key)}
          />
        </Input.Wrapper>
      );
    }

    // The remaining enum (theme) is a radio-card grid of light/dark glyphs, which reads
    // with the same card language as the tint and unit cards rather than a plain
    // Select.
    return (
      <EmbedThemePicker
        label={label}
        onChange={(value) => onPatch({ [field.key]: value })}
        options={enumFieldOptions(field.key, words)}
        value={textOf(config, field.key)}
      />
    );
  }

  if (field.kind === "string") {
    if (field.key === "segmentsColor") {
      // The single color every segment paints in, or empty for each segment's own.
      // Clearing is the meaningful second action, so it takes the right section from
      // the eye dropper once a color is set: ColorInput's fixOnBlur restores the last
      // valid value, so an emptied text field can never clear it on its own.
      const segmentsColor = config.segmentsColor;

      return (
        <ColorInput
          label={label}
          onChange={(value) => onPatch({ segmentsColor: value })}
          placeholder={words.embed.fields.segments_color_placeholder}
          rightSection={
            segmentsColor === "" ? undefined : (
              <CloseButton
                aria-label={words.embed.fields.segments_color_clear}
                onClick={() => onPatch({ segmentsColor: "" })}
              />
            )
          }
          rightSectionPointerEvents="all"
          value={segmentsColor}
        />
      );
    }

    // The other string descriptor is the base-map terrain slug, drawn as the studio
    // Layers-panel card grid. Single-choice with no deselect, so the embed always
    // carries a base map.
    return (
      <EmbedBaseMapPicker
        label={label}
        onChange={(slug) => onPatch({ [field.key]: slug })}
        options={layerOptions.terrains}
        value={textOf(config, field.key)}
      />
    );
  }

  // stringArray: the overlay or terrain allowlist, an AllowlistField whose All /
  // Specific select adds a searchable MultiSelect beside it. The overlays descriptor reads
  // the grouped overlay catalog (Mantine renders each category as a labelled group);
  // the terrains allowlist reads the flat terrain catalog. Both are display-variant:
  // an empty list means show-all (the same as the wildcard), so All emits an empty
  // list and the field offers no None.
  //
  // Each is gated on the picker it fills, never on the time slider (withOverlaysControl),
  // which decides when an overlay draws and not which. The overlay list renders disabled
  // where the organization's cap leaves the picker no overlay to offer; the terrain list is
  // never disabled, since naming terrains is what raises the picker for an embed whose cap
  // offers none.

  const allowlistModeLabels = {
    all: words.embed.allowlist.all,
    specific: words.embed.allowlist.specific,
  };

  if (field.key === "withOverlays") {
    // A cap that admits no overlay, an EMPTY safety_rules.with_overlays, which is where a new
    // organization starts, leaves the picker nothing to offer, so the options hold nothing the
    // organization permits. The field says why in the words a restricted switch uses, and
    // renders disabled once nothing is left in it: an overlay the config still selects stays
    // listed, and the field live, so the publisher can clear it.
    const overlaysWithheld = !overlaysOffered([], safetyRules?.with_overlays);

    return (
      <AllowlistField
        data={layerOptions.overlayGroups}
        description={overlaysWithheld ? words.embed.safetyRestricted : undefined}
        disabled={overlaysWithheld && layerOptions.overlayGroups.length === 0}
        label={label}
        modeLabels={allowlistModeLabels}
        nothingFoundMessage={words.controls.layers}
        onChange={(value) => onPatch({ withOverlays: value })}
        placeholder={words.embed.allowlist.overlaysPlaceholder}
        selectionCountLabel={words.embed.allowlist.selectedCount}
        value={config.withOverlays}
        variant="display"
      />
    );
  }

  return (
    <AllowlistField
      data={layerOptions.terrains}
      label={label}
      modeLabels={allowlistModeLabels}
      nothingFoundMessage={words.controls.layers}
      onChange={(value) => onPatch({ [field.key]: value })}
      placeholder={words.embed.allowlist.terrainsPlaceholder}
      selectionCountLabel={words.embed.allowlist.selectedCount}
      value={listOf(config, field.key)}
      variant="display"
    />
  );
};

/**
 * sameFieldProps reads whether two renders hand a field's control the same thing to draw: the
 * same descriptor, options, callback and rules, and a configuration that reads the same at
 * every key the control reads ({@link configKeysRead}).
 *
 * Every patch hands the form a new configuration object, so comparing the object would render
 * every control again for each one.
 */
const sameFieldProps = (previous: EmbedFieldControlProps, next: EmbedFieldControlProps): boolean =>
  previous.field === next.field &&
  previous.layerOptions === next.layerOptions &&
  previous.onPatch === next.onPatch &&
  previous.safetyRules === next.safetyRules &&
  configKeysRead(next.field).every((key) => previous.config[key] === next.config[key]);

/**
 * EmbedFieldControl draws one field of the embed configuration as the control its kind calls
 * for, controlled by `config` and reporting a change through `onPatch`.
 *
 * It is rendered again when a key of the configuration it reads changes, or when its field,
 * its options, its callback or the safety rules do, and for no patch of another field. The
 * embed form mounts one control per field and every patch hands each of them a new
 * configuration object, so a control that followed the object would be drawn again for every
 * patch.
 */
export const EmbedFieldControl = memo(EmbedFieldControlBase, sameFieldProps);
