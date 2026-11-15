import type { LineString } from "geojson";

import { extractLines } from "../../geo/rules/geometry.js";
import type { ItinerarySegment, ItinerarySegmentGroup } from "./itinerary.js";
import { maxOrNull, minOrNull, sumOrNull } from "./nullable.js";

/**
 * SEGMENT_GROUP_MIN_MEMBERS is the smallest run a group may cover. A one-segment
 * group is indistinguishable from setting that segment's own name and colour, so the
 * floor is two: the same floor the server enforces, stated once here so the boundary
 * schema, the range picker and the server agree by construction rather than by comment.
 */
export const SEGMENT_GROUP_MIN_MEMBERS = 2;

/**
 * SEGMENT_GROUP_ID_PREFIX marks the synthetic id a collapsed group carries on the
 * elevation profile. A real segment id is a UUID, which can never contain a colon,
 * so the prefix is a sentinel no persisted entity can collide with. That is what
 * lets the chart, the chooser, and the hover readout key a whole group the same way
 * they key a single segment, with no widened selection vocabulary anywhere.
 */
export const SEGMENT_GROUP_ID_PREFIX = "group:";

/**
 * segmentGroupOptionId is the synthetic id a collapsed group is keyed by: the one
 * builder for the sentinel, so a producer and a reader cannot spell it differently.
 */
export const segmentGroupOptionId = (groupId: string): string =>
  `${SEGMENT_GROUP_ID_PREFIX}${groupId}`;

/**
 * groupIdForSegment resolves the group a segment belongs to, or null when it belongs
 * to none (or the chain does not carry the id at all). Membership lives on the
 * SEGMENT (`group_id` on each entry, not a member list on the group), so the chain
 * is the thing that answers it, and this is the one reader of that field outside the
 * projection below.
 */
export const groupIdForSegment = (
  segments: readonly ItinerarySegment[],
  segmentId: string,
): string | null => segments.find((segment) => segment.id === segmentId)?.group_id ?? null;

/**
 * segmentIdsForOption resolves whatever a profile chooser yields (a real segment id
 * or a collapsed group's synthetic `group:<id>`) into the chain ids it stands for,
 * in chain order. A real id yields itself (when the chain carries it); a group id
 * yields every member; an id the chain does not carry yields nothing.
 *
 * It is what keeps the selection vocabulary un-widened: a panel translates a group
 * pick into real segment ids at its own boundary, so the selection slot, a
 * collaboration signal payload, and the map emphasis filter never learn that groups
 * exist.
 */
export const segmentIdsForOption = (
  segments: readonly ItinerarySegment[],
  optionId: string,
): string[] => {
  if (!optionId.startsWith(SEGMENT_GROUP_ID_PREFIX)) {
    return segments.some((segment) => segment.id === optionId) ? [optionId] : [];
  }

  const groupId = optionId.slice(SEGMENT_GROUP_ID_PREFIX.length);

  return segments.filter((segment) => segment.group_id === groupId).map((segment) => segment.id);
};

/**
 * collapseGroup folds a contiguous run of members into the single synthetic segment
 * the profile plots as one band. The members' geometry is concatenated into one flat
 * `GeometryCollection` of every line they hold, in chain order: the lines
 * {@link extractLines} answers, so each track of a member drawn as a `MultiLineString`
 * is one `LineString` of the group. The via `MultiPoint` a routed member carries is left
 * out, because the profile never reads it. The elevation walk and the waypoint projection
 * then read exactly the coordinates, and so exactly the distances, they read for the
 * members walked apart.
 *
 * The analysis arrays cannot simply be concatenated. Each entry's `from_index` and
 * `to_index` address its own member's coordinates, every line the member holds laid end
 * to end, so every entry is rebased by the number of coordinates the members before it
 * contributed. Without that offset every member after the first would paint its bands
 * back over the first's stretch of the axis.
 *
 * Metrics fold with the same null-as-absent semantics the profile summary uses, so a
 * group whose members carry no elevation stays null rather than collapsing to zero.
 * The group overrides only name, colour, and speed; everything else is inherited from
 * the run so the synthetic entry stays a faithful stand-in for it.
 *
 * `speed_info` is rebased and concatenated like the other four and is NOT rescaled by
 * the group's `speed` override. The two are different figures: the override is the flat
 * pace the group DISPLAYS, while these bands are the resolved speeds the members'
 * durations were integrated over, and the duration folded above is the sum of those
 * same member durations, unrescaled. Rescaling the bands here would put them out of
 * agreement with the very number they have to reproduce.
 *
 * `road_access_info` is rebased the same way, but it keeps the difference between "not
 * analysed" and "analysed, nothing found" that the wire draws with `null` and `[]`. A member
 * stating `null` adds no range, and the group is `null` only where no member states a list, as a
 * figure no member states stays null: a group with one analysed member reads as analysed
 * rather than as a group nothing is known about.
 */
const collapseGroup = (
  group: ItinerarySegmentGroup,
  members: readonly ItinerarySegment[],
  head: ItinerarySegment,
): ItinerarySegment => {
  const lines: LineString[] = [];
  const slopeInfo: NonNullable<ItinerarySegment["slope_info"]> = [];
  const speedInfo: NonNullable<ItinerarySegment["speed_info"]> = [];
  const surfaceInfo: NonNullable<ItinerarySegment["surface_info"]> = [];
  const trailDifficulty: NonNullable<ItinerarySegment["trail_difficulty_info"]> = [];
  const wayTypeInfo: NonNullable<ItinerarySegment["way_type_info"]> = [];
  let roadAccessInfo: ItinerarySegment["road_access_info"] = null;

  let altitudeMax: number | null = null;
  let altitudeMin: number | null = null;
  let ascent: number | null = null;
  let descent: number | null = null;
  let distance: number | null = null;
  let duration: number | null = null;
  let gradientMax: number | null = null;
  let gradientMin: number | null = null;

  // The running coordinate offset every member's analysis indices are rebased by.
  // It advances by exactly what the member contributed to the concatenated array,
  // which is what the elevation band walk will read.
  let offset = 0;

  for (const member of members) {
    let memberCoordinates = 0;
    for (const line of extractLines(member.geojson)) {
      lines.push(line);
      memberCoordinates += line.coordinates.length;
    }

    for (const info of member.slope_info ?? []) {
      slopeInfo.push({
        ...info,
        from_index: info.from_index + offset,
        to_index: info.to_index + offset,
      });
    }

    for (const info of member.speed_info ?? []) {
      speedInfo.push({
        ...info,
        from_index: info.from_index + offset,
        to_index: info.to_index + offset,
      });
    }

    for (const info of member.surface_info ?? []) {
      surfaceInfo.push({
        ...info,
        from_index: info.from_index + offset,
        to_index: info.to_index + offset,
      });
    }

    for (const info of member.way_type_info ?? []) {
      wayTypeInfo.push({
        ...info,
        from_index: info.from_index + offset,
        to_index: info.to_index + offset,
      });
    }

    for (const info of member.trail_difficulty_info ?? []) {
      trailDifficulty.push({
        ...info,
        from_index: info.from_index + offset,
        to_index: info.to_index + offset,
      });
    }

    // A member that predates the field, or a projection that leaves it out, states nothing.
    const memberRoadAccess = member.road_access_info ?? null;
    if (memberRoadAccess !== null) {
      roadAccessInfo ??= [];
      for (const info of memberRoadAccess) {
        roadAccessInfo.push({
          ...info,
          from_index: info.from_index + offset,
          to_index: info.to_index + offset,
        });
      }
    }

    offset += memberCoordinates;

    altitudeMax = maxOrNull(altitudeMax, member.altitude_max);
    altitudeMin = minOrNull(altitudeMin, member.altitude_min);
    ascent = sumOrNull(ascent, member.ascent);
    descent = sumOrNull(descent, member.descent);
    distance = sumOrNull(distance, member.distance);
    duration = sumOrNull(duration, member.duration);
    gradientMax = maxOrNull(gradientMax, member.gradient_max);
    gradientMin = minOrNull(gradientMin, member.gradient_min);
  }

  return {
    altitude_max: altitudeMax,
    altitude_min: altitudeMin,
    ascent,
    color: group.color,
    created_at: group.created_at,
    created_by: group.created_by,
    descent,
    description: null,
    distance,
    duration,
    geojson: { geometries: lines, type: "GeometryCollection" },
    gradient_max: gradientMax,
    gradient_min: gradientMin,
    group_id: group.id,
    id: segmentGroupOptionId(group.id),
    itinerary_id: group.itinerary_id,
    mode: head.mode,
    name: group.name,
    position: head.position,
    revision: group.revision,
    road_access_info: roadAccessInfo,
    slope_info: slopeInfo,
    speed: group.speed,
    speed_info: speedInfo,
    start_at: head.start_at,
    // The synthetic entry stands in for the run on the elevation profile, which never
    // reads turn-by-turn steps. Leaving them empty keeps a collapsed run from
    // presenting one member's directions as the whole group's.
    steps: [],
    surface_info: surfaceInfo,
    trail_difficulty_info: trailDifficulty,
    way_type_info: wayTypeInfo,
  };
};

/**
 * applySegmentGroups projects an itinerary's segment chain for display, collapsing
 * each group's contiguous run into ONE synthetic segment carrying the group's name,
 * colour, and speed. It is what makes a group read as a single leg on the elevation
 * profile (one continuous band with no hairline seams, one entry in the chooser
 * instead of six, and a hover readout that resolves the group's own name) while the
 * chain itself, and every editing affordance over it, is untouched.
 *
 * Two reference guarantees are load-bearing and deliberate:
 *
 * - With no groups the INPUT array comes back by reference. That is the
 *   overwhelmingly common case, and it must cost nothing.
 * - A segment belonging to no group passes through by reference. Downstream consumers
 *   memoize per segment, so rebuilding an untouched entry would defeat every one of
 *   them.
 *
 * A group is collapsed at the position of its first member and its remaining members
 * are dropped, so chain order is preserved. A group the chain has no member for is
 * skipped entirely rather than emitting an empty band.
 */
export const applySegmentGroups = (
  segments: ItinerarySegment[],
  groups: readonly ItinerarySegmentGroup[],
): ItinerarySegment[] => {
  if (groups.length === 0) {
    return segments;
  }

  const byId = new Map(groups.map((group) => [group.id, group]));

  // Bucket the members per group in one pass, so the collapse below resolves a run
  // without re-scanning the chain per group.
  const members = new Map<string, ItinerarySegment[]>();
  for (const segment of segments) {
    const groupId = segment.group_id;
    if (groupId === null || !byId.has(groupId)) {
      continue;
    }

    const bucket = members.get(groupId);
    if (bucket) {
      bucket.push(segment);
    } else {
      members.set(groupId, [segment]);
    }
  }

  if (members.size === 0) {
    return segments;
  }

  const projected: ItinerarySegment[] = [];
  const collapsed = new Set<string>();
  for (const segment of segments) {
    const groupId = segment.group_id;
    const group = groupId === null ? undefined : byId.get(groupId);
    if (!group || groupId === null) {
      projected.push(segment);

      continue;
    }

    // Only the run's first member emits the collapsed entry; the rest are folded
    // into it, which is what turns N rows into one band at the right position.
    if (collapsed.has(groupId)) {
      continue;
    }

    collapsed.add(groupId);
    projected.push(collapseGroup(group, members.get(groupId) ?? [segment], segment));
  }

  return projected;
};
