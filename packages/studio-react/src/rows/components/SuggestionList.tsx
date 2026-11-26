import { Group, Stack, Text, Tooltip } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { EmptyState } from "../../primitives/components/EmptyState.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * dimmedTint tints the hint glyph to match the dimmed text beside it.
 *
 * A style rather than a prop: a glyph paints from `currentColor` and takes no colour of its
 * own. Hoisted so it is one object rather than a fresh literal per render.
 */
const dimmedTint = { color: "var(--mantine-color-dimmed)" } satisfies CSSProperties;

/**
 * SuggestionListProps carry what the frame around a set of route candidates says: its `title`,
 * the `hint` its info mark opens on, how many candidates it holds, and the rows themselves.
 *
 * The words arrive as props rather than from the studio's copy because each surface that offers
 * candidates names them in its own words: the suggestions panel offers itineraries to start
 * from, and the co-pilot's conversation offers routes for the itinerary already open.
 */
interface SuggestionListProps {
  /** One row per candidate, or a {@link SuggestionListEmpty} where there is none. */
  readonly children?: ReactNode | undefined;
  /** How many candidates the frame holds, written at the header's right while above zero. */
  readonly count: number;
  /** The sentence the info mark beside the title opens on. */
  readonly hint: string;
  /** The list's name, written as the header's label. */
  readonly title: string;
}

/**
 * SuggestionList is the one frame generated route candidates are offered in, by the suggestions
 * panel and by the co-pilot's conversation alike, so a candidate reads the same wherever it is
 * put in front of a reader.
 *
 * A dimmed field-style label heads it, with an info mark beside it whose tooltip carries the
 * hint (kept out of the row chrome) and the candidate count at the right. Under it, a bordered
 * box holds one padded row per candidate with a hairline between rows, and the stylesheet paints
 * those rows: the neutral surface under the pointer, the primary edge on the candidate the map
 * shows, and a dimmed row that takes no action.
 */
export const SuggestionList = ({ children, count, hint, title }: SuggestionListProps) => (
  <Stack gap="xxs">
    <Group justify="space-between">
      {/* The label matches the form input labels (dimmed, xs, medium weight) so the
          candidates read as one family with the fields around them. */}
      <Group gap="xxs">
        <Text c="dimmed" fw={500} fz="xs">
          {title}
        </Text>
        {/* The hint opens beside the mark at the standard studio tooltip size, and its label
            takes the tooltip's own colour, which inverts with the colour scheme as its
            background does. */}
        <Tooltip label={<Text size="xs">{hint}</Text>} position="right">
          {/* The span is the tooltip TARGET: the published glyph draws an svg and forwards
              neither a ref nor a hover, so a trigger attached to it would never open. */}
          <span aria-label={hint} role="img" style={dimmedTint}>
            <Glyph name="info" size={iconSizes.xs} />
          </span>
        </Tooltip>
      </Group>
      {count > 0 ? (
        <Text c="dimmed" size="xs">
          {count}
        </Text>
      ) : null}
    </Group>

    <div className="mtya-suggestion-list-box">{children}</div>
  </Stack>
);

/** SuggestionListEmptyProps carry the explainer a frame holding no candidate shows. */
interface SuggestionListEmptyProps {
  /** What to change for candidates to be found. */
  readonly description: string;
  /** That nothing was found. */
  readonly title: string;
}

/**
 * SuggestionListEmpty fills a {@link SuggestionList} whose request found no candidate: the
 * shared compact empty state inside the same bordered box, so the section reads the same whether
 * or not candidates were found. It is static copy rather than a row, so the stylesheet withholds
 * the row's hover paint and pointer from it.
 */
export const SuggestionListEmpty = ({ description, title }: SuggestionListEmptyProps) => (
  <div className="mtya-suggestion-list-empty-row">
    <EmptyState
      description={description}
      icon={<Glyph name="explore" size={iconSizes.lg} />}
      size="compact"
      title={title}
    />
  </div>
);
