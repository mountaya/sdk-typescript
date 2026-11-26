import {
  DEFAULT_SEGMENT_TABLE_COLUMNS,
  DEFAULT_WAYPOINT_TABLE_COLUMNS,
  type SegmentTableColumn,
  type WaypointTableColumn,
} from "@mountaya/elements/profile";

import type { EmbedConfig } from "../../search/rules/params.js";
import { EMBED_SECTION_ORDER, type EmbedSectionId, sectionFields } from "./embedSectionFields.js";
import {
  arraysDifferByContents,
  type EmbedConfigField,
  type EmbedConfigFieldKey,
} from "./snippet.js";

/**
 * EMBED_ELEMENTS is what an itinerary can be embedded as, in the order the embed wizard offers
 * them: the interactive map first, then the tables that read the same itinerary as rows.
 *
 * The map is the hosted embed, an iframe of the Embedded Studio, and is configured by the
 * embed's own URL parameters. A table is a component of `@mountaya/elements-react` a
 * developer renders in their own application with the organization's publishable key, so it
 * has no URL and no parameter: what configures it is the props its snippet states.
 */
export const EMBED_ELEMENTS = ["map", "segment-table", "waypoint-table"] as const;

/** EmbedElement is one thing an itinerary can be embedded as. */
export type EmbedElement = (typeof EMBED_ELEMENTS)[number];

/** EmbedTableElement is an element delivered as a component, as opposed to the hosted map. */
export type EmbedTableElement = Exclude<EmbedElement, "map">;

/**
 * isEmbedTableElement narrows an element to one delivered as a component.
 *
 * @param element The element.
 * @returns Whether it is a table.
 */
export const isEmbedTableElement = (element: EmbedElement): element is EmbedTableElement =>
  element !== "map";

/**
 * EmbedElementSection is one section the embed wizard lays an element's settings out in.
 *
 * `general` is what the element shows and who may embed it. `defaultView`, `appearance`,
 * `controls`, `profile` and `layers` are the map's own groups. `columns` is what a table
 * carries. `code` is what makes the element live on a site: the key, the snippet and the sites
 * allowed to show it.
 */
export type EmbedElementSection =
  | "appearance"
  | "code"
  | "columns"
  | "controls"
  | "defaultView"
  | "general"
  | "layers"
  | "profile";

/**
 * isPerEmbedSection narrows a configuration group to one a publisher sets per embed. The
 * collection group is the organization's alone, so it is no section of the wizard.
 */
const isPerEmbedSection = (
  section: EmbedSectionId,
): section is Exclude<EmbedSectionId, "collection"> => section !== "collection";

/**
 * embedElementSections answers the sections an element's settings are laid out in, in order:
 * what it shows, how it looks and behaves, and its code last.
 *
 * The map takes the configuration groups of {@link EMBED_SECTION_ORDER} after its default
 * view. A table takes its columns and the part of the appearance a table has. `general` leads
 * only where the caller says it holds something: a section with nothing in it is not listed.
 *
 * @param element The element.
 * @param withGeneral Whether the element has something general to state: an itinerary's
 *   visibility, a collection to frame a map's itinerary in, or the itinerary of a collection a
 *   table lists.
 * @returns The sections, in the order the wizard lists them.
 */
export const embedElementSections = (
  element: EmbedElement,
  withGeneral: boolean,
): readonly EmbedElementSection[] => {
  const own: readonly EmbedElementSection[] = isEmbedTableElement(element)
    ? ["columns", "appearance"]
    : ["defaultView", ...EMBED_SECTION_ORDER.filter(isPerEmbedSection)];

  return [...(withGeneral ? (["general"] as const) : []), ...own, "code"];
};

/**
 * The configuration fields a table reads: the language its words are written in and the
 * system its distances are stated in. Everything else an embed configures is the map's.
 */
const tableFieldKeys: ReadonlySet<EmbedConfigFieldKey> = new Set<EmbedConfigFieldKey>([
  "preferredLanguage",
  "preferredUnitLength",
]);

/**
 * embedElementSupportsField answers whether an element reads a field of the embed
 * configuration, so the wizard shows an element only the settings it supports.
 *
 * @param element The element.
 * @param key The configuration field.
 * @returns True for every field under the map, and under a table for its language and its
 *   distance units alone.
 */
export const embedElementSupportsField = (
  element: EmbedElement,
  key: EmbedConfigFieldKey,
): boolean => !isEmbedTableElement(element) || tableFieldKeys.has(key);

/**
 * embedElementSectionFields answers the fields of one configuration group an element reads, in
 * the order the group lists them: the controls the wizard draws for that element's section.
 *
 * @param element The element.
 * @param section The configuration group.
 * @returns The group's descriptors the element supports.
 */
export const embedElementSectionFields = (
  element: EmbedElement,
  section: EmbedSectionId,
): readonly EmbedConfigField[] =>
  sectionFields(section).filter((field) => embedElementSupportsField(element, field.key));

/**
 * embedSectionChanges counts the fields of one configuration group that stand apart from the
 * organization's defaults, among those the element reads.
 *
 * It is the figure the wizard states beside the group's section, and zero is what disables the
 * section's reset: there is nothing to return to.
 *
 * @param element The element.
 * @param section The configuration group.
 * @param config The configuration as the publisher has it.
 * @param defaults The organization's resolved defaults.
 * @returns How many of the group's fields differ from their default.
 */
export const embedSectionChanges = (
  element: EmbedElement,
  section: EmbedSectionId,
  config: EmbedConfig,
  defaults: EmbedConfig,
): number =>
  embedElementSectionFields(element, section).filter((field) => {
    const value = config[field.key];
    const fallback = defaults[field.key];

    // A layer allowlist is read by its members: a list reordered is the same list, as the
    // snippet's own diff reads it.
    return Array.isArray(value) && Array.isArray(fallback)
      ? arraysDifferByContents(value, fallback)
      : value !== fallback;
  }).length;

/**
 * EMBED_SEGMENT_TABLE_COLUMNS is every column the segment table draws for itself, in the order
 * the embed wizard lists them and a table built from them carries them.
 */
export const EMBED_SEGMENT_TABLE_COLUMNS: readonly SegmentTableColumn[] = [
  "segment",
  "profile",
  "distance",
  "elevation",
  "altitude",
  "duration",
  "difficulty",
];

/**
 * EMBED_WAYPOINT_TABLE_COLUMNS is every column the waypoint table draws for itself, in the
 * order the embed wizard lists them and a table built from them carries them.
 */
export const EMBED_WAYPOINT_TABLE_COLUMNS: readonly WaypointTableColumn[] = [
  "waypoint",
  "profile",
  "distance",
  "elevation",
  "altitude",
  "amenities",
  "cutoff",
  "properties",
];

/**
 * EmbedTableOptions is what the embed wizard holds for the tables, beside the configuration it
 * shares with the map: the columns each table carries, and whether the waypoint table offers
 * its service filter.
 *
 * Both column lists are held at once, so a reader moving between the two tables finds each as
 * they left it.
 */
export interface EmbedTableOptions {
  /** The segment table's columns, in the order of {@link EMBED_SEGMENT_TABLE_COLUMNS}. */
  readonly segmentColumns: readonly SegmentTableColumn[];
  /** Whether the waypoint table lets a visitor filter its rows by the services they offer. */
  readonly serviceFilter: boolean;
  /** The waypoint table's columns, in the order of {@link EMBED_WAYPOINT_TABLE_COLUMNS}. */
  readonly waypointColumns: readonly WaypointTableColumn[];
}

/**
 * defaultEmbedTableOptions is the tables as their elements draw them with nothing stated: each
 * with its default columns, and no service filter.
 */
export const defaultEmbedTableOptions: EmbedTableOptions = {
  segmentColumns: DEFAULT_SEGMENT_TABLE_COLUMNS,
  serviceFilter: false,
  waypointColumns: DEFAULT_WAYPOINT_TABLE_COLUMNS,
};

/**
 * toggleEmbedTableColumn answers a table's columns with one switched on or off, kept in the
 * order `all` lists them, so the table reads in one order however its columns were chosen.
 *
 * The table's first column names each row, and a table without it states figures about
 * nothing: it stays whatever is asked.
 *
 * @param all Every column the table draws for itself, in order.
 * @param columns The columns the table carries now.
 * @param column The column to switch.
 * @param shown Whether the column is to be shown.
 * @returns The columns the table carries after the switch.
 */
export const toggleEmbedTableColumn = <TColumn extends string>(
  all: readonly TColumn[],
  columns: readonly TColumn[],
  column: TColumn,
  shown: boolean,
): readonly TColumn[] =>
  all.filter((candidate, index) =>
    candidate === column ? shown || index === 0 : columns.includes(candidate),
  );

/**
 * embedTableColumns answers the columns one table carries, out of the options the wizard holds
 * for both.
 *
 * @param element The table.
 * @param options The tables' options.
 * @returns The table's columns, in order.
 */
export const embedTableColumns = (
  element: EmbedTableElement,
  options: EmbedTableOptions,
): readonly string[] =>
  element === "segment-table" ? options.segmentColumns : options.waypointColumns;

/**
 * embedTableChanges counts how far one table stands from its element as it ships: each column
 * shown that the default leaves out, each default column left out, and the service filter where
 * the waypoint table offers it.
 *
 * It is the figure the wizard states beside a table's section, so a reader sees at a glance
 * that the snippet states something of its own.
 *
 * @param element The table.
 * @param options The tables' options.
 * @returns The count, zero for a table left as it ships.
 */
export const embedTableChanges = (
  element: EmbedTableElement,
  options: EmbedTableOptions,
): number => {
  const columns = embedTableColumns(element, options);
  const defaults: readonly string[] =
    element === "segment-table" ? DEFAULT_SEGMENT_TABLE_COLUMNS : DEFAULT_WAYPOINT_TABLE_COLUMNS;
  const moved =
    columns.filter((column) => !defaults.includes(column)).length +
    defaults.filter((column) => !columns.includes(column)).length;

  return moved + (element === "waypoint-table" && options.serviceFilter ? 1 : 0);
};
