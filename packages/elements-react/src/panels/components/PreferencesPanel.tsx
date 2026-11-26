import { memo, useCallback, useMemo } from "react";

import type { UnitFormatOptions } from "@mountaya/elements/profile";
import { type PreferenceField, preferenceChoices, preferencePress } from "@mountaya/elements/units";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";
import { useMountayaMap } from "../../headless/providers/MountayaElementsProvider.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { OptionRow } from "../../primitives/components/OptionRow.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";
import { PanelTitle } from "./PanelTitle.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["preferences"] as const;

/** An override of the words {@link PreferencesPanel} renders. */
export type PreferencesPanelStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of {@link PreferencesPanel}: the preference set it edits and the handler a press
 * reports the next set to, both required, since the panel holds no state of its own.
 */
export interface PreferencesPanelProps {
  /**
   * The preference set the panel edits: the length system, the form a travel rate takes, the
   * slope notation, the temperature scale and the language.
   *
   * The value every formatter and every element's `units` takes, so the value an application
   * stores is the value it hands on. Seed it from `defaultUnits` of `@mountaya/elements/profile`:
   * every member is required, and a partial value round-tripped through storage is how a
   * reader's units silently revert.
   */
  readonly preferences: UnitFormatOptions;
  /**
   * Called with the whole preference set the press is asking for, not with the one field.
   *
   * The same name `MapControls` takes, because it is the same value travelling one level further: a
   * panel that spelled it `onChange` would leave the two surfaces reporting the same thing under
   * two words.
   */
  readonly onPreferencesChange: (next: UnitFormatOptions) => void;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: PreferencesPanelStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/** PreferencesPanelRowProps are one option of one preference, and the press that takes it. */
interface PreferencesPanelRowProps {
  readonly checked: boolean;
  readonly field: PreferenceField;
  readonly label: string;
  /** One function for every row of the panel, so a row's memo holds across a panel render. */
  readonly onSelect: (field: PreferenceField, option: string) => void;
  /** The value the preference takes when this row is pressed. */
  readonly option: string;
}

/**
 * One option of a preference: a radio row, ticked while it is the one in force.
 *
 * Memoized because the panel renders for a host's own render and for a sibling row's press, and
 * a row whose option is neither left nor taken draws what it already showed. Its props are the
 * row's own facts and one handler the panel keeps the identity of, so it renders again only when
 * `checked` or `label` changes.
 */
const PreferencesPanelRow = memo(function PreferencesPanelRow({
  checked,
  field,
  label,
  onSelect,
  option,
}: PreferencesPanelRowProps) {
  return (
    <OptionRow
      checked={checked}
      kind="radio"
      label={label}
      name={`mtya-${field}`}
      onSelect={() => onSelect(field, option)}
    >
      {checked ? <Glyph name="check" size={14} /> : null}
    </OptionRow>
  );
});

/**
 * PreferencesPanel is the units and language picker.
 *
 * Controlled, with no internal state, and that is the important decision here. Units are an
 * application-wide concern (the same choice governs an itinerary list, an export dialog and a
 * printed page, none of which this package can see), so a panel that owned the set would make the
 * map disagree with everything around it. Language is the exception: it is also a map concern, so
 * selecting one drives `setLanguage` as well as reporting it.
 *
 * What it offers is `preferenceChoices` of `@mountaya/elements/units`, and what a press asks for
 * `preferencePress`: each preference in one order, each option in the order the contract lists
 * it, a language ticked as the map reads the held tag, so a set holding `fr-CA` ticks French.
 */
export const PreferencesPanel = ({
  preferences,
  onPreferencesChange,
  className,
  strings,
  style,
}: PreferencesPanelProps) => {
  const map = useMountayaMap();
  const { preferences: words } = useMountayaScopedStrings(SECTIONS, strings);
  const rootStyle = useMountayaTokenStyle(style);
  const choices = useMemo(() => preferenceChoices(preferences), [preferences]);

  // Read when a press lands and not captured when the handler is built: a host writes
  // `onPreferencesChange` inline, and the set a press extends is the one of the render that
  // stands. So the handler keeps one identity and a row's memo holds across a panel render.
  const latest = useLatestRef({ map, onPreferencesChange, preferences });
  const select = useCallback(
    (field: PreferenceField, option: string) => {
      const standing = latest.current;
      const { next, relabel } = preferencePress(standing.preferences, field, option);

      standing.onPreferencesChange(next);

      if (relabel !== null) {
        standing.map?.setLanguage(relabel);
      }
    },
    [latest],
  );

  return (
    <ElementTokenScope>
      <div className={cx("mtya-panel", className)} style={rootStyle}>
        <PanelTitle />
        {/*
         * A fieldset per group, not a div with role="radiogroup". The legend names the group to
         * assistive technology, and the native grouping is what makes arrow keys move between
         * the options rather than out of the panel: behaviour the ARIA form would have to
         * reimplement by hand, and would get subtly wrong.
         */}
        {choices.map(({ field, options }) => (
          <fieldset className="mtya-panel-section" key={field}>
            <legend className="mtya-panel-heading">{words[field]}</legend>
            <div className="mtya-preference-grid">
              {options.map(({ checked, label, value }) => (
                <PreferencesPanelRow
                  checked={checked}
                  field={field}
                  key={value}
                  // A unit is labelled by its word; a language in itself rather than translated
                  // into the current one: a reader looking for their own language finds it faster
                  // written the way they write it.
                  label={"word" in label ? words[label.word] : label.name}
                  onSelect={select}
                  option={value}
                />
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    </ElementTokenScope>
  );
};
