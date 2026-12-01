// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Zone } from "@mountaya/client";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { type Clock, createIntlFormatters, manualClock, systemClock } from "@mountaya/studio/seams";
import { studioStrings } from "@mountaya/studio/strings";

import {
  elementTranslations,
  studioCopy,
  studioTranslations,
} from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { formatPublishedAgo, usePublicationHint } from "./usePublicationHint.js";

// The age of a publication is a reading of the clock, so the clock is pinned. Only Date
// is faked: the timers React schedules stay real, which keeps rendering ordinary.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-08-05T14:30:00.000Z"));
});

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

/**
 * wrapper supplies the copy the hint folds a publication state into, in English.
 *
 * The language is stated rather than inherited, because the formatted date below is pinned to
 * one rendering and a provider defaulting elsewhere would move it.
 */
const wrapper = ({ children }: { children: ReactNode }) => (
  <MountayaElementsProvider language="en" translations={elementTranslations}>
    {children}
  </MountayaElementsProvider>
);

/**
 * detail builds only the three fields the hint reads off an itinerary. The rest of
 * ItineraryWithDetails is irrelevant to the fold and would be noise here.
 */
const detail = (
  status: "draft" | "published",
  hasUnpublishedChanges: boolean,
  publishedAt: Date | null = null,
): ItineraryWithDetails =>
  ({
    has_unpublished_changes: hasUnpublishedChanges,
    published_at: publishedAt,
    status,
  }) as ItineraryWithDetails;

const hintFor = (itinerary: ItineraryWithDetails | undefined) =>
  renderHook(() => usePublicationHint(itinerary), { wrapper }).result.current;

test("each publication state resolves its own sentence", () => {
  // The editor's status line and its tooltip read this hook, and each state's sentence is
  // resolved here rather than in either of them, so the two never disagree.
  expect(hintFor(detail("draft", false)).state).toBe("unpublished");
  expect(hintFor(detail("draft", false)).hint).toBe("Not visible to anyone with the link.");

  expect(hintFor(detail("published", true)).state).toBe("dirty");
  expect(hintFor(detail("published", true)).hint).toBe("Edited since you last published.");

  expect(hintFor(undefined).state).toBe("loading");
  expect(hintFor(undefined).hint).toBe("Not visible to anyone with the link.");
});

test("a zone reads in the itinerary's words, but for the sentence its draft is explained by", () => {
  // A zone has no link of its own, so its draft is explained by the collections that would show
  // it, and every other state reads as an itinerary's does.
  const zone = (status: "draft" | "published", hasUnpublishedChanges: boolean): Zone =>
    ({ has_unpublished_changes: hasUnpublishedChanges, published_at: null, status }) as Zone;
  const zoneHint = (resource: Zone) =>
    renderHook(() => usePublicationHint(resource, "zone"), { wrapper }).result.current;

  expect(zoneHint(zone("draft", false))).toMatchObject({
    hint: "Not shown in any collection embed or collection share link.",
    label: "Draft",
    state: "unpublished",
  });
  expect(zoneHint(zone("published", true))).toMatchObject({
    hint: "Edited since you last published.",
    label: "Modified",
    state: "dirty",
  });
});

test("the published sentence interpolates the formatted timestamp", () => {
  const { hint, state } = hintFor(detail("published", false, new Date("2026-08-02T14:30:00.000Z")));

  expect(state).toBe("published");
  // The exact rendering is Intl's, so the assertion is on the shape the copy imposes:
  // the key's own words with a resolved date spliced in, not the raw placeholder.
  expect(hint.startsWith("Last published ")).toBe(true);
  expect(hint).not.toContain("{{when}}");
  expect(hint).toContain("2026");
});

test.each(["en", "fr"] as const)(
  "a published itinerary carrying no timestamp states its publication and no moment, in %s",
  (language) => {
    // published_at is nullable on the wire. A sentence about a moment has none to state, and
    // with nothing spliced in it would read "Last published ." So the hint is the word for the
    // state, which is all that is known.
    const { hint, state } = renderHook(() => usePublicationHint(detail("published", false, null)), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <StudioProvider i18n={{ language, studioTranslations }}>{children}</StudioProvider>
      ),
    }).result.current;

    expect(state).toBe("published");
    expect(hint).toBe(studioCopy[language].publish.published);
  },
);

test("each state is also named in one word, for the surfaces that have room for one", () => {
  // The word and the sentence are two registers of the same fact, resolved together so
  // the editor's status line and the unpublished panel cannot call one state two things.
  expect(hintFor(detail("draft", false)).label).toBe("Draft");
  expect(hintFor(detail("published", true)).label).toBe("Modified");
  expect(hintFor(detail("published", false)).label).toBe("Published");
});

test("the age of the live version is stated relatively, and only once there is one", () => {
  // The status line shows this instead of the timestamp: it answers whether what is live
  // is recent or months old, in a third of the width, which is what lets the state and
  // its action share one row of a 340px panel.
  expect(hintFor(detail("published", false, new Date("2026-08-02T14:30:00.000Z"))).detail).toBe(
    "3 days ago",
  );
  expect(hintFor(detail("published", true, new Date("2026-08-05T12:30:00.000Z"))).detail).toBe(
    "2 hr. ago",
  );

  // A draft has never been live, so there is no age to state: the line would otherwise
  // read as a state word followed by a dangling separator.
  expect(hintFor(detail("draft", false)).detail).toBeNull();
});

test("the publication age reads in the coarsest unit that still holds a whole number", () => {
  const now = new Date("2026-08-05T14:30:00.000Z");
  // The seam rather than a language string. It takes formatters because the studio's
  // `locale` is a decision apart from its `language` (a Swiss product reads French words with
  // `de-CH` grouping), and a parameter that only took a language could not carry that.
  const en = createIntlFormatters("en");

  expect(formatPublishedAgo(new Date("2025-08-05T14:30:00.000Z"), en, now)).toBe("last yr.");
  expect(formatPublishedAgo(new Date("2026-07-01T14:30:00.000Z"), en, now)).toBe("last mo.");
  expect(formatPublishedAgo(new Date("2026-08-05T14:00:00.000Z"), en, now)).toBe("30 min. ago");
  // Under a minute there is no smaller unit worth naming, and "0 minutes ago" reads as
  // "this minute", which is the right answer rather than a rounding artefact.
  expect(formatPublishedAgo(new Date("2026-08-05T14:29:50.000Z"), en, now)).toBe("this minute");
});

test("each unit takes over at exactly its own length, a year at 365 days and a month at 30", () => {
  const now = new Date("2026-08-05T14:30:00.000Z");
  const en = createIntlFormatters("en");
  const ago = (milliseconds: number) =>
    formatPublishedAgo(new Date(now.getTime() - milliseconds), en, now);
  const day = 86_400_000;

  // An age of exactly one unit reads in that unit, and a millisecond less reads in the next
  // smaller one, at the whole number of them that has passed. So each boundary pins the length
  // the table gives its unit, and no age reads as a full unit's worth of the smaller one.
  expect([ago(365 * day), ago(365 * day - 1)]).toEqual(["last yr.", "12 mo. ago"]);
  expect([ago(30 * day), ago(30 * day - 1)]).toEqual(["last mo.", "4 wk. ago"]);
  expect([ago(7 * day), ago(7 * day - 1)]).toEqual(["last wk.", "6 days ago"]);
  expect([ago(day), ago(day - 1)]).toEqual(["yesterday", "23 hr. ago"]);
  expect([ago(3_600_000), ago(3_600_000 - 1)]).toEqual(["1 hr. ago", "59 min. ago"]);
  expect([ago(60_000), ago(60_000 - 1)]).toEqual(["1 min. ago", "this minute"]);
});

test("an age just under a unit's length never rolls over inside the smaller unit", () => {
  const now = new Date("2026-08-05T14:30:00.000Z");
  const asked: [number, string][] = [];
  const recording = {
    ...createIntlFormatters("en"),
    formatRelativeTime: (value: number, unit: string) => {
      asked.push([value, unit]);

      return "";
    },
  };
  const ago = (milliseconds: number) =>
    formatPublishedAgo(new Date(now.getTime() - milliseconds), recording, now);

  // 59 min 40 s, 23 h 40 min and 364 days: each a whole number of the smaller unit, short of
  // one of the larger.
  ago(59 * 60_000 + 40_000);
  ago(23 * 3_600_000 + 40 * 60_000);
  ago(364 * 86_400_000);

  expect(asked).toEqual([
    [-59, "minute"],
    [-23, "hour"],
    [-12, "month"],
  ]);
});

test("a publication ahead of the clock reads as this minute, never as a time to come", () => {
  const now = new Date("2026-08-05T14:30:00.000Z");
  const en = createIntlFormatters("en");

  expect(formatPublishedAgo(new Date("2026-08-05T17:30:00.000Z"), en, now)).toBe("this minute");
});

test("an instant that is none has no age to read", () => {
  const en = createIntlFormatters("en");
  const published = new Date("2026-08-05T14:00:00.000Z");

  expect(formatPublishedAgo(published, en, new Date(Number.NaN))).toBe("");
  expect(formatPublishedAgo(new Date(Number.NaN), en, new Date("2026-08-05T14:30:00.000Z"))).toBe(
    "",
  );
});

test("the age is the HOST's to format, not the language's", () => {
  // The age is worded by the formatters the host hands through `seams.formatters`, never by a
  // cache keyed on the raw language: a host that supplies its own formatters sees them here, and a
  // `locale` distinct from the `language` reaches the line.
  const now = new Date("2026-08-05T14:30:00.000Z");
  const shouting = {
    ...createIntlFormatters("en"),
    formatRelativeTime: () => "A WHILE BACK",
  };

  expect(formatPublishedAgo(new Date("2026-07-01T14:30:00.000Z"), shouting, now)).toBe(
    "A WHILE BACK",
  );
});

test("the age keeps up with the clock instead of freezing at first render", () => {
  // The timers are faked here as well, so the tick can be driven deterministically. The other
  // tests leave them real on purpose: they assert one reading, and a real timer that never fires
  // inside a millisecond-long test is the simplest way to get exactly that.
  //
  // `setTimeout` rather than `setInterval`, because the tick goes through the clock seam and
  // re-arms itself each time: a tick that cannot stack up behind a render slower than its own
  // interval.
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-08-05T14:30:00.000Z"));

  const publishedAt = new Date("2026-08-05T14:28:00.000Z");
  const { result } = renderHook(() => usePublicationHint(detail("published", false, publishedAt)), {
    wrapper,
  });

  expect(result.current.detail).toBe("2 min. ago");

  // Nothing re-renders the status line as time passes, so a clock read during render
  // would leave this saying "2 min. ago" for the rest of the session. The interval is
  // what makes the age a live value.
  act(() => {
    vi.advanceTimersByTime(5 * 60 * 1000);
  });

  expect(result.current.detail).toBe("7 min. ago");
});

test("a never-published itinerary arms no clock at all", () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-08-05T14:30:00.000Z"));

  const armed = vi.spyOn(globalThis, "setTimeout");
  renderHook(() => usePublicationHint(detail("draft", false)), { wrapper });

  // A draft has no age to tick. The status line is mounted for the whole session, so
  // a minute timer running on it would re-render the editor's header forever to
  // recompute a value that is null either way.
  expect(armed).not.toHaveBeenCalled();
  armed.mockRestore();
});

test("the clock arms the moment the first publication lands", () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-08-05T14:30:00.000Z"));

  const { rerender, result } = renderHook(
    ({ itinerary }: { itinerary: ItineraryWithDetails }) => usePublicationHint(itinerary),
    { initialProps: { itinerary: detail("draft", false) }, wrapper },
  );

  expect(result.current.detail).toBeNull();

  // Publishing gives the itinerary an age, so the effect that was standing down starts
  // the interval: the gate is on the timestamp, not on the mount.
  rerender({ itinerary: detail("published", false, new Date("2026-08-05T14:28:00.000Z")) });
  expect(result.current.detail).toBe("2 min. ago");

  act(() => {
    vi.advanceTimersByTime(5 * 60 * 1000);
  });

  expect(result.current.detail).toBe("7 min. ago");
});

/** under wraps the hook in a studio whose clock seam is the one given. */
const under =
  (clock: Clock) =>
  ({ children }: { children: ReactNode }) => (
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <StudioProvider behavior={{ seams: { clock } }}>{children}</StudioProvider>
    </MountayaElementsProvider>
  );

test("the first reading is the clock seam's, as every later one is", () => {
  // The machine reads 14:30 and the host's clock a day later, so an age read off the machine
  // would say two minutes where the host's says a day.
  const time = manualClock(Date.parse("2026-08-06T14:28:00.000Z"));
  const publishedAt = new Date("2026-08-05T14:28:00.000Z");

  const { result } = renderHook(() => usePublicationHint(detail("published", false, publishedAt)), {
    wrapper: under(time),
  });

  expect(result.current.detail).toBe("yesterday");
});

test("under a clock that reads no instant there is no age, and the sentence stands", () => {
  const unreadable: Clock = { ...systemClock(), now: () => Number.NaN };
  const publishedAt = new Date("2026-08-05T14:28:00.000Z");

  const { result } = renderHook(() => usePublicationHint(detail("published", false, publishedAt)), {
    wrapper: under(unreadable),
  });

  // An age read off no instant would say "this minute" of a publication of any age.
  expect(result.current.detail).toBeNull();
  expect(result.current.hint.startsWith("Last published ")).toBe(true);
});

test("a publication whose instant is none renders with no age and names no moment", () => {
  // NaN equals nothing, itself included: a kept instant compared by value would read as another
  // publication on every render, and the render would never settle.
  const { rerender, result } = renderHook(
    ({ itinerary }: { itinerary: ItineraryWithDetails }) => usePublicationHint(itinerary),
    { initialProps: { itinerary: detail("published", false, new Date(Number.NaN)) }, wrapper },
  );

  expect(result.current.state).toBe("published");
  expect(result.current.detail).toBeNull();
  expect(result.current.hint).toBe(studioStrings.en.publish.published);

  // A dirty itinerary reads the same instant, and has no age either.
  rerender({ itinerary: detail("published", true, new Date(Number.NaN)) });
  expect(result.current.state).toBe("dirty");
  expect(result.current.detail).toBeNull();

  // The instant the next publication states is aged as any other.
  rerender({ itinerary: detail("published", false, new Date("2026-08-05T14:28:00.000Z")) });
  expect(result.current.detail).toBe("2 min. ago");
});

test("a publication whose instant is none arms no clock", () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-08-05T14:30:00.000Z"));

  const armed = vi.spyOn(globalThis, "setTimeout");
  renderHook(() => usePublicationHint(detail("published", false, new Date(Number.NaN))), {
    wrapper,
  });

  // There is no age to tick, as for an itinerary that was never published.
  expect(armed).not.toHaveBeenCalled();
  armed.mockRestore();
});

test("a first publication is aged against the clock as it lands, not as the surface mounted", () => {
  // The status line mounts over a draft at 14:30 and the reader publishes at 17:30. No tick was
  // armed in between, so a reading kept from the mount would age the publication as three hours
  // ahead.
  const { rerender, result } = renderHook(
    ({ itinerary }: { itinerary: ItineraryWithDetails }) => usePublicationHint(itinerary),
    { initialProps: { itinerary: detail("draft", false) }, wrapper },
  );
  expect(result.current.detail).toBeNull();

  vi.setSystemTime(new Date("2026-08-05T17:30:00.000Z"));
  rerender({ itinerary: detail("published", false, new Date("2026-08-05T17:30:00.000Z")) });

  expect(result.current.detail).toBe("this minute");
});

test("switching to an itinerary published a while ago reads its age at the switch", () => {
  const { rerender, result } = renderHook(
    ({ itinerary }: { itinerary: ItineraryWithDetails }) => usePublicationHint(itinerary),
    { initialProps: { itinerary: detail("draft", false) }, wrapper },
  );

  vi.setSystemTime(new Date("2026-08-05T17:30:00.000Z"));
  rerender({ itinerary: detail("published", false, new Date("2026-08-05T17:20:00.000Z")) });

  expect(result.current.detail).toBe("10 min. ago");
});

test("a publication that is replaced is aged against the clock at the replacement", () => {
  // The line shows a publication from 14:00 and the reader publishes again at 14:45, between
  // two ticks: the new one is aged against the clock as it lands.
  const first = detail("published", false, new Date("2026-08-05T14:00:00.000Z"));
  const { rerender, result } = renderHook(
    ({ itinerary }: { itinerary: ItineraryWithDetails }) => usePublicationHint(itinerary),
    { initialProps: { itinerary: first }, wrapper },
  );
  expect(result.current.detail).toBe("30 min. ago");

  vi.setSystemTime(new Date("2026-08-05T14:45:00.000Z"));
  rerender({ itinerary: detail("published", false, new Date("2026-08-05T14:45:00.000Z")) });

  expect(result.current.detail).toBe("this minute");
});
