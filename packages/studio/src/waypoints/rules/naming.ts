import { DEFAULT_WAYPOINT_ICON } from "@mountaya/elements/icons";

import type { WaypointIcon } from "../../rules/types.js";

/**
 * defaultWaypointName returns the auto-name a waypoint reads when it carries no
 * user-set name: the icon's label followed by its 1-based occurrence among the
 * same-icon waypoints (a second water marker reads "Water #2"). The occurrence
 * is 1-based so the first same-icon waypoint reads "#1". The single source of
 * the convention so the sidenav row, the on-map sprite, and a created
 * waypoint's persisted name all read the same positional label.
 */
export const defaultWaypointName = (label: string, occurrence: number): string =>
  `${label} #${occurrence}`;

/**
 * WaypointIconLike is the slice of a waypoint the occurrence counter reads: the persisted waypoint
 * type carries more, but only `icon` participates here. The icon is nullable to match the wire
 * shape: a waypoint that carries no explicit icon (null = the default glyph) groups with the
 * waypoints that carry the default icon explicitly, so every waypoint that reads the default icon's
 * noun numbers in one sequence.
 */
export interface WaypointIconLike {
  icon: WaypointIcon | null;
}

/**
 * iconOf resolves the icon a waypoint is named and numbered by: its own, or
 * {@link DEFAULT_WAYPOINT_ICON} when it carries none.
 *
 * Every comparison between two waypoints' icons goes through it. The label is read from the
 * resolved icon, so a count over the raw one would number a waypoint with no icon and one
 * carrying the default icon apart while both read the same noun.
 */
const iconOf = (icon: WaypointIcon | null | undefined): WaypointIcon =>
  icon ?? DEFAULT_WAYPOINT_ICON;

/**
 * waypointIconOccurrence returns the 1-based count of waypoints sharing the
 * icon at `index`, counting from the head of the list up to and including
 * `index`. It is how a default name's number is derived: the third droplet
 * waypoint in display order reads occurrence 3, regardless of how many other
 * icons sit between them. A null icon (the default glyph) groups with the
 * waypoints carrying the default icon explicitly, since both read its noun. The
 * list is the actually-rendered order, so the numbering follows what the user
 * sees.
 */
export const waypointIconOccurrence = (
  waypoints: ReadonlyArray<WaypointIconLike>,
  index: number,
): number => {
  const entry = waypoints[index];
  if (entry === undefined) {
    return 0;
  }

  // Each icon is resolved before it is compared, so no icon and the default icon are one
  // group. An out-of-range slot is skipped and never resolved: an undefined slot would
  // otherwise read as a waypoint with the default icon.
  const target = iconOf(entry.icon);

  let occurrence = 0;
  for (let position = 0; position <= index; position += 1) {
    const candidate = waypoints[position];
    if (candidate !== undefined && iconOf(candidate.icon) === target) {
      occurrence += 1;
    }
  }

  return occurrence;
};

/**
 * WaypointIconNames is the icon-to-noun bank the waypoint naming rules read: one localized noun
 * per icon, as the studio's copy carries it under `waypointEditor.iconName`.
 *
 * Total over {@link WaypointIcon}, the endpoint flags included, because a waypoint the API
 * serves can carry any of them and each one needs a word to be named after.
 */
export type WaypointIconNames = Readonly<Record<WaypointIcon, string>>;

/**
 * waypointIconLabel resolves one icon to the localized noun a waypoint is auto-named after
 * ("Water", "Hut"). A waypoint with no explicit icon reads the label of
 * {@link DEFAULT_WAYPOINT_ICON}, and numbers with every waypoint that reads it.
 *
 * It is the one lookup from an icon to its noun, and the bank it reads is the icon picker's own:
 * that bank is keyed on the icon vocabulary and is the one a translator sees, so an auto-name and
 * the picker never disagree about what an icon is called, and no second bank exists to fall
 * behind the vocabulary.
 */
export const waypointIconLabel = (
  icon: WaypointIcon | null | undefined,
  names: WaypointIconNames,
): string => names[iconOf(icon)];

/**
 * waypointDefaultName builds the name a waypoint shows when it carries no name of its own: its
 * icon's localized label and its 1-based occurrence among the same-icon waypoints in the rendered
 * order, so a second water marker reads "Water #2".
 *
 * A waypoint with no explicit icon reads the default icon's label and numbers in one sequence
 * with the waypoints that carry the default icon explicitly. It is the one source of the
 * convention, so a list row, an elevation-profile marker and a map sprite number a waypoint
 * identically. A list names every row through {@link waypointDefaultNames}, which walks it once.
 *
 * @param waypoints The waypoints in the rendered order.
 * @param index The waypoint the name is built for.
 * @param names The icon-to-noun bank.
 * @param icon The glyph the waypoint at `index` is named after, where a form holds one the list
 * does not: it is counted among the rows before `index`. Defaults to that row's own icon; null
 * is the default glyph.
 */
export const waypointDefaultName = (
  waypoints: ReadonlyArray<WaypointIconLike>,
  index: number,
  names: WaypointIconNames,
  icon: WaypointIcon | null | undefined = waypoints[index]?.icon,
): string => {
  if (icon === waypoints[index]?.icon) {
    return defaultWaypointName(
      waypointIconLabel(icon, names),
      waypointIconOccurrence(waypoints, index),
    );
  }

  const target = iconOf(icon);
  const before = waypoints
    .slice(0, Math.max(0, index))
    .filter((waypoint) => iconOf(waypoint.icon) === target).length;

  return defaultWaypointName(waypointIconLabel(icon, names), before + 1);
};

/**
 * waypointDefaultNames builds the name every waypoint of a list shows when it carries none of its
 * own, in the list's order: the name {@link waypointDefaultName} builds for each row, counted in
 * one pass over the list where a call per row counts from the head each time.
 *
 * @param waypoints The waypoints in the rendered order.
 * @param names The icon-to-noun bank.
 * @returns One name per waypoint, at the waypoint's index.
 */
export const waypointDefaultNames = (
  waypoints: ReadonlyArray<WaypointIconLike>,
  names: WaypointIconNames,
): string[] => {
  const counts = new Map<WaypointIcon, number>();

  return waypoints.map((waypoint) => {
    const icon = iconOf(waypoint.icon);
    const occurrence = (counts.get(icon) ?? 0) + 1;
    counts.set(icon, occurrence);

    return defaultWaypointName(waypointIconLabel(icon, names), occurrence);
  });
};

/**
 * nextWaypointDefaultName is the default name a waypoint about to be CREATED with `icon` takes:
 * the icon's localized label, numbered one past the saved waypoints carrying the same icon, so a
 * second water marker reads "Water #2". No icon and the default icon count as one icon, as they do
 * for {@link waypointIconOccurrence}.
 *
 * It is how a point of interest with no name of its own is still created with one, which the API
 * requires of every `poi` waypoint.
 */
export const nextWaypointDefaultName = (
  saved: ReadonlyArray<WaypointIconLike>,
  icon: WaypointIcon | null,
  names: WaypointIconNames,
): string =>
  defaultWaypointName(
    waypointIconLabel(icon, names),
    saved.filter((waypoint) => iconOf(waypoint.icon) === iconOf(icon)).length + 1,
  );

/**
 * resolveWaypointName returns a waypoint's display name: its own name when it has a non-empty
 * one, otherwise `defaultName`, which {@link waypointDefaultName} builds. A list row and an
 * elevation-profile tooltip resolve through it, so an unnamed waypoint reads the same label
 * everywhere it appears.
 */
export const resolveWaypointName = (name: string | null, defaultName: string): string =>
  name !== null && name !== "" ? name : defaultName;
