// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createIconProvider } from "@mountaya/elements/icons";
import { type CategoryActivities, createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { StudioFormStack } from "../../panels/components/StudioFormStack.js";
import { ActivitySelect } from "./ActivitySelect.js";

// The guide's open flag and its one dialog live with ActivityGuideProvider, above
// every surface that reaches it. What this control owes is a link that asks it to
// open, so the opener is the seam to assert against here.
const openGuide = vi.fn();
vi.mock("../providers/ActivityGuideProvider.js", () => ({
  useActivityGuide: () => ({ open: () => {}, openFor: openGuide }),
}));

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Select dropdown reads matchMedia; happy-dom omits it.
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

/**
 * A marker set carrying artwork for the one activity these fixtures name.
 *
 * The badge draws NOTHING for a slug the installed set has no artwork for, deliberately,
 * since a tinted chip with no mark reads as a broken image. A harness asserting a badge
 * therefore installs a table that answers.
 */
const markerIcons = createIconProvider({
  markup: { "activity-hiking-and-trail": '<path d="M2 16 L9 3 L16 16 Z" />' },
  name: "test-markers",
  paint: "fill",
});

// A grouped catalog with one category holding one activity whose slug has a
// glyph (hiking-and-trail), so the badge resolves for it.
const categories: readonly CategoryActivities[] = [
  {
    children: [
      {
        capabilities: { analysis: true, default_speed: 5, directions: true, linestring: true },
        id: "activity-hike",
        locales: {
          de: null,
          en: { name: "Hiking" },
          es: null,
          fr: null,
          it: null,
          ja: null,
          zh: null,
        },
        slug: "hiking-and-trail",
      },
    ],
    id: "category-foot",
    locales: {
      de: null,
      en: { name: "On foot" },
      es: null,
      fr: null,
      it: null,
      ja: null,
      zh: null,
    },
    slug: "byfoot",
  },
];

const renderSelect = (value: string | null = null, driving = false) => {
  // The guide link reads the shared run lock, so the select mounts over a real UI store
  // the test can put into the driving state: the same mirror the agent shell writes.
  const store = createUiStore();
  if (driving) {
    store.getState().setAgentDriving(true);
  }

  return render(
    <StudioProvider data={{ store: store }}>
      <MantineProvider>
        <MountayaElementsProvider markerIcons={markerIcons}>
          <ActivitySelect
            categories={categories}
            language="en"
            locked={false}
            onChange={vi.fn()}
            value={value}
          />
        </MountayaElementsProvider>
      </MantineProvider>
    </StudioProvider>,
  );
};

// The ActivityIcon badge is the decorative masked-glyph box ActivityIcon.module
// scopes to a `glyph` class; counting those is the stable signal that a badge
// rendered (the mask image itself is an inline url() the test environment
// strips, but the element is always present).
const badgeCount = (root: HTMLElement): number =>
  root.querySelectorAll(".mtya-activity-glyph").length;

test("an option renders the activity badge beside its localized label", async () => {
  renderSelect();

  // Open the dropdown so the options mount, then the option carries both the
  // label and a masked badge glyph.
  fireEvent.click(screen.getByPlaceholderText("Pick an activity"));

  const option = await screen.findByText("Hiking");
  const optionRow = option.closest("[role='option']") as HTMLElement;
  expect(optionRow).toBeTruthy();
  expect(badgeCount(optionRow)).toBe(1);
});

test("the input shows the selected activity's badge as its left section", () => {
  const { container } = renderSelect("activity-hike");

  // With a value set, the Select's leftSection holds the same badge: one masked
  // glyph is present in the input chrome even before the dropdown opens.
  expect(badgeCount(container)).toBe(1);
});

test("no badge shows in the input before an activity is selected", () => {
  const { container } = renderSelect(null);

  expect(badgeCount(container)).toBe(0);
});

test("the select takes the studio form's compact tier rather than a size of its own", () => {
  const { container } = render(
    <StudioProvider data={{ store: createUiStore() }}>
      <MountayaElementsProvider>
        <MantineProvider>
          <MountayaElementsProvider>
            <StudioFormStack>
              <ActivitySelect
                categories={categories}
                language="en"
                locked={false}
                onChange={vi.fn()}
                value={null}
              />
            </StudioFormStack>
          </MountayaElementsProvider>
        </MantineProvider>
      </MountayaElementsProvider>
    </StudioProvider>,
  );

  // The chooser passes no size, so it inherits the `xs` tier the studio form theme
  // sets for every field. Mantine stamps the resolved size as data-size on the Select
  // root and input wrapper, so the field reads at one tier with its siblings.
  expect(container.querySelector('[data-size="xs"]')).toBeTruthy();
  expect(container.querySelector('[data-size="sm"]')).toBeNull();
});

test("a value absent from the catalog resolves no selected badge (the unknown-slug guard)", () => {
  // The same guard the option renderer uses for an unknown slug protects the
  // leftSection: a selected id missing from the id→slug index (a stale value
  // mid-reload) renders no badge rather than guessing a glyph.
  const { container } = renderSelect("activity-missing");

  expect(badgeCount(container)).toBe(0);
});

test("the label stays associated with the select input", () => {
  const { container } = renderSelect();

  // The label is composed beside the select rather than passed as its `label` prop,
  // so the association is explicit: the label's htmlFor is the input's id. Without it
  // the field would lose its accessible name entirely.
  const label = container.querySelector("label");
  const input = screen.getByPlaceholderText("Pick an activity");
  expect(label?.htmlFor).toBeTruthy();
  expect(label?.htmlFor).toBe(input.getAttribute("id"));

  // And the field still reaches assistive tech by its label (the trailing required
  // asterisk rides the label element, so the name is matched by prefix).
  expect(screen.getByLabelText(/^Activity/)).toBe(input);

  // The activity is required, so the label keeps the asterisk the Select's own label
  // renders, and a restructure must not quietly drop the marker.
  expect(label?.textContent).toContain("*");
  expect(input.hasAttribute("required")).toBe(true);
});

test("the guide link renders beside the label and opens the guide", () => {
  openGuide.mockClear();
  renderSelect();

  const trigger = screen.getByRole("button", { name: "How it works" });

  // The link is the label row's sibling, not the label's child: a link inside the
  // htmlFor-associated label would both open the select and join its accessible name.
  expect(trigger.closest("label")).toBeNull();

  fireEvent.click(trigger);

  // The opener is told what this chooser holds, which here is nothing yet.
  expect(openGuide).toHaveBeenCalledWith(null);
});

test("clicking the guide link does not open the select", () => {
  renderSelect();

  fireEvent.click(screen.getByRole("button", { name: "How it works" }));

  // The dropdown stays shut: the regression the sibling label row exists to avoid.
  expect(screen.queryByRole("option")).toBeNull();
  expect(screen.getByPlaceholderText("Pick an activity").getAttribute("aria-expanded")).toBe(
    "false",
  );
});

test("the guide link is disabled while an agent run drives the workspace", () => {
  renderSelect(null, true);

  // The guide is read-only, but it raises a dialog over the workspace, so it goes inert
  // with every other studio control and the press opens nothing.
  const trigger = screen.getByRole("button", { name: "How it works" }) as HTMLButtonElement;
  expect(trigger.disabled).toBe(true);

  fireEvent.click(trigger);
  expect(screen.queryByText("How activities work")).toBeNull();
});
