// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/elements/data";
import type { CategoryActivities } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

/**
 * useItinerarySubject derives a dialog's header subject from an itinerary record the
 * caller already holds. These tests pin the three states a header has to survive (a
 * record, a read in flight, and nothing at all), plus the unit formatting and the
 * graceful degradation when the activity catalog is refused, which is the public
 * share viewer's ordinary case.
 */

// Hoisted holders so a test drives the two reads the hook makes. The catalog arrives on the
// studio's own seam, which is ALWAYS an array (a host whose query is in flight or refused
// hands down no catalog and the provider substitutes an empty one), so the unresolved case is
// spelled `[]` here rather than undefined.
const activities = vi.hoisted(() => ({ current: [] as readonly CategoryActivities[] }));
const itineraryQuery = vi.hoisted(() => ({
  current: { data: undefined as unknown, isLoading: false },
}));
const itineraryArgs = vi.hoisted(() => ({ current: [] as unknown[] }));

// Both reads are published, so the overrides name the package that owns them.
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");

  return {
    ...actual,
    useItinerary: (...args: unknown[]) => {
      itineraryArgs.current = args;

      return itineraryQuery.current;
    },
  };
});

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context: on the data package it would name nothing.
  useStudioActivities: () => activities.current,
}));

const { withItineraryAnalysis } = await import("@mountaya/studio");
const { useItinerarySubject, useItinerarySubjectById } = await import("./useItinerarySubject.js");

/** ACTIVITY_ID is the id the catalog fixture resolves to the hiking slug. */
const ACTIVITY_ID = "act-hiking";

/**
 * A one-category, one-activity catalog, typed whole rather than narrowed to the two fields the
 * subject reads. It is served through the seam the entire tree reads, so a partial one would
 * hand every other consumer an entry missing fields the wire always carries.
 */
const catalog: readonly CategoryActivities[] = [
  {
    children: [
      {
        capabilities: { analysis: true, default_speed: 4, directions: true, linestring: true },
        id: ACTIVITY_ID,
        locales: { de: null, en: null, es: null, fr: null, it: null, ja: null, zh: null },
        slug: "hiking-and-trail",
      },
    ],
    id: "cat-1",
    locales: { de: null, en: null, es: null, fr: null, it: null, ja: null, zh: null },
    slug: "onfoot",
  },
];

/**
 * itineraryFixture is a minimal record with the four fields the subject reads. The
 * hook touches nothing else, so the rest of ItineraryWithDetails is not modelled.
 */
const itineraryFixture = (overrides: Partial<ItineraryWithDetails> = {}): ItineraryWithDetails =>
  ({
    activity_id: ACTIVITY_ID,
    ascent: 2100,
    distance: 28_400,
    id: "itin-1",
    name: "Tour du Mont Blanc",
    ...overrides,
  }) as ItineraryWithDetails;

/**
 * renderProbe mounts one probe under the only two providers these hooks read through: the
 * studio's own seams (the viewer's units, the activity catalog) and Mantine, which the copy
 * bundle's resolution does not need but the surrounding chrome does. Nothing here is fetched
 * (the published read is stubbed above), so there is no query client and no client.
 */
const renderProbe = (ui: ReactNode) =>
  render(ui, { wrapper: ({ children }) => <MantineProvider>{children}</MantineProvider> });

/** Probe renders the hook's result as readable text so a test can assert on it. */
const Probe = ({
  itinerary,
  loading,
}: {
  itinerary: ItineraryWithDetails | null;
  loading?: boolean;
}) => {
  const subject = useItinerarySubject(itinerary, loading);

  return <output>{subject === null ? "NONE" : JSON.stringify(subject)}</output>;
};

/** ByIdProbe drives the variant that reads the itinerary itself. */
const ByIdProbe = ({ itineraryId }: { itineraryId: string | undefined }) => {
  const subject = useItinerarySubjectById(itineraryId);

  return <output>{subject === null ? "NONE" : JSON.stringify(subject)}</output>;
};

afterEach(() => {
  activities.current = [];
  itineraryQuery.current = { data: undefined, isLoading: false };
  itineraryArgs.current = [];
  cleanup();
});

test("nothing to say yields no subject", () => {
  renderProbe(<Probe itinerary={null} />);

  // The public viewer whose itinerary was never readable, and the dialog opened over
  // a never-published record: the header states its sentence rather than a subject it
  // cannot confirm.
  expect(screen.getByRole("status").textContent).toBe("NONE");
});

test("a read in flight holds the slot with a sentence", () => {
  renderProbe(<Probe itinerary={null} loading />);

  // A header that collapses and then grows a row when the record lands moves
  // everything under it, so the slot is held with the loading sentence instead.
  const subject = JSON.parse(screen.getByRole("status").textContent ?? "{}");
  expect(subject).toEqual({
    ascent: "",
    distance: "",
    name: "Loading the itinerary…",
    slug: null,
  });
});

/** A viewer who has said "imperial", which is the whole input this test varies. */
const imperialViewer = {
  getPreferences: () => ({ language: "en", length: "imperial" as const }),
  getUserId: () => null,
  hasEntitlement: () => false,
  setPreferences: () => {},
  subscribe: () => () => {},
};

test("the measurements are formatted in the viewer's units", () => {
  activities.current = catalog;

  // The units come off the VIEWER seam, and the harness states one directly: the assertion is
  // that the SUBJECT LINE reads its units off that seam, which a literal viewer says more
  // plainly than a host store seeded three lines up.
  renderProbe(
    <StudioProvider data={{ context: { viewer: imperialViewer } as never }}>
      <Probe itinerary={itineraryFixture()} />
    </StudioProvider>,
  );

  const subject = JSON.parse(screen.getByRole("status").textContent ?? "{}");
  expect(subject.distance).toMatch(/mi$/);
  expect(subject.slug).toBe("hiking-and-trail");
});

test("an itinerary with no measurements yields empty strings, not zeros", () => {
  activities.current = catalog;
  renderProbe(<Probe itinerary={itineraryFixture({ ascent: null, distance: null })} />);

  // The empty string is what DialogSubject and RowMetadata read as "absent"; a "0 km"
  // would claim a measurement the itinerary does not have.
  const subject = JSON.parse(screen.getByRole("status").textContent ?? "{}");
  expect(subject.ascent).toBe("");
  expect(subject.distance).toBe("");
});

test("a refused activity catalog leaves the name and measurements intact", () => {
  activities.current = [];
  renderProbe(<Probe itinerary={itineraryFixture()} />);

  // The public share surface may not read /v1/activities at all. The glyph drops and
  // the rest of the line stands, rather than the subject collapsing with it.
  const subject = JSON.parse(screen.getByRole("status").textContent ?? "{}");
  expect(subject.slug).toBeNull();
  expect(subject.name).toBe("Tour du Mont Blanc");
  expect(subject.distance).toMatch(/km$/);
});

test("the by-id variant reads the shared itinerary cache entry", () => {
  activities.current = catalog;
  itineraryQuery.current = { data: itineraryFixture(), isLoading: false };

  renderProbe(<ByIdProbe itineraryId="itin-1" />);

  // It rides the same per-itinerary entry every other surface writes to, so an itinerary
  // touched this session costs no request, and it reads it through the studio's own
  // normalizing binding, which is where the analysis arrays get their empty-array form.
  expect(itineraryArgs.current).toEqual([
    "itin-1",
    { select: withItineraryAnalysis, surface: undefined },
  ]);
  expect(JSON.parse(screen.getByRole("status").textContent ?? "{}").name).toBe(
    "Tour du Mont Blanc",
  );
});

test("the by-id variant reports the loading sentence while its read is in flight", () => {
  itineraryQuery.current = { data: undefined, isLoading: true };

  renderProbe(<ByIdProbe itineraryId="itin-1" />);

  expect(JSON.parse(screen.getByRole("status").textContent ?? "{}").name).toBe(
    "Loading the itinerary…",
  );
});
