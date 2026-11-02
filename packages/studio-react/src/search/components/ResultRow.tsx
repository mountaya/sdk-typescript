import { Group, Stack, Text } from "@mantine/core";
import { type CSSProperties, memo, useEffect, useMemo, useRef } from "react";

import { formatDistance, formatElevation } from "@mountaya/elements/profile";
import {
  type MatchedRange,
  type SearchRow,
  type SearchRowSecondary,
  splitByRanges,
} from "@mountaya/elements/search";
import { type RestActivitySlug, resolveActivity } from "@mountaya/studio";

import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { ActivityIcon } from "../../primitives/components/ActivityIcon.js";
import { MarqueeText } from "../../primitives/components/MarqueeText.js";
import { RowMetadata } from "../../rows/components/RowMetadata.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["search"] as const;

/**
 * markStyle presents a matched substring: a transparent background with bold
 * weight, on a semantic `<mark>` tag Mantine has no primitive for. Hoisted so the
 * object is shared across every highlighted part rather than rebuilt per keystroke.
 */
const markStyle = { backgroundColor: "transparent", fontWeight: "bold" } satisfies CSSProperties;

/**
 * ACTIVITY_ICON_SIZE runs each compatible-activity glyph a touch above the row's
 * text so the silhouettes read as a compact trailing cluster rather than the
 * full itinerary-list badge.
 */
const ACTIVITY_ICON_SIZE = "1.25rem";

/**
 * MAX_ACTIVITY_ICONS caps how many activity glyphs the row paints before it
 * collapses the rest into a "+N" count. The bounded right column is what lets the
 * title column keep priority so the name + description stay visible; a way can
 * advertise more activities than fit, and a flat list of six glyphs would eat the
 * row width the title needs.
 */
const MAX_ACTIVITY_ICONS = 4;

/**
 * ClusterActivityIcon is one glyph of a row's activity cluster, held on its props, so a row that
 * renders again as the keyboard cursor reaches it leaves its cluster as it is.
 */
const ClusterActivityIcon = memo(ActivityIcon);

/**
 * ResultRowProps wire one row to its visual state and click handler. The owner
 * keeps `selected` in step with keyboard nav so the visible cursor follows the
 * arrow keys without re-mounting the row on every move. `id` is the stable DOM
 * id the bar's aria-activedescendant points at, so a screen reader announces the
 * keyboard-selected row while focus stays in the input.
 */
interface ResultRowProps {
  activityNames: Map<string, string>;
  id: string;
  onSelect: (row: SearchRow) => void;
  row: SearchRow;
  selected: boolean;
}

/**
 * renderTitle renders the row title with `<mark>` elements around the matched
 * substrings. A row with no matches falls through to plain text so the case
 * with an empty query (the user clicked a tab without typing) stays clean.
 */
const renderTitle = (title: string, ranges?: readonly MatchedRange[]) => {
  if (!ranges || ranges.length === 0) {
    return title;
  }

  // The key is the part's OFFSET into the title, accumulated as the split is walked. The
  // parts are a positional split of one string (never reordered, never filtered), so the
  // offset is the stable identity a bare index only approximates, and two parts carrying
  // identical text still key apart.
  let offset = 0;

  return splitByRanges(title, ranges).map((part) => {
    const key = `${offset}:${part.text}`;
    offset += part.text.length;

    return part.match ? (
      // mantine:exempt (see markStyle): semantic `<mark>` tag for matched substrings,
      // presented with a transparent background + bold weight.
      <mark key={key} style={markStyle}>
        {part.text}
      </mark>
    ) : (
      <span key={key}>{part.text}</span>
    );
  });
};

/**
 * SecondaryLine renders the row's discriminated second line. A `metric` itinerary
 * row reuses RowMetadata fed by the viewer's units (the distance · ↗ascent
 * treatment the itinerary list uses); a `count` collection row reads its
 * pluralised itinerary count (handling zero → "No itinerary"); a `text` row
 * carries its pre-localised description through the shared MarqueeText so a long
 * description clips and slides on hover. Kept a component so the metric path can
 * read the unit hook without lifting it into every row that has no metric line.
 */
const SecondaryLine = ({ secondary }: { secondary: SearchRowSecondary }) => {
  const words = useStudioScopedStrings(SECTIONS);
  const unitFormat = useStudioUnits();

  if (secondary.kind === "metric") {
    return (
      <RowMetadata
        ascent={secondary.ascent === null ? "" : formatElevation(secondary.ascent, unitFormat)}
        distance={secondary.distance === null ? "" : formatDistance(secondary.distance, unitFormat)}
      />
    );
  }

  if (secondary.kind === "count") {
    return (
      <Text c="dimmed" size="xs">
        {words.search.itineraryCount(secondary.itineraries)}
      </Text>
    );
  }

  return (
    <MarqueeText className={"mtya-search-row-secondary"} text={secondary.text}>
      {secondary.text}
    </MarqueeText>
  );
};

/**
 * ResultRow renders one search hit as an element of `role="option"`, so the parent
 * list advertises itself as a WAI-ARIA listbox. A click activates the row; the keyboard
 * cursor's Enter is driven by the search box's keydown, so focus never leaves the typing
 * context. The row is the marquee host, so hovering or focusing it slides the title and any
 * text description that overflow. The compatible activities the catalogue knows ride as a
 * bounded cluster of glyphs on the right, capped with a "+N" that counts the rest, so the
 * title column keeps the row width it needs to show the name and description.
 */
export const ResultRow = memo(function ResultRow({
  activityNames,
  id,
  onSelect,
  row,
  selected,
}: ResultRowProps) {
  const words = useStudioScopedStrings(SECTIONS);
  const ref = useRef<HTMLDivElement>(null);

  // Keep the keyboard-selected row visible as the cursor moves: when this row
  // becomes selected, scroll just enough to bring it into the scroll viewport.
  // `block: "nearest"` avoids yanking the list when the row is already visible.
  useEffect(() => {
    if (selected) {
      ref.current?.scrollIntoView({ block: "nearest" });
    }
  }, [selected]);

  // An activity arrives in either spelling, so each is resolved tolerantly: a value that maps to
  // no glyph is neither drawn nor counted, and two spellings of one activity are one glyph.
  const activities = useMemo(() => {
    const resolved = new Set<RestActivitySlug>();
    for (const slug of row.activities ?? []) {
      const rest = resolveActivity(slug);
      if (rest !== undefined) {
        resolved.add(rest);
      }
    }

    return [...resolved];
  }, [row.activities]);
  const visibleActivities = activities.slice(0, MAX_ACTIVITY_ICONS);
  const overflowCount = activities.length - visibleActivities.length;

  return (
    <div
      aria-label={words.search.selectAria(row.title)}
      aria-selected={selected}
      className={"mtya-search-row"}
      // The row is the marquee host: a single hover/focus drives the title and
      // text-description reveal for the MarqueeText elements it wraps.
      data-marquee-host
      data-selected={selected || undefined}
      id={id}
      onClick={() => onSelect(row)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onSelect(row);
        }
      }}
      // Selecting a result must win over the bar's blur-close: the bar's onBlur
      // fires when the row takes the pointer, so prevent the default focus shift
      // and run the activation on click, keeping the dropdown open through the
      // gesture rather than closing it out from under the click.
      onMouseDown={(event) => event.preventDefault()}
      ref={ref}
      role="option"
      tabIndex={-1}
    >
      <Group align="center" justify="space-between">
        {/* mantine:exempt (see .titleColumn): flex:1 + minWidth:0 lets the title
            column shrink/clip so the activity cluster sits beside it without
            wrapping and the name keeps priority. */}
        <Stack className={"mtya-search-row-title-column"} gap={0}>
          {/* The title clips to one line through MarqueeText, which slides it on
              hover when it overflows; the match highlight rides through as the
              rendered children while the plain title drives the measurement. */}
          <MarqueeText className={"mtya-search-row-title"} text={row.title}>
            {renderTitle(row.title, row.matched)}
          </MarqueeText>
          {row.secondary ? <SecondaryLine secondary={row.secondary} /> : null}
        </Stack>
        {activities.length > 0 ? (
          <Group
            aria-label={words.search.activitiesAria}
            className={"mtya-search-row-activities"}
            gap="xxs"
          >
            {visibleActivities.map((slug) => (
              <ClusterActivityIcon
                key={slug}
                label={activityNames.get(slug)}
                size={ACTIVITY_ICON_SIZE}
                slug={slug}
              />
            ))}
            {overflowCount > 0 ? (
              <Text c="dimmed" size="xs">
                {`+${overflowCount}`}
              </Text>
            ) : null}
          </Group>
        ) : null}
      </Group>
    </div>
  );
});
