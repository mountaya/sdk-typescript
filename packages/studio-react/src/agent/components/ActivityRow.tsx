import { Box, Code, Collapse, Group, Loader, Stack, Text, UnstyledButton } from "@mantine/core";
import type { CSSProperties } from "react";
import { memo, useId, useState } from "react";

import type { ActivityEntry } from "@mountaya/elements/agent";
import type { StudioStrings } from "@mountaya/studio/strings";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["prompt"] as const;

/** The bundle as this module reads it: the sections above, and nothing else. */
type Words = Pick<StudioStrings, (typeof SECTIONS)[number]>;

/**
 * ActivityRowProps carries one tool action's settled-or-running transcript row.
 */
interface ActivityRowProps {
  entry: ActivityEntry;
}

/**
 * abandonedLabel names an action the run gave up on, or returns null when it did not. A timeout
 * and a stopped run settle the same row and mean different things: one is something going wrong,
 * the other is the user's own decision, and telling them apart is the difference between a
 * puzzling row and an obvious one.
 */
const abandonedLabel = (entry: ActivityEntry, words: StudioStrings["prompt"]): string | null => {
  if (entry.status !== "abandoned") {
    return null;
  }

  return entry.abandonedReason === "timeout" ? words.activityNoResponse : words.activityNotRun;
};

/** stated answers a text that says something, or null for one that is absent, empty or blank. */
const stated = (text: string | null): string | null =>
  text !== null && text.trim().length > 0 ? text : null;

/**
 * firstLine returns the first line of an error that says something, so the collapsed row stays
 * one line, or null for an error with no such line.
 */
const firstLine = (text: string): string | null =>
  text.split("\n").find((line) => line.trim().length > 0) ?? null;

/**
 * The hues the settled status glyphs wear.
 *
 * Styles rather than props: a glyph paints from `currentColor` and takes no colour of its
 * own, which is what lets an installed set be swapped without losing the palette. Hoisted so
 * each is one object rather than a fresh literal per row.
 */
const doneTint = { color: "var(--mantine-color-teal-6)" } satisfies CSSProperties;
const failedTint = { color: "var(--mantine-color-red-6)" } satisfies CSSProperties;
const notRunTint = { color: "var(--mantine-color-dimmed)" } satisfies CSSProperties;

/**
 * statusIcon renders the row's single semantic glyph: dots named as an action in progress
 * while the tool runs, then a teal check, a red cross, or a dimmed slash once it settles. One
 * icon semantic only (status), and it is the only place the outcome is stated: the collapsed
 * label is the tool's own summary, or its name, which reads the same whether the action
 * succeeded, failed, or was declined. Each settled glyph therefore names its outcome in a
 * localized title, so the row settles the same way for a screen reader as it does on screen
 * (the declined slash even distinguishes a timeout from a user's decline).
 * The glyphs stay outline (no fill), sized at most {@link iconSizes.sm}.
 */
const statusIcon = (entry: ActivityEntry, words: Words) => {
  if (entry.status === "running") {
    return (
      <Loader
        aria-label={words.prompt.activityRunning}
        role="img"
        size={iconSizes.xs}
        type="dots"
      />
    );
  }

  if (entry.status === "ok") {
    return (
      <Glyph label={words.prompt.activityDone} name="check" size={iconSizes.sm} style={doneTint} />
    );
  }

  if (entry.status === "error") {
    return (
      <Glyph
        label={words.prompt.activityFailed}
        name="error"
        size={iconSizes.sm}
        style={failedTint}
      />
    );
  }

  return (
    <Glyph
      label={abandonedLabel(entry, words.prompt) ?? words.prompt.activityNotRun}
      name="skipped"
      size={iconSizes.sm}
      style={notRunTint}
    />
  );
};

/**
 * ActivityRowBase renders one agent tool action as a permanent, collapsible
 * transcript row: a single line of status icon + human label, with a chevron on
 * the right that expands the details (the tool name, the bounded input, and the
 * full summary or error). It is collapsed by default and keeps its open/closed
 * state in ephemeral local state, since it is per-row UI and never store state. A
 * running row shows the tool name in a quiet technical treatment until it settles
 * to its summary. The chevron and details only appear when there is more to show
 * than the collapsed line already carries, so a bare server summary reads as a
 * plain one-liner.
 */
const ActivityRowBase = ({ entry }: ActivityRowProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const [open, setOpen] = useState(false);
  const detailsId = useId();

  // The settled collapsed label: the summary, falling back to the error's first
  // line, then the tool name, then a textual status fallback so a row is never
  // blank. Also feeds the disclosure's accessible name.
  //
  // Each text is read as absent where it says nothing: a tool may answer an empty summary, and
  // an empty string would otherwise be the label. The status fallback follows the outcome, so a
  // failed action that states no text does not read as completed.
  const settledLabel =
    stated(entry.label) ??
    (entry.error === null ? null : firstLine(entry.error)) ??
    stated(entry.name) ??
    abandonedLabel(entry, words.prompt) ??
    (entry.status === "error" ? words.prompt.activityFailed : words.prompt.activityDone);

  // A row has details worth expanding only when it carries more than the collapsed
  // line shows: the tool name, the captured input, or the full error text.
  const hasDetails = Boolean(entry.name || entry.input || entry.error || entry.recovery);
  const ariaName = stated(entry.name) ?? settledLabel;
  const detailText = entry.error ?? entry.label;

  const collapsed = (
    <>
      {statusIcon(entry, words)}
      {entry.status === "running" ? (
        <Text c="dimmed" className={"mtya-activity-row-label"} ff="monospace" truncate>
          {stated(entry.name) ?? words.prompt.activityRunning}
        </Text>
      ) : (
        <Text className={"mtya-activity-row-label"} truncate>
          {settledLabel}
        </Text>
      )}
    </>
  );

  return (
    <Box className={"mtya-activity-row"}>
      {hasDetails ? (
        <UnstyledButton
          aria-controls={detailsId}
          aria-expanded={open}
          aria-label={
            open ? words.prompt.activityHide(ariaName) : words.prompt.activityShow(ariaName)
          }
          className={"mtya-activity-row-button"}
          onClick={() => setOpen((value) => !value)}
        >
          <Group>
            {collapsed}
            <Glyph
              className={"mtya-activity-row-chevron"}
              data-open={open || undefined}
              name="chevron-right"
              size={iconSizes.sm}
            />
          </Group>
        </UnstyledButton>
      ) : (
        <Group className={"mtya-activity-row-static"}>{collapsed}</Group>
      )}
      {hasDetails ? (
        <Collapse expanded={open} keepMounted={false}>
          <Box id={detailsId} pb="xs" pt="xxs" px="xs">
            <Stack gap="xxs">
              {entry.name ? (
                <Text c="dimmed" className={"mtya-activity-row-detail"} ff="monospace">
                  {entry.name}
                </Text>
              ) : null}
              {entry.input ? (
                <Code block className={"mtya-activity-row-input"}>
                  {entry.input}
                </Code>
              ) : null}
              {detailText ? (
                <Text c={entry.error ? "red.6" : "dimmed"} className={"mtya-activity-row-detail"}>
                  {detailText}
                </Text>
              ) : null}
              {entry.recovery ? (
                // Dimmed rather than red: this is what the run is about to try, not
                // more of what went wrong. Rendering it in the failure's colour
                // would read as a second error.
                <Text c="dimmed" className={"mtya-activity-row-detail"}>
                  {entry.recovery}
                </Text>
              ) : null}
            </Stack>
          </Box>
        </Collapse>
      ) : null}
    </Box>
  );
};

/**
 * ActivityRow memoizes the row: a settled entry is a stable object, so the row
 * stays render-free across the deferred transcript commits the streaming tail
 * triggers, and only the row still running (its entry replaced on settle) re-renders.
 */
export const ActivityRow = memo(ActivityRowBase);
