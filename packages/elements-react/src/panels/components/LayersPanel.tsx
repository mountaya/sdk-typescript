import { memo, useCallback } from "react";

import { localizedName } from "@mountaya/elements/i18n";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";
import { useMountayaLanguage } from "../../headless/providers/MountayaElementsProvider.js";
import { useMountayaLayers } from "../../hooks/useMountayaLayers.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { OptionRow } from "../../primitives/components/OptionRow.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["layers"] as const;

/** An override of the words {@link LayersPanel} renders. */
export type LayersPanelStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of {@link LayersPanel}: its words, its class and style, and the two handlers that lock
 * an entry the viewer's agreement does not include.
 */
export interface LayersPanelProps {
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: LayersPanelStrings | undefined;
  readonly style?: ElementStyle | undefined;
  /**
   * Reports an entry the viewer's agreement does not include, so it renders locked.
   *
   * What an agreement includes is the API's to enforce: the Tile API answers 403 whatever a
   * picker shows. This exists so an application that already knows what the agreement includes
   * can say so before the request, rather than letting a press fail silently.
   */
  readonly isLocked?: ((slug: string) => boolean) | undefined;
  /** Called when a locked entry is pressed, for an application's own notice. */
  readonly onLockedClick?: ((slug: string) => void) | undefined;
}

interface LayersPanelRowProps {
  readonly checked: boolean;
  /** Groups the radios that replace one another. Ignored for a checkbox. */
  readonly group?: string | undefined;
  readonly kind: "radio" | "checkbox";
  readonly label: string;
  readonly locked: boolean;
  /** The word of the badge a locked row carries. */
  readonly lockedLabel: string;
  /** Called with the row's slug and whether it is locked. One identity for the engine's life. */
  readonly onSelect: (slug: string, locked: boolean) => void;
  /** Handed back to `onSelect`, so one handler serves every row of a section. */
  readonly slug: string;
}

/**
 * One entry of the picker, behind a memo boundary of its own.
 *
 * `OptionRow` is memoized and takes a handler and children, which a list cannot hand it with one
 * identity per row. This row takes what compares by value (its slug, its label, its state) and
 * its section's one handler, so a selection renders the rows it changed and no other.
 */
const LayersPanelRow = memo(function LayersPanelRow({
  checked,
  group,
  kind,
  label,
  locked,
  lockedLabel,
  onSelect,
  slug,
}: LayersPanelRowProps) {
  return (
    <OptionRow
      checked={checked}
      kind={kind}
      label={label}
      name={group}
      onSelect={() => onSelect(slug, locked)}
    >
      {locked ? (
        <>
          <span className="mtya-badge">{lockedLabel}</span>
          <Glyph name="locked" size={14} />
        </>
      ) : null}
      {checked && !locked ? <Glyph name="check" size={14} /> : null}
    </OptionRow>
  );
});

/**
 * LayersPanel is the base-map and overlay picker.
 *
 * Three sections, and the split between the last two is the manifest's, not a preference: base maps
 * replace one another, classic overlays replace one another, and enrichments stack. Rendering all
 * three as one flat list of toggles (the obvious first design) makes a user turn on two overlays
 * that repaint the same ground and conclude the map is broken.
 *
 * Every word is in the provider's language: the headings from its copy, and each terrain, category
 * and overlay by the name the catalogue carries for that language, falling back to English and then
 * to the slug. The language of the map's own labels is the map's and is not read here.
 */
export const LayersPanel = ({
  className,
  isLocked,
  onLockedClick,
  strings,
  style,
}: LayersPanelProps) => {
  const { layers } = useMountayaScopedStrings(SECTIONS, strings);
  const language = useMountayaLanguage();
  const rootStyle = useMountayaTokenStyle(style);

  const {
    terrains,
    classicCategories,
    enrichmentCategories,
    terrain,
    overlay,
    enrichments,
    setTerrain,
    setOverlay,
    toggleEnrichment,
  } = useMountayaLayers();

  // Read when a press lands and not captured when the handlers are built, so each section's
  // handler keeps one identity and a row's memo holds across a render of the panel.
  const latestOnLockedClick = useLatestRef(onLockedClick);
  const selectTerrain = useCallback(
    (slug: string, locked: boolean) =>
      locked ? latestOnLockedClick.current?.(slug) : setTerrain(slug),
    [latestOnLockedClick, setTerrain],
  );
  const selectOverlay = useCallback(
    (slug: string, locked: boolean) =>
      locked ? latestOnLockedClick.current?.(slug) : setOverlay(slug),
    [latestOnLockedClick, setOverlay],
  );
  const selectEnrichment = useCallback(
    (slug: string, locked: boolean) =>
      locked ? latestOnLockedClick.current?.(slug) : toggleEnrichment(slug),
    [latestOnLockedClick, toggleEnrichment],
  );

  return (
    <ElementTokenScope>
      <div className={cx("mtya-panel", className)} style={rootStyle}>
        {/*
          A fieldset per section, not a div with role="radiogroup". The legend names the group
          to assistive technology and the native grouping is what makes arrow keys move
          between the terrains rather than out of the panel.
        */}
        <fieldset className="mtya-panel-section">
          <legend className="mtya-panel-heading">{layers.terrain}</legend>
          {terrains.map((entry) => (
            <LayersPanelRow
              checked={entry.slug === terrain}
              group="mtya-terrain"
              key={entry.slug}
              kind="radio"
              label={localizedName(entry, language)}
              locked={isLocked?.(entry.slug) === true}
              lockedLabel={layers.locked}
              onSelect={selectTerrain}
              slug={entry.slug}
            />
          ))}
        </fieldset>

        {classicCategories.map((category) => (
          <fieldset className="mtya-panel-section" key={category.id}>
            <legend className="mtya-panel-heading">{localizedName(category, language)}</legend>
            {category.children.map((child) => (
              <LayersPanelRow
                checked={child.slug === overlay}
                // One group name across every classic category, because the exclusivity is
                // across ALL of them: selecting a slope overlay must clear a snow-depth one
                // in a different category, and per-category names would let two coexist.
                group="mtya-overlay"
                key={child.slug}
                kind="radio"
                label={localizedName(child, language)}
                locked={isLocked?.(child.slug) === true}
                lockedLabel={layers.locked}
                onSelect={selectOverlay}
                slug={child.slug}
              />
            ))}
          </fieldset>
        ))}

        {enrichmentCategories.map((category) => (
          <fieldset className="mtya-panel-section" key={category.id}>
            <legend className="mtya-panel-heading">{layers.enrichment}</legend>
            {category.children.map((child) => (
              <LayersPanelRow
                checked={enrichments.includes(child.slug)}
                key={child.slug}
                kind="checkbox"
                label={localizedName(child, language)}
                locked={isLocked?.(child.slug) === true}
                lockedLabel={layers.locked}
                onSelect={selectEnrichment}
                slug={child.slug}
              />
            ))}
          </fieldset>
        ))}
      </div>
    </ElementTokenScope>
  );
};
