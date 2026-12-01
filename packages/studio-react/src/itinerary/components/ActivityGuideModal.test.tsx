// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type {
  Activity,
  ActivityCapabilities,
  ActivitySlug,
  CategoryActivities,
  Locales,
} from "@mountaya/client";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { MapLanguage } from "@mountaya/elements/style";

import { elementTranslations, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { ActivityGuideModal } from "./ActivityGuideModal.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Modal and Tooltip both read matchMedia on mount; happy-dom omits it.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => vi.unstubAllGlobals());

/** locales builds a catalog locale map carrying an English and a French name. */
const locales = (en: string, fr: string): Locales => ({
  de: null,
  en: { name: en },
  es: null,
  fr: { name: fr },
  it: null,
  ja: null,
  zh: null,
});

/**
 * caps builds an activity's capability set from the two flags the guide reads. The
 * advertised speed rides along because the wire type requires it; the guide never
 * shows it.
 */
const caps = (directions: boolean, linestring: boolean): ActivityCapabilities => ({
  analysis: true,
  default_speed: 5,
  directions,
  linestring,
});

const activity = (
  slug: ActivitySlug,
  en: string,
  fr: string,
  capabilities: ActivityCapabilities,
): Activity => ({
  capabilities,
  id: `activity-${slug}`,
  locales: locales(en, fr),
  slug,
});

// A catalog shaped like the real one, cycling included, in the order the chooser lists it.
const categories: readonly CategoryActivities[] = [
  {
    children: [
      activity("hiking-and-trail", "Hiking and trail", "Randonnée et trail", caps(true, false)),
      activity("professional-trail", "Professional trail", "Trail pro", caps(true, true)),
      activity("running", "Running", "Course à pied", caps(true, false)),
    ],
    id: "category-byfoot",
    locales: locales("On foot", "À pied"),
    slug: "byfoot",
  },
  {
    children: [
      activity("road-cycling", "Road cycling", "Cyclisme sur route", caps(true, false)),
      activity("gravel-bike", "Gravel bike", "Gravel", caps(true, false)),
      activity("mountain-bike", "Mountain bike", "VTT", caps(true, true)),
    ],
    id: "category-cycling",
    locales: locales("Cycling", "Vélo"),
    slug: "cycling",
  },
  {
    children: [
      activity("backcountry-skiing", "Backcountry skiing", "Ski hors-piste", caps(false, true)),
      activity("ski-touring", "Ski touring", "Ski de randonnée", caps(true, true)),
    ],
    id: "category-winter",
    locales: locales("Winter", "Hiver"),
    slug: "winter",
  },
];

const renderGuide = (language: MapLanguage = "en", selectedActivityId: string | null = null) =>
  render(
    <MountayaElementsProvider language={language} translations={elementTranslations}>
      <StudioProvider i18n={{ language: language, studioTranslations }}>
        <MantineProvider>
          <ActivityGuideModal
            categories={categories}
            language={language}
            onClose={vi.fn()}
            opened
            selectedActivityId={selectedActivityId}
          />
        </MantineProvider>
      </StudioProvider>
    </MountayaElementsProvider>,
  );

// The dialog renders through a portal, so every query reads the document rather than the
// render container.
const textsOf = (selector: string): string[] =>
  [...document.querySelectorAll(selector)].map((node) => node.textContent ?? "");

const ROUTING_SUPPORTED = "Routes follow the trails this one can actually use.";
const ROUTING_UNSUPPORTED = "We can't route this one for you, so draw its segments by hand.";
const FREELINE_SUPPORTED = "You can draw this one's segments by hand.";
const FREELINE_UNSUPPORTED = "No drawing by hand here: its routes always follow trails.";

test("each capability is named exactly once, in the column that compares it", () => {
  renderGuide();

  // Named in the header and nowhere else: not beside every glyph, which is what keeps a
  // row to one line, and not a second time in a block of prose above the table, which is
  // what kept the answer below the fold.
  expect(screen.getAllByText("Auto-routing")).toHaveLength(1);
  expect(screen.getAllByText("Freehand")).toHaveLength(1);
  expect(screen.getAllByText("Reachability")).toHaveLength(1);
});

test("each column defines itself under its own label", () => {
  renderGuide();

  // The dialog hangs off the activity chooser on the create form, so its reader is
  // usually meeting the vocabulary for the first time, and a column of ticks under the
  // word "Reachability" defines nothing. The definition rides in the header instead of
  // in prose above the table: a reader gives this dialog seconds, not minutes.
  // "we" against "you" is the distinction the two engines turn on, so the two
  // definitions are deliberately parallel.
  expect(screen.getByText("we find the trails for you")).toBeTruthy();
  expect(screen.getByText("you draw it yourself")).toBeTruthy();
  expect(screen.getByText("how far you can get")).toBeTruthy();
});

test("nothing stands between the header and the table", () => {
  renderGuide();

  // The body is the comparison and nothing else. Every heading inside it belongs to a
  // category of activities, so no section of prose can grow back above the answer.
  expect(textsOf("[data-variant='section-label']")).toEqual(["On foot", "Cycling", "Winter"]);
});

test("every activity in the catalog renders under its category, in the catalog's own order", () => {
  renderGuide();

  // The catalog decides what an activity offers, so every category it lists heads its rows.
  expect(textsOf("[data-variant='section-label']")).toEqual(["On foot", "Cycling", "Winter"]);

  const names = [...document.querySelectorAll(".mtya-activity-guide-row")].map(
    (row) => row.querySelector("p")?.textContent ?? "",
  );
  expect(names).toEqual([
    "Hiking and trail",
    "Professional trail",
    "Running",
    "Road cycling",
    "Gravel bike",
    "Mountain bike",
    "Backcountry skiing",
    "Ski touring",
  ]);
});

test("each activity carries its authored line", () => {
  renderGuide();

  expect(screen.getByText("Marked trails and footpaths")).toBeTruthy();
  expect(screen.getByText("Off-trail and unmapped terrain")).toBeTruthy();
  expect(screen.getByText("Off-piste descents")).toBeTruthy();
});

test("the cycling activities show as routed, as the catalog describes them", () => {
  renderGuide();

  // The catalog says the three route, so each takes a row with the routing mark and nothing
  // is set aside as coming soon.
  expect(screen.queryByText(/Coming soon/)).toBeNull();

  for (const name of ["Gravel bike", "Mountain bike", "Road cycling"]) {
    const row = [...document.querySelectorAll(".mtya-activity-guide-row")].find(
      (candidate) => candidate.querySelector("p")?.textContent === name,
    );
    expect(row, name).toBeDefined();
    expect(row?.querySelector(`[aria-label="${ROUTING_SUPPORTED}"]`), name).not.toBeNull();
  }
});

test("the capability marks follow each activity's own capabilities", () => {
  renderGuide();

  // Every activity routes but backcountry skiing. Professional trail, backcountry skiing, ski
  // touring and mountain bike take a freehand line.
  expect(screen.getAllByLabelText(ROUTING_SUPPORTED)).toHaveLength(7);
  expect(screen.getAllByLabelText(ROUTING_UNSUPPORTED)).toHaveLength(1);
  expect(screen.getAllByLabelText(FREELINE_SUPPORTED)).toHaveLength(4);
  expect(screen.getAllByLabelText(FREELINE_UNSUPPORTED)).toHaveLength(4);
});

test("a row's detail is written in the tooltip's own colour", async () => {
  // The tooltip inverts with the colour scheme: dark on light in the dark scheme. A name that
  // forces white is drawn white on that light background and cannot be read.
  renderGuide();

  const row = [...document.querySelectorAll(".mtya-activity-guide-row")].find(
    (candidate) => candidate.querySelector("p")?.textContent === "Ski touring",
  );
  expect(row).toBeDefined();
  fireEvent.mouseEnter(row as Element);

  const name = within(await screen.findByRole("tooltip")).getByText("Ski touring");
  expect(name.getAttribute("style") ?? "").not.toMatch(/white/);
});

test("the selected activity's row is held, and only that one", () => {
  renderGuide("en", "activity-ski-touring");

  const held = [...document.querySelectorAll("[data-selected]")];
  expect(held).toHaveLength(1);
  expect(held[0]?.textContent).toContain("Ski touring");
});

test("category and activity names resolve in the active language", () => {
  renderGuide("fr");

  expect(textsOf("[data-variant='section-label']")).toEqual(["À pied", "Vélo", "Hiver"]);
  expect(screen.getByText("Randonnée et trail")).toBeTruthy();

  // The authored copy and the column headings are localized alongside the catalog names,
  // definitions included: a column that defines itself has to do so in every language.
  expect(screen.getByText("Hors sentier, terrain non cartographié")).toBeTruthy();
  expect(screen.getAllByText("Routage auto")).toHaveLength(1);
  expect(screen.getByText("nous trouvons les sentiers")).toBeTruthy();
  expect(screen.getByText("VTT")).toBeTruthy();
  expect(screen.queryByText(/Bientôt disponible/)).toBeNull();
});

test("an activity with no authored copy renders its name without a raw translation key", () => {
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <StudioProvider i18n={{ language: "en", studioTranslations }}>
        <MantineProvider>
          <ActivityGuideModal
            categories={[
              {
                children: [
                  // A slug the bundle has no copy for yet: the shape an activity the backend adds
                  // takes before its lines land.
                  {
                    capabilities: caps(true, true),
                    id: "activity-future",
                    locales: locales("Packrafting", "Packraft"),
                    slug: "packrafting" as ActivitySlug,
                  },
                ],
                id: "category-water",
                locales: locales("On water", "Sur l'eau"),
                slug: "bywater",
              },
            ]}
            language="en"
            onClose={vi.fn()}
            opened
            selectedActivityId={null}
          />
        </MantineProvider>
      </StudioProvider>
    </MountayaElementsProvider>,
  );

  expect(screen.getByText("Packrafting")).toBeTruthy();
  expect(screen.queryByText(/activityGuide/)).toBeNull();
});

test("a third column says which activities a reachability zone can be computed for", () => {
  renderGuide();

  // The zone panel simply omits the activities it cannot serve, which tells a reader
  // nothing about why. A reachability zone is a routed query with the destination left
  // open, so it is available exactly where auto-routing is, and the column reads off
  // that same flag rather than a second one that could disagree with it.
  expect(
    screen.getAllByLabelText("You can map how far you would get from a point.").length,
  ).toBeGreaterThan(0);
});
