import { Divider, Stack, Text } from "@mantine/core";

import { useMountayaScopedStrings } from "@mountaya/elements-react";
import type { SegmentTableColumn, WaypointTableColumn } from "@mountaya/elements/profile";
import {
  defaultEmbedTableOptions,
  EMBED_SEGMENT_TABLE_COLUMNS,
  EMBED_WAYPOINT_TABLE_COLUMNS,
  type EmbedTableElement,
  type EmbedTableOptions,
  embedTableChanges,
  toggleEmbedTableColumn,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { SectionHead } from "../../sections/components/SectionHead.js";
import { EmbedSectionReset } from "./EmbedConfigForm.js";
import { EmbedToggleSwitch } from "./EmbedFieldControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls", "embed", "preferences"] as const;

/** The elements section a column is named from: the words the table heads its columns with. */
const TABLE_SECTIONS = ["table"] as const;

/** EmbedColumnsSectionProps carry the table, what the wizard holds for it, and its setter. */
interface EmbedColumnsSectionProps {
  readonly element: EmbedTableElement;
  readonly onChange: (options: EmbedTableOptions) => void;
  readonly options: EmbedTableOptions;
}

/**
 * EmbedColumnsSection is where a publisher chooses what a table states: one switch per column
 * the element draws for itself, and the waypoint table's service filter.
 *
 * **A column is named as the table heads it.** Each switch reads its label from the elements'
 * own words, the heading the table draws over that column, so the list and the preview beside
 * it say the same thing, in the studio's language. What the column states is the sentence
 * under it.
 *
 * **The columns keep the table's own order.** A switch shows or hides a column and never moves
 * one: the snippet lists them in the order the element documents, and a developer who wants
 * another reorders the list in the code, where a column of their own goes too.
 *
 * **The column that names each row is always shown**, and says so: a table without it states
 * figures about nothing.
 *
 * The heading ends on the reset that returns the table to the element as it ships: its default
 * columns and, for the waypoint table, no filter.
 */
export const EmbedColumnsSection = ({ element, onChange, options }: EmbedColumnsSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { table } = useMountayaScopedStrings(TABLE_SECTIONS);
  const copy = words.embed.columns;

  const toggleSegment = (column: SegmentTableColumn, shown: boolean) =>
    onChange({
      ...options,
      segmentColumns: toggleEmbedTableColumn(
        EMBED_SEGMENT_TABLE_COLUMNS,
        options.segmentColumns,
        column,
        shown,
      ),
    });

  const toggleWaypoint = (column: WaypointTableColumn, shown: boolean) =>
    onChange({
      ...options,
      waypointColumns: toggleEmbedTableColumn(
        EMBED_WAYPOINT_TABLE_COLUMNS,
        options.waypointColumns,
        column,
        shown,
      ),
    });

  // The reset returns this table alone to the element as it ships, and leaves the other table's
  // columns where its reader set them.
  const reset = () =>
    onChange(
      element === "segment-table"
        ? { ...options, segmentColumns: defaultEmbedTableOptions.segmentColumns }
        : {
            ...options,
            serviceFilter: defaultEmbedTableOptions.serviceFilter,
            waypointColumns: defaultEmbedTableOptions.waypointColumns,
          },
    );

  return (
    <Stack gap="lg">
      <SectionHead
        action={
          <EmbedSectionReset
            description={words.embed.reset.columns.description}
            disabled={embedTableChanges(element, options) === 0}
            onClick={reset}
            title={words.embed.reset.columns.title}
          />
        }
        description={words.embed.sectionHelp.columns}
        title={words.embed.sections.columns}
      />

      <Stack gap="sm">
        {element === "segment-table"
          ? EMBED_SEGMENT_TABLE_COLUMNS.map((column) =>
              column === "segment" ? (
                <EmbedToggleSwitch
                  checked
                  description={copy.locked}
                  disabled
                  key={column}
                  label={table[column]}
                  onChange={() => {}}
                />
              ) : (
                <EmbedToggleSwitch
                  checked={options.segmentColumns.includes(column)}
                  description={copy.segment[column]}
                  key={column}
                  label={table[column]}
                  onChange={(shown) => toggleSegment(column, shown)}
                />
              ),
            )
          : EMBED_WAYPOINT_TABLE_COLUMNS.map((column) =>
              column === "waypoint" ? (
                <EmbedToggleSwitch
                  checked
                  description={copy.locked}
                  disabled
                  key={column}
                  label={table[column]}
                  onChange={() => {}}
                />
              ) : (
                <EmbedToggleSwitch
                  checked={options.waypointColumns.includes(column)}
                  description={copy.waypoint[column]}
                  key={column}
                  label={table[column]}
                  onChange={(shown) => toggleWaypoint(column, shown)}
                />
              ),
            )}
      </Stack>

      {element === "waypoint-table" ? (
        <>
          <Divider />
          <Stack gap="sm">
            <Text variant="section-label">{copy.filter.heading}</Text>
            <EmbedToggleSwitch
              checked={options.serviceFilter}
              description={copy.filter.description}
              label={copy.filter.label}
              onChange={(serviceFilter) => onChange({ ...options, serviceFilter })}
            />
          </Stack>
        </>
      ) : null}
    </Stack>
  );
};
