import { useEffect, useState } from "react";

import type { Zone } from "@mountaya/client";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { convertDuration } from "@mountaya/elements/units";
import {
  repeatEvery,
  type StudioFormatters,
  type StudioRelativeUnit,
} from "@mountaya/studio/seams";
import {
  type PublicationState,
  publicationLabel,
  publicationStateOf,
} from "@mountaya/studio/strings";

import { useStudioClock, useStudioFormatters } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["publish"] as const;

/**
 * RELATIVE_UNITS are the spans a publication age is rounded to, largest first, each
 * with its length in milliseconds. The list stops at the minute: a publication that
 * landed seconds ago rounds to "0 minutes ago", which Intl renders as "this minute",
 * the right answer, and one no smaller unit improves on.
 *
 * A year counts as 365 days and a month as 30. An age rounded to a single unit tolerates that,
 * and a conversion does not, which is why `convertDuration` has neither unit.
 */
const RELATIVE_UNITS: readonly (readonly [StudioRelativeUnit, number])[] = [
  ["year", convertDuration(365, "day", "millisecond")],
  ["month", convertDuration(30, "day", "millisecond")],
  ["week", convertDuration(7, "day", "millisecond")],
  ["day", convertDuration(1, "day", "millisecond")],
  ["hour", convertDuration(1, "hour", "millisecond")],
  ["minute", convertDuration(1, "minute", "millisecond")],
];

/**
 * The two option shapes this hint formats in: a medium date beside a short time, and an age
 * abbreviated to fit a status row. The formatter itself arrives from the host's seam, so the
 * studio's `locale` prop reaches this line and a consumer may replace the whole of it.
 */
const timestampOptions: Intl.DateTimeFormatOptions = {
  dateStyle: "medium",
  timeStyle: "short",
};

const ageOptions: Intl.RelativeTimeFormatOptions = { numeric: "auto", style: "short" };

/**
 * AGE_TICK_MS is how often the age re-reads the clock. It matches the minute floor of
 * RELATIVE_UNITS: the coarsest thing this can say is "N minutes ago", so nothing
 * shorter would change the string, and nothing longer would let it go stale.
 */
const AGE_TICK_MS = convertDuration(1, "minute", "millisecond");

/**
 * formatPublishedAt renders the last publication's timestamp the way the rest of the
 * studio renders a moment: a medium date with a short time, in the reader's locale.
 */
const formatPublishedAt = (published: Date, formatters: StudioFormatters): string =>
  formatters.formatDateTime(published, timestampOptions);

/**
 * formatPublishedAgo renders how long ago the last publication was, in the coarsest
 * unit that still has a whole number in it ("3 days ago", "il y a 2 heures").
 *
 * The status line shows this rather than the timestamp because it answers the question
 * a reader actually has (is what is live recent, or is it months old) in a third of
 * the width, which is what lets the state and the act on it share one row of a 340px
 * panel. The exact moment stays one hover away, in the tooltip.
 *
 * The age is the whole number of units that have passed, never a rounded one: 59 minutes and
 * 40 seconds read as 59 minutes, where rounding would read sixty of the unit an hour replaces.
 * A publication ahead of `now` has an age of zero, which is a clock that has not caught up with
 * the server's and never a time to come.
 *
 * @param published When the publication was made.
 * @param formatters The host's formatters, whose `formatRelativeTime` words the age.
 * @param now The instant the age is read at.
 * @returns The age, or the empty string when either instant is none, as the formatters read a
 * `Date` that holds no instant.
 */
export const formatPublishedAgo = (
  published: Date,
  formatters: StudioFormatters,
  now: Date,
): string => {
  const elapsed = Math.min(0, published.getTime() - now.getTime());
  if (Number.isNaN(elapsed)) {
    return "";
  }

  for (const [unit, span] of RELATIVE_UNITS) {
    if (-elapsed >= span) {
      return formatters.formatRelativeTime(Math.trunc(elapsed / span), unit, ageOptions);
    }
  }

  return formatters.formatRelativeTime(0, "minute", ageOptions);
};

/**
 * PublicationHint is an itinerary's or a zone's publication state, the word naming it, the age
 * of what is live, and the one sentence that explains the lot.
 */
interface PublicationHint {
  detail: string | null;
  hint: string;
  label: string;
  state: PublicationState;
}

/**
 * usePublicationHint resolves what the public currently sees and the words saying so,
 * for whichever surface needs to say it.
 *
 * The editor's header states it on one line beside the act that changes it, and the whole
 * story fits in that status line and its tooltip, so a settled itinerary costs no panel.
 *
 * The three strings are three registers of the same fact, and each surface takes the
 * ones it has room for: `label` is the state in a word, `detail` is how old the live
 * version is (absent until there is one), and `hint` is the sentence explaining what
 * either means.
 *
 * `hint` names the moment of the last publication where one is known, and is the state's word
 * alone for a publication that states none.
 *
 * `detail` is always null where there is no age to read: for a resource that was never
 * published, for a publication whose `published_at` holds no instant, and under a clock that
 * reads none. The age is read through the clock seam, once a minute and again as each
 * publication lands, and no timer runs while there is no age.
 *
 * A zone is published as an itinerary is and reads in the same words, but for the sentence a
 * draft is explained by: an itinerary's draft is hidden from whoever holds its link, and a zone,
 * which has no link of its own, from the collections that show it.
 *
 * @param resource The itinerary's detail or the zone, or undefined while it has not landed.
 * @param kind Which of the two `resource` is.
 * @default kind "itinerary"
 * @returns The state, its word, the age of what is live and the sentence explaining it.
 */
export const usePublicationHint = (
  resource: ItineraryWithDetails | Zone | undefined,
  kind: "itinerary" | "zone" = "itinerary",
): PublicationHint => {
  const words = useStudioScopedStrings(SECTIONS);

  const clock = useStudioClock();
  const formatters = useStudioFormatters();

  const state = publicationStateOf(resource);
  const label = publicationLabel(words.publish, state);
  // A resource is "behind" or "current" only AFTER a publication, so the age is
  // exactly as available as the timestamp: a draft has none, and neither state that
  // shows one can be missing it.
  const publishedAt = resource?.published_at ?? null;
  // A publication whose `Date` holds no instant has no age, as an itinerary that was never
  // published has none. It is kept as null and never as NaN: NaN equals nothing, itself
  // included, so the comparison below would read every render as another publication.
  const publishedTime = publishedAt === null ? Number.NaN : publishedAt.getTime();
  const publishedMs = Number.isNaN(publishedTime) ? null : publishedTime;

  // The clock is state that ticks, not a reading taken during render. Calling
  // new Date() inline would make the render impure (two renders of the same props
  // producing different output), and it would also freeze the age: nothing re-renders
  // this line as time passes, so "2 minutes ago" would still say that an hour later.
  //
  // Every reading is the clock seam's, in epoch milliseconds, the first one included. It is
  // kept with the publication it was read for, and read again when another one lands: no tick
  // ran while there was none, so the reading kept from before would age a first publication
  // against the moment the surface mounted.
  const [reading, setReading] = useState(() => ({ now: clock.now(), publishedMs }));
  if (reading.publishedMs !== publishedMs) {
    setReading({ now: clock.now(), publishedMs });
  }

  // The clock only ticks where there is an age to tick. A never-published itinerary
  // shows no relative time at all, so a minute timer on it re-renders the editor's
  // status line (mounted for the whole session) forever to recompute a string that
  // is null either way. It arms the moment the first publication lands.
  const ticking = publishedMs !== null;

  useEffect(() => {
    if (!ticking) {
      return;
    }

    // Through the clock seam, and as a self-rescheduling `after` rather than an interval: the
    // minute is a product decision, and a tick that re-arms itself cannot stack up behind a
    // render that took longer than the interval.
    return repeatEvery(clock, AGE_TICK_MS, () =>
      setReading((kept) => ({ now: clock.now(), publishedMs: kept.publishedMs })),
    );
  }, [clock, ticking]);

  // A clock that reads no instant gives no age: the line then states the publication alone,
  // where an age read off nothing would call a publication of any age this minute's.
  const detail =
    publishedAt === null || publishedMs === null
      ? null
      : formatPublishedAgo(publishedAt, formatters, new Date(reading.now)) || null;

  if (state === "dirty") {
    return { detail, hint: words.publish.dirtyHint, label, state };
  }

  if (state === "error") {
    return { detail: null, hint: words.publish.errorHint, label, state };
  }

  if (state === "published") {
    // A publication that states no moment, or one whose `Date` holds no instant, has none to
    // name. The sentence about the moment would read "Last published ." with nothing spliced
    // in, so the hint is the word for the state, which is all that is known.
    const moment = publishedAt === null ? "" : formatPublishedAt(publishedAt, formatters);

    return {
      detail,
      hint: moment === "" ? words.publish.published : words.publish.publishedAt(moment),
      label,
      state,
    };
  }

  return {
    detail: null,
    hint: kind === "zone" ? words.publish.zone.draftHint : words.publish.draftHint,
    label,
    state,
  };
};
