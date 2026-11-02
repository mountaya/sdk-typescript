import { Button, Group, Stack, Text, ThemeIcon } from "@mantine/core";
import { type CSSProperties, useMemo } from "react";

import { localizedName } from "@mountaya/elements/i18n";
import type { SearchRow, SearchSection } from "@mountaya/elements/search";
import { toolErrorCodeSchema } from "@mountaya/studio";
import type { StudioStrings } from "@mountaya/studio/strings";

import { useStudioPreferences } from "../../headless/hooks/useStudioPreferences.js";
import { useStudioActivities } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { ListSkeleton } from "../../primitives/components/ListSkeleton.js";
import { iconSizes } from "../../rules/sizing.js";
import { ResultRow } from "./ResultRow.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["failure", "search"] as const;

/**
 * sectionFailureLine words a failed section for a reader, most specific first, in the order
 * `failureAlertFor` resolves a refused dispatch's reason:
 *
 *  1. `detail`, the server's own sentence, where the rejection held one;
 *  2. the failure copy's sentence for `code`, where the studio's vocabulary holds that code;
 *  3. `message`, which is the API's own sentence for a branch it reported failed.
 *
 * A refused search round rejects with a message written for a log (the tool's name and what
 * its handler said), so the message is printed only where the rejection states nothing a reader
 * is worded from. An empty detail is read as none.
 */
const sectionFailureLine = (
  failed: Extract<SearchSection["state"], { kind: "error" }>,
  failure: StudioStrings["failure"],
): string => {
  if (failed.detail) {
    return failed.detail;
  }

  const code = toolErrorCodeSchema.safeParse(failed.code);

  return code.success ? failure[code.data] : failed.message;
};

/**
 * LoadingSkeleton renders the per-tab placeholder shown while a category's
 * fan-out call is in flight. The shared list skeleton's defaults (three
 * row-height stripes) telegraph "results are coming" without dominating the
 * panel, so it composes that directly.
 */
const LoadingSkeleton = () => <ListSkeleton />;

/**
 * resultOptionId derives the stable DOM id for one result row from the listbox
 * id and the row's own id. The bar's aria-activedescendant and the row's `id`
 * attribute both compute it here so the combobox relationship stays in lockstep:
 * a screen reader resolves the active row by matching the two.
 */
export const resultOptionId = (listboxId: string, rowId: string): string =>
  `${listboxId}-option-${rowId}`;

/**
 * listboxStyle lays the result rows out as a zero-margin, zero-padding flex column
 * so the native `<div role="listbox">` carries no list chrome of its own. `width: 0`
 * paired with `min-width: 100%` pins the listbox to the ScrollArea viewport width
 * without letting it grow: Mantine wraps the viewport content in a `display: table`
 * box that otherwise shrink-wraps to the rows' widest title, pushing the row past the
 * viewport into a horizontal overflow that clips the trailing activity glyphs and
 * stops the title from ever measuring as overflowing. Capping the width here makes a
 * long title clip (and marquee on hover) instead. Hoisted so the object is a stable
 * reference rather than rebuilt on every results render.
 */
const listboxStyle = {
  display: "flex",
  flexDirection: "column",
  margin: 0,
  minWidth: "100%",
  padding: 0,
  width: 0,
} satisfies CSSProperties;

/**
 * ResultsListProps wires the active section's rows + the per-row click handler
 * + the keyboard selection cursor. `listboxId` is the id the bar's
 * aria-controls/activedescendant target, so each row derives its own option id
 * from it. onRetry re-runs the current query from the top, so a branch that
 * failed gets another fan-out without the reader having to retype.
 */
interface ResultsListProps {
  activeSection: SearchSection;
  listboxId: string;
  onSelect: (row: SearchRow) => void;
  onRetry: () => void;
  selectedIndex: number;
}

/**
 * ResultsList renders the active category's body. Three branches: loading
 * shows the skeleton; errored shows the inline retry control + a warning glyph
 * icon + message; settled-with-rows shows the listbox.
 */
export const ResultsList = ({
  activeSection,
  listboxId,
  onRetry,
  onSelect,
  selectedIndex,
}: ResultsListProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const language = useStudioPreferences()?.language;
  const categories = useStudioActivities();

  // Localized activity names keyed by REST slug, resolved once from the catalog so each
  // result row's activity glyphs can carry a tooltip naming the activity, rather than
  // every row reading the catalog itself.
  const activityNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const category of categories) {
      for (const activity of category.children) {
        map.set(activity.slug, localizedName(activity, language ?? "en"));
      }
    }

    return map;
  }, [categories, language]);

  if (activeSection.state.kind === "loading") {
    return <LoadingSkeleton />;
  }

  if (activeSection.state.kind === "error") {
    return (
      <Stack align="center" gap="sm" py="md">
        <ThemeIcon color="red" size={36} variant="light">
          <Glyph name="warning" size={iconSizes.lg} />
        </ThemeIcon>
        <Text c="red" ta="center">
          {words.search.error}
        </Text>
        <Text c="dimmed" size="xs" ta="center">
          {sectionFailureLine(activeSection.state, words.failure)}
        </Text>
        <Group justify="center">
          <Button onClick={onRetry} variant="default">
            {words.search.retry}
          </Button>
        </Group>
      </Stack>
    );
  }

  if (activeSection.results.length === 0) {
    return (
      <Text c="dimmed" py="md" ta="center">
        {words.search.empty.title}
      </Text>
    );
  }

  return (
    // mantine:exempt: the listbox carries the ARIA `role="listbox"` contract
    // the rows pair with (`role="option"`); a Mantine layout primitive would
    // wrap an extra div and lose the row-listbox parent/child a11y relationship.
    <div
      aria-label={words.search.category[activeSection.id]}
      id={listboxId}
      role="listbox"
      style={listboxStyle}
    >
      {activeSection.results.map((row, index) => (
        <ResultRow
          activityNames={activityNames}
          id={resultOptionId(listboxId, row.id)}
          key={row.id}
          onSelect={onSelect}
          row={row}
          selected={index === selectedIndex}
        />
      ))}
    </div>
  );
};
