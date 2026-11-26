import { useCallback, useId, useMemo, useState } from "react";

import {
  type LayersPanelChoice,
  type LayersPanelRow,
  layersPanelPress,
  layersPanelSections,
} from "@mountaya/elements/layers";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";
import { useMountayaLanguage } from "../../headless/providers/MountayaElementsProvider.js";
import { useMountayaLayers } from "../../hooks/useMountayaLayers.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";
import { LayersPanelCard } from "./LayersPanelCard.js";
import { LayersPanelSwitch } from "./LayersPanelSwitch.js";
import { LayersPanelTime } from "./LayersPanelTime.js";
import { PanelTitle } from "./PanelTitle.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["layers"] as const;

/** An override of the words {@link LayersPanel} renders. */
export type LayersPanelStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of {@link LayersPanel}: its words, its class and style, the pictures of its cards,
 * whether it offers the time, and the two handlers that lock an entry the viewer's agreement does
 * not include.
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
  /**
   * The picture of a layer's card: the URL of an image, or undefined where the layer has none.
   *
   * Called with the catalogue the layer belongs to, `"terrain"` for a base map and `"overlay"` for
   * an overlay, and the slug the layers catalogue names it by. The package ships no picture: what
   * a layer looks like is a raster you serve. A card whose layer has no picture, or whose picture
   * fails to load, draws a neutral placeholder above the layer's name rather than a broken image.
   * An enrichment is a switch and draws none.
   *
   * @example
   * ```tsx
   * const thumbnail = (kind: "overlay" | "terrain", slug: string) =>
   *   `https://assets.example.com/layers/${kind}/${slug}.webp`;
   *
   * <LayersPanel thumbnail={thumbnail} />;
   * ```
   */
  readonly thumbnail?:
    | ((kind: "overlay" | "terrain", slug: string) => string | undefined)
    | undefined;
  /**
   * Whether the panel offers the time: a slider below the overlays that pins the instant the map
   * draws its time-aware overlays for.
   *
   * Offer it where the key's organization holds the Tile API's time control. Without it the API
   * refuses every tile asked for more than 15 minutes from now, so a slider would offer instants
   * that draw nothing.
   *
   * @default false
   */
  readonly offersTime?: boolean | undefined;
}

/**
 * LayersPanel is the base-map and overlay picker, laid out as the map studio's layers panel is,
 * in four sections: the base maps as picture cards, the enrichments as switches, the classic
 * overlays as picture cards one category at a time behind a category switch, and the time where
 * the host offers it.
 *
 * The split between the kinds is the layers catalogue's, not a preference: base maps replace one
 * another, classic overlays replace one another across every category, and enrichments stack. A
 * card is a radio of its grid and an enrichment a switch of its own, so a reader is never offered
 * two overlays that repaint the same ground. The sections, their order and their rows are
 * `layersPanelSections` of `@mountaya/elements/layers`, which every SDK's panel follows.
 *
 * The category switch shows the category the reader last picked while the panel is open, else the
 * one that holds the selected overlay, else the first. It only browses: a classic overlay stays
 * drawn while another category is shown, and pressing its card again clears it. A category with no
 * overlay is left off the switch, and the switch is left out where one category remains.
 *
 * Each card's picture is the one `thumbnail` answers for its layer. A layer it has no picture for,
 * or whose picture fails to load, draws a neutral placeholder above its name.
 *
 * The time, offered with `offersTime`, is a slider over the hours from three days back to six days
 * ahead of the provider's clock (`MountayaElementsProviderProps.clock`), with a tick every day. Its
 * release pins that hour's instant on the layers selection, which the map draws the overlays the
 * server stamps for; a release on now pins none, so the map follows the clock again. The readout
 * states the moment and its offset from now, in the device's time zone.
 *
 * Every word is in the provider's language: the headings from its copy, and each terrain, category
 * and overlay by the name the catalogue carries for that language, falling back to English and then
 * to the slug. The language of the map's own labels is the map's and is not read here.
 *
 * @example
 * ```tsx
 * const thumbnail = (kind: "overlay" | "terrain", slug: string) => `/layers/${kind}/${slug}.webp`;
 *
 * <LayersPanel offersTime thumbnail={thumbnail} />;
 * ```
 */
export const LayersPanel = ({
  className,
  isLocked,
  offersTime = false,
  onLockedClick,
  strings,
  style,
  thumbnail,
}: LayersPanelProps) => {
  const { layers } = useMountayaScopedStrings(SECTIONS, strings);
  // The word each section of rows is headed by, by the word `layersPanelSections` names. The time
  // section labels its own slider.
  const headings = {
    enrichment: layers.enrichment,
    overlays: layers.overlays,
    terrain: layers.terrain,
  };
  const language = useMountayaLanguage();
  const rootStyle = useMountayaTokenStyle(style);
  // The radio groups are the panel's own, so two panels on one page never share a group.
  const groupId = useId();
  // The category the reader picked, which is this panel's own state for as long as it is open:
  // it browses the overlays and selects none, so nothing beyond the panel reads it.
  const [picked, setPicked] = useState<string | null>(null);

  const { manifest, terrain, overlay, enrichments, setTerrain, setOverlay, toggleEnrichment } =
    useMountayaLayers();

  const sections = useMemo(
    () =>
      layersPanelSections({
        catalogue: manifest,
        isLocked,
        language,
        offersTime,
        picked,
        selection: { enrichments, overlay, terrain },
      }),
    [enrichments, isLocked, language, manifest, offersTime, overlay, picked, terrain],
  );

  // Read when a press lands and not captured when the handler is built, so it keeps one identity
  // and a card's memo holds across a render of the panel.
  const latest = useLatestRef({ onLockedClick, setOverlay, setTerrain, toggleEnrichment });
  const press = useCallback(
    (choice: LayersPanelChoice, slug: string, mark: LayersPanelRow["mark"]) => {
      const current = latest.current;
      const pressed = layersPanelPress(choice, { mark, slug });

      if ("locked" in pressed) {
        current.onLockedClick?.(pressed.locked);

        return;
      }

      const commands = {
        enrichment: current.toggleEnrichment,
        overlay: current.setOverlay,
        terrain: current.setTerrain,
      };

      commands[pressed.command](pressed.slug);
    },
    [latest],
  );

  return (
    <ElementTokenScope>
      <div className={cx("mtya-panel", className)} style={rootStyle}>
        <PanelTitle />
        {/*
          A fieldset per section, not a div with role="radiogroup". The legend names the group
          to assistive technology and the native grouping is what makes arrow keys move
          between the cards rather than out of the panel.
        */}
        {sections.map((section) => {
          switch (section.choice) {
            case "terrain":
              return (
                <fieldset className="mtya-panel-section" key="terrain">
                  <legend className="mtya-panel-heading">{headings[section.heading.word]}</legend>
                  <div className="mtya-layer-grid">
                    {section.rows.map((row) => (
                      <LayersPanelCard
                        checked={row.checked}
                        choice="terrain"
                        group={`${groupId}-terrain`}
                        key={row.slug}
                        label={row.label}
                        lockedLabel={layers.locked}
                        mark={row.mark}
                        onSelect={press}
                        picture={thumbnail?.("terrain", row.slug)}
                        slug={row.slug}
                      />
                    ))}
                  </div>
                </fieldset>
              );
            case "enrichment":
              return (
                <fieldset className="mtya-panel-section" key="enrichment">
                  <legend className="mtya-panel-heading">{headings[section.heading.word]}</legend>
                  {section.rows.map((row) => (
                    <LayersPanelSwitch
                      checked={row.checked}
                      key={row.slug}
                      label={row.label}
                      lockedLabel={layers.locked}
                      mark={row.mark}
                      onSelect={press}
                      slug={row.slug}
                    />
                  ))}
                </fieldset>
              );
            case "overlay":
              return (
                <fieldset className="mtya-panel-section" key="overlay">
                  <legend className="mtya-panel-heading">{headings[section.heading.word]}</legend>
                  {section.categories.length > 1 ? (
                    // Radios again, for the switch a design system draws as a segmented control:
                    // the group's arrow keys move between the categories, each named by its label.
                    <div className="mtya-segmented">
                      {section.categories.map((category) => (
                        <label
                          className="mtya-segmented-option"
                          data-checked={category.slug === section.category}
                          key={category.slug}
                        >
                          <input
                            checked={category.slug === section.category}
                            className="mtya-option-input"
                            name={`${groupId}-category`}
                            onChange={() => setPicked(category.slug)}
                            type="radio"
                          />
                          <span className="mtya-segmented-label">{category.name}</span>
                        </label>
                      ))}
                    </div>
                  ) : null}
                  {/*
                    The cards of the category shown, as a group named by the category: the switch
                    above states it on screen, so the legend is for a reader who hears the group.
                  */}
                  <fieldset className="mtya-panel-section">
                    <legend className="mtya-visually-hidden">
                      {section.categories.find(({ slug }) => slug === section.category)?.name}
                    </legend>
                    <div className="mtya-layer-grid">
                      {section.rows.map((row) => (
                        <LayersPanelCard
                          checked={row.checked}
                          choice="overlay"
                          group={`${groupId}-overlay`}
                          key={row.slug}
                          label={row.label}
                          lockedLabel={layers.locked}
                          mark={row.mark}
                          onSelect={press}
                          picture={thumbnail?.("overlay", row.slug)}
                          slug={row.slug}
                        />
                      ))}
                    </div>
                  </fieldset>
                </fieldset>
              );
            default:
              // The time, the one choice left.
              return <LayersPanelTime key="time" strings={strings} />;
          }
        })}
      </div>
    </ElementTokenScope>
  );
};
