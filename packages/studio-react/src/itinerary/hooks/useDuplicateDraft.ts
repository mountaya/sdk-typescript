import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { projectWaypoints } from "@mountaya/elements/profile";
import { toggleableSegmentIds } from "@mountaya/studio";

import {
  useStudioWritableOrganizations,
  type WritableOrganizationOption,
} from "../../headless/providers/organizations.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["duplicate"] as const;

/**
 * sourceScope is the writable option a copy lands in by default: the source's own
 * organization when the user may write to it, and for a PERSONAL source, which belongs to
 * no organization (`null`), the personal space, which the roster lists as the option with
 * no role. Undefined while the source is still loading, and when its scope is not one the
 * user may write to.
 */
const sourceScope = (
  options: readonly WritableOrganizationOption[],
  source: string | null | undefined,
): string | undefined =>
  source === undefined
    ? undefined
    : options.find((option) => (source === null ? option.role === null : option.id === source))?.id;

/** DuplicateDraft is the copy the duplicate form holds, with the rules its controls read. */
interface DuplicateDraft {
  /** The ids of the segments kept, as a set for a row's read. */
  readonly keptSegments: ReadonlySet<string>;
  /** The ids of the waypoints kept, as a set for a row's read. */
  readonly keptWaypoints: ReadonlySet<string>;
  /** The copy's name, as typed. */
  readonly name: string;
  /** Sets the copy's name, which a late seed then leaves alone. */
  readonly rename: (next: string) => void;
  /** Sets the organization the copy lands in, which a late seed then leaves alone. */
  readonly moveTo: (next: string | null) => void;
  /** The organization the copy lands in, or null for the personal space. */
  readonly organizationId: string | null;
  /** The kept waypoints the kept stretch never passes near, which the form flags. */
  readonly outOfRange: ReadonlySet<string>;
  /** The ids of the segments kept, in chain order. */
  readonly segmentIds: string[];
  /**
   * The lists the copy's request names: a list kept whole is left out (undefined), which the
   * API reads as the whole source however long it is, and any other is named as it stands. A
   * selection that keeps no waypoint names an empty list, since leaving it out would copy them
   * all.
   */
  readonly selection: {
    readonly segmentIds: string[] | undefined;
    readonly waypointIds: string[] | undefined;
  };
  /** Keeps or drops one segment. */
  readonly toggleSegment: (segmentId: string) => void;
  /** Keeps or drops one waypoint. */
  readonly toggleWaypoint: (waypointId: string) => void;
  /** The segments a press may keep or drop without leaving a hole in the kept run. */
  readonly toggleable: ReadonlySet<string>;
  /** The ids of the waypoints kept. */
  readonly waypointIds: string[];
}

/**
 * useDuplicateDraft holds the copy the duplicate form builds from its source: its name, the
 * organization it lands in, and which segments and waypoints come along.
 *
 * Every field is seeded from the source, and seeded again ONCE when a fetched source lands
 * after the first render; a name or an organization the reader set meanwhile is theirs and
 * stays. A segment may be kept or dropped only at an end of the kept run (`toggleableSegmentIds`
 * of `@mountaya/studio`, the predicate the server enforces). Any subset of waypoints is valid,
 * and one the kept stretch never passes near is flagged.
 *
 * @param itinerary The source, or null while it is read.
 */
export const useDuplicateDraft = (itinerary: ItineraryWithDetails | null): DuplicateDraft => {
  const words = useStudioScopedStrings(SECTIONS);
  const { defaultOrganizationId, options: organizationOptions } =
    useStudioWritableOrganizations("itinerary");
  const chain = useMemo(() => itinerary?.segments ?? [], [itinerary]);
  const waypoints = useMemo(() => itinerary?.waypoints ?? [], [itinerary]);

  const [name, setName] = useState(() => words.duplicate.namePrefill(itinerary?.name ?? ""));
  // Copying in place is the common intent, so the source's own organization leads, but only
  // when the reader can write to it. A public itinerary is readable across organizations, so
  // the source's can be one the reader has no role in; defaulting to it there opens the select
  // on a value absent from its options and sends a copy the server refuses.
  const [organizationId, setOrganizationId] = useState<string | null>(
    () => sourceScope(organizationOptions, itinerary?.organization_id) ?? defaultOrganizationId,
  );
  const [segmentIds, setSegmentIds] = useState<string[]>(() => chain.map((segment) => segment.id));
  const [waypointIds, setWaypointIds] = useState<string[]>(() =>
    waypoints.map((waypoint) => waypoint.id),
  );

  // The name and the organization are live while a fetched source is still being read. What
  // the reader set in either meanwhile is theirs, and the late seed below leaves it alone.
  const touchedRef = useRef({ name: false, organization: false });
  const rename = useCallback((next: string) => {
    touchedRef.current.name = true;
    setName(next);
  }, []);
  const moveTo = useCallback((next: string | null) => {
    touchedRef.current.organization = true;
    setOrganizationId(next);
  }, []);

  // The seeds above are useState initialisers, which run on the first render, before a
  // fetched source has landed. This is the same seed, replayed ONCE when the source resolves.
  // The two selections have no row to tick until the source is read, so they are always seeded.
  const seededRef = useRef(itinerary !== null);
  useEffect(() => {
    if (seededRef.current || itinerary === null) {
      return;
    }

    seededRef.current = true;
    if (!touchedRef.current.name) {
      setName(words.duplicate.namePrefill(itinerary.name));
    }

    if (!touchedRef.current.organization) {
      setOrganizationId(
        sourceScope(organizationOptions, itinerary.organization_id) ?? defaultOrganizationId,
      );
    }

    setSegmentIds(itinerary.segments.map((segment) => segment.id));
    setWaypointIds(itinerary.waypoints.map((waypoint) => waypoint.id));
  }, [words, defaultOrganizationId, itinerary, organizationOptions]);

  const keptSegments = useMemo(() => new Set(segmentIds), [segmentIds]);
  const keptWaypoints = useMemo(() => new Set(waypointIds), [waypointIds]);

  // Both lists are drawn from the source's own, so a list as long as the source's is all of it.
  const selection = useMemo(
    () => ({
      segmentIds: segmentIds.length === chain.length ? undefined : segmentIds,
      waypointIds: waypointIds.length === waypoints.length ? undefined : waypointIds,
    }),
    [chain.length, segmentIds, waypointIds, waypoints.length],
  );

  // The one rule behind every checkbox, resolved once per render rather than per row.
  const toggleable = useMemo(() => toggleableSegmentIds(chain, segmentIds), [chain, segmentIds]);

  // The out-of-range flags are an advisory glyph, not the checkbox just clicked, and the
  // projection they come from walks every kept segment's geometry against every waypoint.
  // Deferring the selection they read lets a tick paint at once and the flags settle a frame
  // later.
  const projectedSegmentIds = useDeferredValue(segmentIds);
  const outOfRange = useMemo(() => {
    const projected = new Set(projectedSegmentIds);
    const kept = chain.filter((segment) => projected.has(segment.id));
    const reached = new Set(
      projectWaypoints(kept, waypoints).map((projection) => projection.waypointId),
    );

    return new Set(waypoints.filter((waypoint) => !reached.has(waypoint.id)).map((w) => w.id));
  }, [chain, projectedSegmentIds, waypoints]);

  // Both toggles are stable across renders: they are handed to one checkbox per segment and
  // per waypoint, so a fresh identity on every key in the name field would hand the whole chain
  // new props. Neither closes over the selection, since the updater form reads it.
  const toggleSegment = useCallback(
    (segmentId: string) => {
      setSegmentIds((current) =>
        current.includes(segmentId)
          ? current.filter((id) => id !== segmentId)
          : chain
              .map((segment) => segment.id)
              .filter((id) => current.includes(id) || id === segmentId),
      );
    },
    [chain],
  );
  const toggleWaypoint = useCallback((waypointId: string) => {
    setWaypointIds((current) =>
      current.includes(waypointId)
        ? current.filter((id) => id !== waypointId)
        : [...current, waypointId],
    );
  }, []);

  return {
    keptSegments,
    keptWaypoints,
    moveTo,
    name,
    organizationId,
    outOfRange,
    rename,
    segmentIds,
    selection,
    toggleSegment,
    toggleWaypoint,
    toggleable,
    waypointIds,
  };
};
