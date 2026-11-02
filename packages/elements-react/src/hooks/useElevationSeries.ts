import { useMemo } from "react";

import {
  buildElevationSeries,
  type ElevationSeries,
  type ProfileInput,
  profileDomain,
} from "@mountaya/elements/profile";

/** An itinerary read for its profile, together with the range its curve is drawn against. */
export interface ProfileSeries {
  readonly series: ElevationSeries;
  readonly domain: ReturnType<typeof profileDomain>;
}

/**
 * useElevationSeries reads an itinerary's profile out of its GeoJSON, once per itinerary.
 *
 * Memoized on the input's **identity**, not its contents. Walking a recorded track is tens of
 * thousands of haversine calls, and a scrub re-renders the element on every pointer move, so
 * a caller passing a fresh object literal each render turns a cheap hover into a rebuild of
 * the whole series. Hold the geometry somewhere stable: a query cache already does, and a
 * `useMemo` at the call site is the fallback.
 *
 * Exported because an application drawing its own chart wants the same numbers, laid out
 * against the same domain, without reimplementing either.
 *
 * @param input The itinerary's GeoJSON. `null` and `undefined` are both taken, because that is
 *   what a resolving element holds: the resource answers `null` while it is in flight and the
 *   geometry is `undefined` before a caller has one, and a hook that took only one of them
 *   would push a coalesce onto every call site.
 * @returns The series and the domain its curve is drawn against, one object for as long as
 *   `input` is the same object.
 */
export const useElevationSeries = (input: ProfileInput | null | undefined): ProfileSeries =>
  useMemo(() => {
    const series = buildElevationSeries(input);

    return { domain: profileDomain(series), series };
  }, [input]);
