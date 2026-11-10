import {
  Group,
  Image,
  Radio,
  SegmentedControl,
  SimpleGrid,
  Slider,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";
import { memo, useEffect, useId, useMemo, useState } from "react";

import { localizedName } from "@mountaya/elements/i18n";
import { isEnrichmentCategory } from "@mountaya/elements/layers";
import { convertDuration } from "@mountaya/elements/units";
import { useMountayaLanguage, useMountayaLayersManifest } from "@mountaya/elements-react";
import {
  filterEnrichmentOverlays,
  filterOverlayCategories,
  filterTerrains,
  type StudioConfig,
  selectBaseMapLocked,
  timeSliderWindow,
} from "@mountaya/studio";
import type { StudioFormatters } from "@mountaya/studio/seams";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import {
  useStudioClock,
  useStudioControlAnchors,
  useStudioFormatters,
  useStudioLayerThumbnail,
} from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { GroupLabelledBy } from "../../primitives/components/GroupLabelledBy.js";
import { joinMetadata } from "../../rows/components/RowMetadata.js";
import { StudioToggleRow } from "../../rows/components/StudioToggleRow.js";
import { iconSizes } from "../../rules/sizing.js";
import { FloatingOverlay } from "./FloatingOverlay.js";
import { PickerCard } from "./PickerCard.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock", "layers"] as const;

/**
 * pickerGridCols is the layer-card grid: three per row in the panel's usual
 * 340 px, dropping to two below `xs` so a card never squeezes narrower than its
 * name on a phone. Shared by the terrain and overlay grids so the two stay in
 * step. The card thumbnail's matching height step lives in the stylesheet
 * (`"mtya-layers-card-thumb"`).
 */
const pickerGridCols = { base: 2, xs: 3 };

/**
 * SECTION_HINT_POSITION points every section header's glyph tooltip RIGHT, against the
 * panel theme's `left` default. That default is correct for a control sitting near the
 * panel's right edge, where a tooltip must open inward over the map, but these glyphs
 * sit at the far LEFT of a section header, so opening left puts the bubble over the
 * panel's own edge.
 *
 * It is ONE constant for every padlock a header can carry (terrain, enrichment, overlays,
 * time), whatever holds it (a segment edit, the co-pilot, a clock that reads no instant),
 * and that is the point. A header's padlocks appear and disappear with state; a tooltip whose
 * side depended on which section it belonged to, or on what held it, is one the reader has to
 * hunt for on every open.
 */
const SECTION_HINT_POSITION = "right";

/**
 * sectionLockTint paints the padlock a section header wears while its controls are held.
 *
 * It sits on the WRAPPER, the tooltip's target, and the glyph inherits the hue through
 * `currentColor` from it, so the test id and the tint live on one element.
 */
const sectionLockTint = { color: "var(--mantine-color-orange-filled)" } satisfies CSSProperties;

/**
 * LABELED_DAYS are the ticks of the timestamp slider that carry text, as whole days from now.
 *
 * The slider spans the studio's forecast window at one stop per hour (`timeSliderWindow`), with
 * a tick at now and at every whole day either side of it. The ones listed here are labelled so
 * the scrubber has fixed anchors to read, and the days in between stay bare: the thumb's tooltip
 * states the exact moment.
 */
const LABELED_DAYS = [
  { days: -2, key: "timestampMinus2d" },
  { days: 0, key: "timestampNow" },
  { days: 2, key: "timestampPlus2d" },
  { days: 5, key: "timestampPlus5d" },
] as const;

/** The first value of the timestamp slider: the forecast window's earliest hour. */
const TIMESTAMP_MIN = 0;

/**
 * timestampOptions shape the absolute moment line of the slider thumb tooltip, which
 * formatTimestampLabel renders: the selected instant in the user's locale and local timezone
 * as weekday + day + month + time on a single line, so scrubbing shows the exact moment the
 * tiles and shading resolve to without wrapping the bubble.
 */
const timestampOptions: Intl.DateTimeFormatOptions = {
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  month: "short",
  weekday: "short",
};

const formatTimestampLabel = (date: Date, formatters: StudioFormatters): string =>
  formatters.formatDateTime(date, timestampOptions);

/**
 * formatRelativeOffset renders the relative-offset line of the slider thumb
 * tooltip ("in 6 hours", "2 days ago"). It picks the largest meaningful unit
 * (day once the offset crosses 24 hours, otherwise hour) so the readout stays
 * compact, and returns the locale-aware "Now" label when the offset rounds
 * to zero hours.
 */
const formatRelativeOffset = (
  hoursFromNow: number,
  formatters: StudioFormatters,
  nowLabel: string,
): string => {
  const rounded = Math.round(hoursFromNow);
  if (rounded === 0) {
    return nowLabel;
  }

  // A whole day or more reads in days, truncated toward now.
  const days = convertDuration(rounded, "hour", "day");
  if (Math.abs(days) >= 1) {
    return formatters.formatRelativeTime(Math.trunc(days), "day");
  }

  return formatters.formatRelativeTime(rounded, "hour");
};

/**
 * inertToggle is the handler a row gets when its id is not in the map above.
 *
 * Unreachable (the map is built from the same list the rows are), and it is a shared constant
 * rather than an inline `() => {}` for the reason the map exists at all: an inline fallback
 * would be a fresh function per render, which is exactly the identity churn the map avoids.
 */
const inertToggle = (): void => {};

/**
 * SectionLockProps carry the sentence a held section speaks with, and the hook a test finds it by.
 */
interface SectionLockProps {
  readonly label: string;
  readonly testId: string;
}

/**
 * SectionLock is the padlock a section header wears while its controls are held, with the
 * sentence that says why in its tooltip. The glyph is an image named by the same sentence, since
 * the tooltip opens on hover alone.
 */
const SectionLock = ({ label, testId }: SectionLockProps) => (
  <Tooltip label={label} position={SECTION_HINT_POSITION}>
    <span data-testid={testId} style={sectionLockTint}>
      <Glyph label={label} name="locked" size={iconSizes.xs} />
    </span>
  </Tooltip>
);

/** LayerCard is one layer a grid offers: its localized name and its slug. */
interface LayerCard {
  readonly label: string;
  readonly value: string;
}

/** LayerCardImageProps name the layer whose picture a card shows. */
interface LayerCardImageProps {
  readonly kind: "overlay" | "terrain";
  readonly label: string;
  readonly slug: string;
}

/**
 * LayerCardImage is a layer's picture, read through the host's seam. A host with no picture for
 * the layer gets a named card with no media, where an `<Image>` pointed at nothing would draw a
 * broken tile.
 */
const LayerCardImage = ({ kind, label, slug }: LayerCardImageProps): ReactNode => {
  const thumbnail = useStudioLayerThumbnail()(kind, slug);

  return thumbnail === undefined ? null : (
    <Image alt={label} className={"mtya-layers-card-thumb"} src={thumbnail} w="100%" />
  );
};

/** LayerPickerCardProps name the layer a grid's card shows, and what a press of it does. */
interface LayerPickerCardProps {
  /** True on the card of the layer drawn, which a press then clears. Read with `onToggle`. */
  readonly active?: boolean | undefined;
  readonly kind: "overlay" | "terrain";
  readonly label: string;
  readonly locked: boolean;
  /**
   * Called at each press of a live card with the layer to draw next: the card's slug, or null
   * from the card of the layer drawn. Absent where the enclosing radio group selects.
   */
  readonly onToggle?: ((slug: string | null) => void) | undefined;
  readonly slug: string;
}

/**
 * LayerPickerCard is one card of a layer grid: the shared {@link PickerCard} around the layer's
 * picture.
 *
 * Memoized, and handed primitives and one handler the panel holds stable, so a grid that renders
 * for a write beside it renders none of its cards. The picture and the press are built here,
 * inside the boundary: built in the grid they are a new element and a new function at each of
 * its renders, and the shared card's own memo then never holds.
 */
const LayerPickerCard = memo(function LayerPickerCard({
  active = false,
  kind,
  label,
  locked,
  onToggle,
  slug,
}: LayerPickerCardProps) {
  const pictured = useStudioLayerThumbnail()(kind, slug) !== undefined;

  // Every press of an overlay card toggles through the bus: on the card of the overlay drawn it
  // clears it, on another it draws that one. Mantine's Radio.Group onChange does not fire on a
  // repeat selection, so routing every press through the card keeps the toggle deterministic.
  // A locked card is inert: no layer swaps under a run or a segment edit.
  const press = (): void => {
    if (!locked) {
      onToggle?.(active ? null : slug);
    }
  };

  return (
    <PickerCard
      imageMedia={pictured}
      kindSlug={kind}
      locked={locked}
      name={label}
      onSelect={onToggle === undefined ? undefined : press}
      value={slug}
    >
      <LayerCardImage kind={kind} label={label} slug={slug} />
    </PickerCard>
  );
});

/** TerrainSectionProps carry the base maps on offer, the one shown, and what holds them. */
interface TerrainSectionProps {
  readonly cards: readonly LayerCard[];
  /** The sentence of what holds the base map, or null while it may be swapped. */
  readonly lockLabel: string | null;
  readonly onSelect: (slug: string) => void;
  readonly selected: string;
}

/**
 * TerrainSection is the base-map grid: one radio card per allowed terrain, under a header that
 * wears the padlock while a segment edit or a run holds the base map.
 */
const TerrainSection = ({ cards, lockLabel, onSelect, selected }: TerrainSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const headingId = useId();
  const locked = lockLabel !== null;

  return (
    <Stack gap="xxs">
      <Group gap="xxs">
        <Text id={headingId} variant="section-label">
          {words.layers.sections.terrain}
        </Text>
        {lockLabel === null ? null : <SectionLock label={lockLabel} testId="layers-terrain-lock" />}
      </Group>
      <Radio.Group
        // The heading names the group: a reader hears "Terrain" with the choice.
        inputContainer={(children) => (
          <GroupLabelledBy labelledBy={headingId}>{children}</GroupLabelledBy>
        )}
        onChange={(slug) => {
          if (slug && !locked) {
            onSelect(slug);
          }
        }}
        value={selected}
      >
        <SimpleGrid cols={pickerGridCols} spacing="xs">
          {cards.map((card) => (
            <LayerPickerCard
              key={card.value}
              kind="terrain"
              label={card.label}
              locked={locked}
              slug={card.value}
            />
          ))}
        </SimpleGrid>
      </Radio.Group>
    </Stack>
  );
};

/** EnrichmentSectionProps carry the enrichment switches, which are on, and what holds them. */
interface EnrichmentSectionProps {
  readonly active: readonly string[];
  /** The sentence of what holds the section, or null while every switch is live. */
  readonly lockLabel: string | null;
  readonly onToggle: (slug: string, enabled: boolean) => void;
  readonly toggles: readonly LayerCard[];
}

/**
 * EnrichmentSection is the list of enrichment switches, one shared `StudioToggleRow` per
 * overlay the manifest lists under its enrichment category.
 */
const EnrichmentSection = ({ active, lockLabel, onToggle, toggles }: EnrichmentSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // One stable handler per enrichment row, rebuilt only when the row set is.
  //
  // `StudioToggleRow` is `memo`'d, and an inline `onToggle` at the call site is a fresh function
  // on every render of this panel, so the memo would compare unequal every time and every row
  // would re-render whatever had changed.
  const handlers = useMemo(() => {
    const byValue = new Map<string, (enabled: boolean) => void>();

    for (const toggle of toggles) {
      byValue.set(toggle.value, (enabled) => onToggle(toggle.value, enabled));
    }

    return byValue;
  }, [onToggle, toggles]);

  return (
    <Stack gap="xxs">
      <Group gap="xxs">
        <Text variant="section-label">{words.layers.sections.enrichment}</Text>
        {lockLabel === null ? null : (
          <SectionLock label={lockLabel} testId="layers-enrichment-lock" />
        )}
      </Group>
      {toggles.map((toggle) => (
        <StudioToggleRow
          checked={active.includes(toggle.value)}
          disabled={lockLabel !== null}
          key={toggle.value}
          label={toggle.label}
          onToggle={handlers.get(toggle.value) ?? inertToggle}
        />
      ))}
    </Stack>
  );
};

/** OverlayCategory is one overlay category of the manifest with the cards it holds. */
interface OverlayCategory {
  readonly cards: readonly LayerCard[];
  readonly label: string;
  readonly slug: string;
}

/** OverlaySectionProps carry the overlay categories, the one shown, and the overlay drawn. */
interface OverlaySectionProps {
  readonly activeCategory: OverlayCategory;
  readonly activeOverlay: string | null;
  readonly agentDriving: boolean;
  readonly categories: readonly OverlayCategory[];
  /** The sentence of what holds the section, or null while every card is live. */
  readonly lockLabel: string | null;
  readonly onCategoryChange: (slug: string) => void;
  /** Called with the overlay to draw next, or null to clear the one drawn. */
  readonly onSelect: (overlay: string | null) => void;
}

/**
 * OverlaySection is the overlay grid: the category switch where the manifest holds more than
 * one, and the cards of the category shown.
 */
const OverlaySection = ({
  activeCategory,
  activeOverlay,
  agentDriving,
  categories,
  lockLabel,
  onCategoryChange,
  onSelect,
}: OverlaySectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const headingId = useId();

  return (
    <Stack gap="xxs">
      <Group gap="xxs">
        <Text id={headingId} variant="section-label">
          {words.layers.sections.overlays}
        </Text>
        {lockLabel === null ? null : (
          <SectionLock label={lockLabel} testId="layers-overlays-lock" />
        )}
      </Group>
      {categories.length > 1 ? (
        <SegmentedControl
          data={categories.map((category) => ({
            label: category.label,
            value: category.slug,
          }))}
          disabled={agentDriving}
          mb="xxs"
          onChange={onCategoryChange}
          value={activeCategory.slug}
        />
      ) : null}
      <Radio.Group
        inputContainer={(children) => (
          <GroupLabelledBy labelledBy={headingId}>{children}</GroupLabelledBy>
        )}
        onChange={() => {}}
        value={activeOverlay ?? ""}
      >
        <SimpleGrid cols={pickerGridCols} spacing="xs">
          {activeCategory.cards.map((card) => (
            <LayerPickerCard
              active={activeOverlay === card.value}
              key={card.value}
              kind="overlay"
              label={card.label}
              locked={lockLabel !== null}
              onToggle={onSelect}
              slug={card.value}
            />
          ))}
        </SimpleGrid>
      </Radio.Group>
    </Stack>
  );
};

/** TimestampScrubberProps say what holds the scrubber. */
interface TimestampScrubberProps {
  readonly agentDriving: boolean;
  /** Whether the viewer does not hold `map-overlays`, for whom the time drives nothing. */
  readonly withheld: boolean;
}

/**
 * TimestampScrubber is the time section of the layers panel: the slider that pins the instant
 * the time-stamped tiles, the hillshade and the zone windows show.
 *
 * The window is laid out around the studio's `Clock` seam, one stop per hour. A release on any
 * stop but Now pins that stop's instant. A release on the Now stop pins nothing: it clears the
 * pin, so everything that reads the instant follows the clock again. Under a clock that reads
 * no instant the slider sits on now, inert, with the relative offset alone in its tooltip.
 *
 * It is drawn where the configuration offers the time slider (`withOverlaysControl`), which an
 * embed holds to its organization's time control: without it the tile API refuses every tile
 * asked for more than 15 minutes from now, so a slider would offer instants that draw nothing.
 * For a viewer who does not hold `map-overlays` it is drawn held, under a padlock that says why:
 * everything it drives (the overlay tiles, the hillshade and the zones an organization draws) is
 * withheld from them.
 */
const TimestampScrubber = ({ agentDriving, withheld }: TimestampScrubberProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const formatters = useStudioFormatters();
  const overlayTimestamp = useUiStore((state) => state.overlayTimestamp);

  // Live thumb position while dragging (null when idle, so the thumb otherwise
  // tracks the stored timestamp or an agent's change) plus a drag accent that
  // reverts on commit. Both are presentational chrome, not bus state.
  const [dragValue, setDragValue] = useState<number | null>(null);
  const [sliderColor, setSliderColor] = useState("blue");

  // The slider spans the studio's forecast window, laid out around the studio clock's now.
  // Laying it out during render (not in an effect) keeps the thumb on "now" without an extra
  // render pass, and a host that pins or replays time moves the window with its clock. The
  // shown value follows the live drag while scrubbing, else the stored timestamp.
  const clock = useStudioClock();
  const timeWindow = timeSliderWindow(clock.now());
  const { maxValue: timestampMax, nowValue: timestampNow } = timeWindow;
  const timestampValue = timeWindow.valueAt(overlayTimestamp);
  const shownValue = dragValue ?? timestampValue;
  // A clock that reads no instant gives a window with none (timeSliderWindow states when). The
  // scrubber then has nothing to place and nothing to commit, so it sits on now, inert, for as
  // long as the clock reads none.
  const timestampUnreadable = timeWindow.startMs === null;

  // A tick at now and at every whole day either side of it, as far as the window reaches, so
  // the rail reads as a coarse calendar, with a label on the ones LABELED_DAYS names.
  const timestampMarks = useMemo(() => {
    const day = convertDuration(1, "day", "hour");
    const labeled = new Map<number, string>(
      LABELED_DAYS.map(({ days, key }) => [timestampNow + days * day, words.layers[key]]),
    );
    const marks: { label: string; value: number }[] = [];
    for (let value = timestampNow % day; value <= timestampMax; value += day) {
      marks.push({ label: labeled.get(value) ?? "", value });
    }

    return marks;
  }, [timestampMax, timestampNow, words]);

  // The thumb's tooltip, on a single line: the absolute moment (weekday, date, time) and the
  // relative offset ("in 6 hours") joined as a metadata line. One line keeps the bubble sized
  // to its content and sitting above the thumb: Mantine's default label offset is tuned for a
  // single line, so a taller two-line bubble would hang down onto the track. A value with no
  // instant has no absolute moment to state, and its tooltip is the relative offset alone.
  const renderTimestampLabel = (value: number): string => {
    const instant = timeWindow.dateAt(value);
    const relative = formatRelativeOffset(
      value - timestampNow,
      formatters,
      words.layers.timestamp.relative.now,
    );

    return joinMetadata([
      instant === null ? "" : formatTimestampLabel(instant, formatters),
      relative,
    ]);
  };

  // What holds the slider, said once: a run first, then a viewer it drives nothing for, then a
  // clock that reads no instant.
  const lockSentence = agentDriving
    ? words.agentLock.layersLocked
    : withheld
      ? words.layers.overlaysWithheld
      : timestampUnreadable
        ? words.layers.timestampUnavailable
        : null;

  return (
    <Stack gap="xxs">
      {/* The padlock explains why the control is inert and belongs to the control, so it
          follows the label. The sentences that explain the control itself are NOT up here
          beside it: they are the caption below, in the open.

          Hanging them off a 14px info glyph is the arrangement this avoids.
          The three sentences are the only place this scrubber is explained (what it drives,
          that it steps by the hour under the arrow keys, and which zone the readout is in),
          and a bare ⓘ at xs reads as a smudge rather than as an affordance, so the copy would
          be effectively unreachable. A caption costs two lines and is read without being
          hunted for. */}
      <Group gap="xxs">
        <Text variant="section-label">{words.layers.timestampLabel}</Text>
        {lockSentence === null ? null : (
          <SectionLock label={lockSentence} testId="layers-timestamp-lock" />
        )}
      </Group>
      <Text c="dimmed" size="xs">
        {words.layers.timestampHint} {words.layers.timestampKeyboard} {words.layers.timestampNote}
      </Text>
      {/* The reserved row is `xl` and not `lg` because the mark labels are what has to
          fit in it. Mantine lays them out BELOW the track and outside the Slider's own
          box, so the margin is the only thing holding them, and `lg` (20px) would leave them
          overhanging by 5, enough to push the panel's ScrollArea into a scrollbar for
          five pixels of nothing, on a panel whose content otherwise fits exactly. */}
      <Slider
        color={sliderColor}
        disabled={lockSentence !== null}
        label={renderTimestampLabel}
        marks={timestampMarks}
        max={timestampMax}
        mb="xl"
        min={TIMESTAMP_MIN}
        onChange={(value) => {
          setDragValue(value);
          setSliderColor("gray");
        }}
        onChangeEnd={(value) => {
          setDragValue(null);
          setSliderColor("blue");
          // A value with no instant names no time to render, and commits nothing.
          const instant = timeWindow.dateAt(value);
          if (instant === null) {
            return;
          }

          // The Now stop is no instant to pin. Pinned, it would hold the moment the clock read
          // at this render from then on. Cleared, the tiles, the hillshade and the zone windows
          // follow the clock again.
          void dispatch("studio.overlay.timestamp.set", {
            timestamp: value === timestampNow ? null : instant.toISOString(),
          });
        }}
        startPointValue={timestampNow}
        step={1}
        value={shownValue}
      />
    </Stack>
  );
};

/**
 * LayerChoices are the choices the panel's sections offer, as the manifest and the config state
 * them.
 */
interface LayerChoices {
  /** The overlay category whose cards are shown, or null where the manifest offers none. */
  readonly activeCategory: OverlayCategory | null;
  readonly enrichmentToggles: readonly LayerCard[];
  readonly overlayCategories: readonly OverlayCategory[];
  readonly terrainCards: readonly LayerCard[];
}

/**
 * useLayerChoices derives what each section of the layers panel lists from the manifest the map
 * holds, the surface's `config` and the overlay drawn. It lists them as for a viewer who holds
 * `map-overlays`: one who does not is shown the same cards and switches, held, by the panel.
 *
 * Each list is held while the manifest, the config's lists and the language stand, so a write of
 * the store the panel reads rebuilds none of them and the cards compare equal.
 */
const useLayerChoices = (config: StudioConfig, activeOverlay: string | null): LayerChoices => {
  // The catalogue the MAP already holds, rather than a second read of the same endpoint.
  // Two caches over one manifest can answer differently across a credential change or a
  // refetch, and the symptom is an overlay this surface offers and the map refuses, which
  // reads as a broken toggle rather than as a stale cache.
  const { manifest: layers } = useMountayaLayersManifest();
  const activeOverlayCategorySlug = useUiStore((state) => state.activeOverlayCategorySlug);
  const language = useMountayaLanguage();

  /**
   * terrainCards is the filtered list of base-map cards: one card per allowed
   * terrain with its localized label and slug. Computed once per manifest/locale
   * change so the grid does not rebuild on every store flip.
   */
  const terrainCards = useMemo<LayerCard[]>(
    () =>
      layers
        ? filterTerrains(layers.terrains ?? [], config.withTerrains).map((entry) => ({
            label: localizedName(entry, language),
            value: entry.slug,
          }))
        : [],
    [layers, config.withTerrains, language],
  );

  /**
   * overlayCategories groups the manifest overlays into the card sections shown
   * under "Overlay": each non-enrichment category contributes a card grid. The
   * enrichment category is its own section above, rendered straight from the
   * manifest, so it is filtered out here to avoid surfacing the same overlays
   * twice. Empty categories are dropped upstream by filterOverlayCategories:
   * an iframe allowlist that prunes every category leaves the list empty, in
   * which case the overlay section is omitted.
   */
  const overlayCategories = useMemo<OverlayCategory[]>(() => {
    if (!layers) {
      return [];
    }

    // Listed as for a viewer who holds the overlays. The rule answers none to one who does not,
    // which is what a picker may switch to; the panel shows them that viewer held instead, so
    // the reader in a space without them knows they exist.
    const categories = filterOverlayCategories(
      layers.overlays ?? [],
      config.withOverlays,
      true,
    ).filter((category) => !isEnrichmentCategory(category));

    return categories.map((category) => ({
      cards: category.children.map((overlay) => ({
        label: localizedName(overlay, language),
        value: overlay.slug,
      })),
      label: localizedName(category, language),
      slug: category.slug,
    }));
  }, [layers, config.withOverlays, language]);

  /**
   * categoryOfOverlay maps an overlay slug to its category slug so the panel
   * can fall back to the category that holds the active overlay when no
   * explicit category pick is in the store. Built off the same overlayCategories
   * memo so the lookup is invalidated alongside.
   */
  const categoryOfOverlay = useMemo(() => {
    const lookup = new Map<string, string>();
    for (const category of overlayCategories) {
      for (const card of category.cards) {
        lookup.set(card.value, category.slug);
      }
    }

    return lookup;
  }, [overlayCategories]);

  /**
   * activeCategory is the overlay category whose cards the panel renders. The
   * resolution order is: the user's explicit pick (bus-owned) → the category
   * that owns the active overlay → the first manifest category. Reading the
   * pick from the store (not local state) is what keeps the segmented control
   * sticky: a click on a category lands in the store, so an agent flipping the
   * overlay does not snap the segmented control back to the overlay's category.
   */
  const activeCategory = useMemo(() => {
    if (overlayCategories.length === 0) {
      return null;
    }

    const candidateSlug =
      activeOverlayCategorySlug ??
      (activeOverlay ? (categoryOfOverlay.get(activeOverlay) ?? null) : null);

    return (
      overlayCategories.find((category) => category.slug === candidateSlug) ?? overlayCategories[0]
    );
  }, [activeOverlay, activeOverlayCategorySlug, categoryOfOverlay, overlayCategories]);

  /**
   * enrichmentToggles is the list of enrichment overlays the manifest advertises
   * under the `enrichment` category, in the manifest's iteration order, minus
   * POIs (filtered out: they are toggled programmatically by the waypoint
   * poi-pick flow, not from this panel). The backend controls the display order
   * AND the wording: each label is the manifest's own localized name for the
   * slug, so a freshly-added enrichment shows up named the moment the manifest
   * carries it, with no copy release in between. An org allowlist that prunes
   * every enrichment leaves the list empty, in which case the section is omitted.
   */
  const enrichmentToggles = useMemo<LayerCard[]>(() => {
    if (!layers) {
      return [];
    }

    const enrichment = (layers.overlays ?? []).find(isEnrichmentCategory);

    // Listed as for a viewer who holds the overlays, as the categories above are.
    return filterEnrichmentOverlays(enrichment?.children ?? [], config.withOverlays, true).map(
      (overlay) => ({
        label: localizedName(overlay, language),
        value: overlay.slug,
      }),
    );
  }, [layers, config.withOverlays, language]);

  return {
    activeCategory: activeCategory ?? null,
    enrichmentToggles,
    overlayCategories,
    terrainCards,
  };
};

/**
 * StudioLayersPanelProps carry the resolved config. The org's allowlists FILTER the terrain
 * and overlay lists (an empty allowlist shows all): an overlay the org withheld is not on
 * offer and does not appear. A viewer who does not hold `map-overlays` sees the overlays,
 * enrichments and time section the config offers, held.
 */
export interface StudioLayersPanelProps {
  config: StudioConfig;
}

/**
 * StudioLayersPanel is the floating layers picker. Two card grids (terrain and
 * overlay) surface each choice as a thumbnail at a glance: a Mantine
 * `Radio.Group` of terrain cards and a `Radio.Group` of overlay cards grouped
 * by category. Each card is a `PickerCard` with a WebP thumbnail in its top
 * media slot and the localized name below on the card's surface;
 * selection is conveyed by a thicker primary-color border driven by Mantine's
 * built-in `data-checked` mod, so no floating indicator chip overlays the
 * thumbnail. Disabled terrain cards honour `baseMapLocked` (a segment edit holds
 * the base map locked, since the map adapter refuses a swap mid-edit): the section
 * header carries a single orange `locked` glyph with a right-anchored tooltip, and
 * each card forwards `data-locked` to its root so the CSS module desaturates it
 * and flips the cursor to `not-allowed`.
 *
 * A viewer who does not hold `map-overlays` in the scope in view, an answer that follows the
 * organization's agreement and, under a publishable key, its safety rules, may switch to no
 * overlay, the points of interest aside (`map-pois`). The overlay, enrichment and time sections
 * are drawn for them held: each under a padlock that says why, every card, switch and the slider
 * inert, so a reader in a space without them knows what such a space offers. The category switch
 * stays live, since it only browses. The sections list what the manifest lists, which for a key
 * or a share token is only what its credential draws. Enforcement is not the panel's:
 * `useStudioOverlay` and `useStudioEnrichment` draw nothing for that viewer through the same
 * rules of `@mountaya/studio`, so a slug that arrives from a link or a tool call fires no tile
 * request either.
 *
 * Enrichment overlays are independently toggleable, so they render as one shared
 * {@link StudioToggleRow} per overlay (label left, toggle right) rather than a card
 * grid, driven from the manifest's `enrichment` category so an overlay surfaces here
 * the moment the backend lists it. That row is the same one the POI picker's category
 * list is built from, so the two switch lists reachable from opposite corners of the
 * map cannot drift onto different densities. POIs are filtered out here: they stay a
 * real enrichment toggled programmatically by the waypoint poi-pick flow, not a
 * manual switch.
 *
 * Section headers above each grid use the shared `section-label` Text variant.
 * The overlay category the user picks is owned by the bus
 * (`studio.overlay.category.set`) so the panel stays on the chosen category
 * even when an agent or another surface flips the active overlay, which lets a
 * visitor browse categories without the segmented control snapping back. The
 * displayed category falls back to the category that owns the active overlay,
 * then to the first manifest category, when no explicit pick is in the store.
 *
 * Below the grids, where the config offers it, a timestamp `Slider` (the overlay tiles,
 * time-bound zones and the hillshade enrichment read it). It carries a tick every 24 hours so the
 * rail reads as a coarse calendar, with the days `LABELED_DAYS` names carrying text as fixed
 * anchors while the in-between days stay bare, and its filled bar is anchored at "now"
 * (`startPointValue`) so the fill grows from the present toward the thumb, showing at a glance how
 * far ahead or behind the picked time sits. The thumb tooltip is one line, sized to its content:
 * the absolute moment (weekday, date and time) joined with the relative offset ("in 6 hours",
 * "2 days ago"), so the user reads both context and exactness at once. A dimmed caption under the
 * "Time" label says what the slider drives, the keyboard hint and the time zone of the readout. The
 * window is laid out around the studio's `Clock` seam, and under a clock that reads no instant the
 * slider sits on now, inert, with the relative offset alone in its tooltip. Every selection reads
 * its active value from the UI store and dispatches through the bus (`studio.terrain.set`,
 * `studio.overlay.enrichment.set`, `studio.overlay.set`, `studio.overlay.category.set`,
 * `studio.overlay.timestamp.set`), so a click here and an agent tool call drive the same state.
 */
export const StudioLayersPanel = ({ config }: StudioLayersPanelProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const { activeEnrichments, activeOverlay, terrain } = useUiStoreShallow((state) => ({
    activeEnrichments: state.activeEnrichments,
    activeOverlay: state.activeOverlay,
    terrain: state.terrain,
  }));
  // A segment geometry edit locks the base map (the map adapter disables pan and
  // refuses a base-map swap so the editable feature is not wiped mid-edit). This is
  // the UI reflection: the base-map cards visibly cannot be used until the edit
  // commits or cancels. Narrow selector: re-renders only on the lock flip.
  const baseMapLocked = useUiStore(selectBaseMapLocked);
  // While the co-pilot drives, the whole layers surface locks: the tiles it reasons
  // over must not shift under the run. The shared shell (FloatingOverlay) is what makes
  // every control inert; this read drives the per-section lock GLYPHS, and folds into
  // the terrain lock, which carries a second, edit-scoped reason (baseMapLocked) the
  // shell knows nothing about.
  const agentDriving = useAgentDriving();
  const overlaysEntitled = useStudioEntitlement("map-overlays");
  const { activeCategory, enrichmentToggles, overlayCategories, terrainCards } = useLayerChoices(
    config,
    activeOverlay,
  );

  // The writes the sections ask for, each stable: the enrichment rows are memoised on the
  // handler they are handed.
  const verbs = useMemo(
    () => ({
      category: (slug: string) => void dispatch("studio.overlay.category.set", { slug }),
      enrichment: (overlay: string, enabled: boolean) =>
        void dispatch("studio.overlay.enrichment.set", { enabled, overlay }),
      overlay: (overlay: string | null) => void dispatch("studio.overlay.set", { overlay }),
      terrain: (slug: string) => void dispatch("studio.terrain.set", { terrain: slug }),
    }),
    [dispatch],
  );

  // Each section's lock as the sentence it speaks, or null while the section is live. A run
  // holds all of them, a segment edit holds the base map, and a viewer who does not hold the
  // overlays sees the overlay and enrichment sections held.
  const runLock = agentDriving ? words.agentLock.layersLocked : null;
  const terrainLock = runLock ?? (baseMapLocked ? words.layers.baseMapLocked : null);
  const overlayLock = runLock ?? (overlaysEntitled ? null : words.layers.overlaysWithheld);

  // The control button that toggled the panel sits on the top-right cluster; the
  // outside-click handler must ignore it so a click on the toggle does not race
  // (outside-click would fire close, then the button's onClick re-opens). The ref is
  // queried at mount-time from the toggle's `kind`, which the control stack publishes as
  // data-mtya-control and keys its own dismiss-on-press exemption off.
  const anchors = useStudioControlAnchors();
  // Read AFTER the commit rather than during the render, because a ref attaches between the two:
  // a studio restored with this panel already open renders the toggle and the panel in one pass,
  // and a read during render would see nothing and exempt nothing for the life of the panel.
  const [layersControlButton, setLayersControlButton] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setLayersControlButton(anchors.anchorFor("layers"));
  }, [anchors]);

  return (
    <FloatingOverlay
      ignoredOutsideRefs={[layersControlButton]}
      onClose={() => void dispatch("studio.panel.close", {})}
      title={words.layers.title}
    >
      <Stack gap="md">
        <TerrainSection
          cards={terrainCards}
          lockLabel={terrainLock}
          onSelect={verbs.terrain}
          selected={terrain}
        />

        {enrichmentToggles.length > 0 ? (
          <EnrichmentSection
            active={activeEnrichments}
            lockLabel={overlayLock}
            onToggle={verbs.enrichment}
            toggles={enrichmentToggles}
          />
        ) : null}

        {activeCategory ? (
          <OverlaySection
            activeCategory={activeCategory}
            activeOverlay={activeOverlay}
            agentDriving={agentDriving}
            categories={overlayCategories}
            lockLabel={overlayLock}
            onCategoryChange={verbs.category}
            onSelect={verbs.overlay}
          />
        ) : null}

        {config.withOverlaysControl ? (
          <TimestampScrubber agentDriving={agentDriving} withheld={!overlaysEntitled} />
        ) : null}
      </Stack>
    </FloatingOverlay>
  );
};
