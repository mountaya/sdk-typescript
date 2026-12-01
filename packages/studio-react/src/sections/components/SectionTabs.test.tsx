// @vitest-environment happy-dom

import { MantineProvider, Tabs } from "@mantine/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  SectionNav,
  type SectionNavEntry,
  SectionTabs,
  sectionPanelId,
  sectionTabId,
} from "./SectionTabs.js";

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine reads matchMedia; happy-dom omits it.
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

/** The sections of the surface under test, in the order its list draws them. */
const SECTIONS = ["identity", "contact", "hours"] as const;
type Section = (typeof SECTIONS)[number];

/** The base id the tabs and the panels are named under. */
const ID = "sections";

/** One row per section, with nothing at its end. */
const plainEntries: readonly SectionNavEntry<Section>[] = [
  { glyph: "info", id: "identity", label: "Identity" },
  { glyph: "pin", id: "contact", label: "Contact" },
  { glyph: "check", id: "hours", label: "Hours" },
];

interface SurfaceProps {
  readonly entries?: readonly SectionNavEntry<Section>[];
  readonly initial?: Section;
  /** The section whose panel stays mounted while another is open. */
  readonly kept?: Section;
  readonly onChange?: (section: Section) => void;
}

/** A surface that holds its open section, as a wizard or an editor does. */
const Surface = ({
  entries = plainEntries,
  initial = "identity",
  kept,
  onChange,
}: SurfaceProps) => {
  const [value, setValue] = useState<Section>(initial);

  return (
    <MantineProvider>
      <SectionTabs
        className="surface"
        id={ID}
        onChange={(next) => {
          onChange?.(next);
          setValue(next);
        }}
        sections={SECTIONS}
        value={value}
      >
        <SectionNav ariaLabel="Waypoint sections" entries={entries} id={ID} value={value} />
        {SECTIONS.map((section) => (
          <Tabs.Panel keepMounted={section === kept} key={section} value={section}>
            <p>{`${section} fields`}</p>
          </Tabs.Panel>
        ))}
      </SectionTabs>
    </MantineProvider>
  );
};

/** The row of a section, by the name a reader finds it under. */
const row = (name: string): HTMLElement => screen.getByRole("tab", { name });

test("the sections are the tabs of one list, named for what they are sections of", () => {
  render(<Surface />);

  const list = screen.getByRole("tablist", { name: "Waypoint sections" });

  expect(list.getAttribute("aria-orientation")).toBe("vertical");
  expect(
    within(list)
      .getAllByRole("tab")
      .map((tab) => tab.textContent),
  ).toEqual(["Identity", "Contact", "Hours"]);
});

test("the open section is the selected row, and the one stop of the list", () => {
  render(<Surface initial="contact" />);

  expect(row("Contact").getAttribute("aria-selected")).toBe("true");
  expect(row("Identity").getAttribute("aria-selected")).toBe("false");
  // A roving stop: Tab enters the list on the open row and leaves it for the panel.
  expect(row("Contact").tabIndex).toBe(0);
  expect(row("Identity").tabIndex).toBe(-1);
  expect(row("Hours").tabIndex).toBe(-1);
});

test("a row opens its section, and tells the surface which", () => {
  const onChange = vi.fn();
  render(<Surface onChange={onChange} />);

  fireEvent.click(row("Hours"));

  expect(onChange).toHaveBeenCalledExactlyOnceWith("hours");
  expect(row("Hours").getAttribute("aria-selected")).toBe("true");
  expect(screen.getByText("hours fields")).toBeTruthy();
});

test("only the open section is mounted", () => {
  render(<Surface />);

  expect(screen.getByText("identity fields")).toBeTruthy();
  expect(screen.queryByText("contact fields")).toBeNull();
  expect(screen.queryByText("hours fields")).toBeNull();

  fireEvent.click(row("Contact"));

  expect(screen.queryByText("identity fields")).toBeNull();
  expect(screen.getByText("contact fields")).toBeTruthy();
});

test("a panel that says so stays mounted, hidden, while another section is open", () => {
  render(<Surface kept="identity" />);

  fireEvent.click(row("Contact"));

  // Hidden rather than suspended, so what the panel subscribed to stays subscribed.
  const kept = screen.getByText("identity fields");
  expect(kept.closest('[role="tabpanel"]')?.getAttribute("style")).toContain("display: none");
  expect(screen.getByText("contact fields")).toBeTruthy();
});

test("the open panel is named by the row that opens it", () => {
  render(<Surface initial="contact" />);

  const panel = screen.getByRole("tabpanel", { name: "Contact" });

  expect(panel.id).toBe(sectionPanelId(ID, "contact"));
  expect(panel.getAttribute("aria-labelledby")).toBe(sectionTabId(ID, "contact"));
  expect(row("Contact").id).toBe(sectionTabId(ID, "contact"));
  expect(row("Contact").getAttribute("aria-controls")).toBe(sectionPanelId(ID, "contact"));
});

test("a surface that draws its own panels names them through the list", () => {
  render(
    <MantineProvider>
      <SectionTabs
        className="surface"
        id={ID}
        onChange={vi.fn()}
        sections={SECTIONS}
        value="identity"
      >
        <SectionNav
          ariaLabel="Waypoint sections"
          controls={(section) => `own-${section}`}
          entries={plainEntries}
          id={ID}
          value="identity"
        />
      </SectionTabs>
    </MantineProvider>,
  );

  expect(row("Identity").getAttribute("aria-controls")).toBe("own-identity");
  expect(row("Hours").getAttribute("aria-controls")).toBe("own-hours");
});

test("a figure at a row's end is the row's description, never part of its name", () => {
  render(
    <Surface
      entries={[
        {
          glyph: "info",
          id: "identity",
          label: "Identity",
          status: { count: 3, description: "3 fields filled", kind: "count" },
        },
        { glyph: "pin", id: "contact", label: "Contact" },
        { glyph: "check", id: "hours", label: "Hours" },
      ]}
    />,
  );

  // Found by the section's name alone: a reader moving by name does not meet "Identity 3".
  const identity = row("Identity");
  const describedBy = identity.getAttribute("aria-describedby");

  expect(identity.textContent).toContain("3");
  expect(describedBy).not.toBeNull();
  expect(document.getElementById(describedBy ?? "")?.textContent).toBe("3 fields filled");
  // A row with nothing at its end is described by nothing.
  expect(row("Contact").getAttribute("aria-describedby")).toBeNull();
});

test("a warning at a row's end says what there is to attend to", () => {
  render(
    <Surface
      entries={[
        { glyph: "info", id: "identity", label: "Identity" },
        {
          glyph: "pin",
          id: "contact",
          label: "Contact",
          status: { description: "The phone number is not valid", kind: "attention" },
        },
        { glyph: "check", id: "hours", label: "Hours" },
      ]}
    />,
  );

  const contact = row("Contact");
  const describedBy = contact.getAttribute("aria-describedby");

  expect(contact.querySelector(".mtya-section-nav-attention")).not.toBeNull();
  expect(contact.querySelector(".mtya-section-nav-count")).toBeNull();
  expect(document.getElementById(describedBy ?? "")?.textContent).toBe(
    "The phone number is not valid",
  );
});

test("a held row is listed and opens nothing", () => {
  const onChange = vi.fn();
  render(
    <Surface
      entries={[
        { glyph: "info", id: "identity", label: "Identity" },
        { disabled: true, glyph: "pin", id: "contact", label: "Contact" },
        { glyph: "check", id: "hours", label: "Hours" },
      ]}
      onChange={onChange}
    />,
  );

  const contact = row("Contact");

  expect(contact).toHaveProperty("disabled", true);

  fireEvent.click(contact);

  expect(onChange).not.toHaveBeenCalled();
  expect(row("Identity").getAttribute("aria-selected")).toBe("true");
});

test("the right arrow opens the next section, where the list lies across a narrow studio", () => {
  const onChange = vi.fn();
  render(<Surface onChange={onChange} />);

  row("Identity").focus();
  fireEvent.keyDown(row("Identity"), { key: "ArrowRight" });

  expect(onChange).toHaveBeenLastCalledWith("contact");
  expect(document.activeElement).toBe(row("Contact"));
});

test("the left arrow opens the section before, and wraps from the first to the last", () => {
  const onChange = vi.fn();
  render(<Surface initial="contact" onChange={onChange} />);

  row("Contact").focus();
  fireEvent.keyDown(row("Contact"), { key: "ArrowLeft" });

  expect(onChange).toHaveBeenLastCalledWith("identity");

  fireEvent.keyDown(row("Identity"), { key: "ArrowLeft" });

  expect(onChange).toHaveBeenLastCalledWith("hours");
  expect(document.activeElement).toBe(row("Hours"));
});

test("an arrow steps over a held row", () => {
  const onChange = vi.fn();
  render(
    <Surface
      entries={[
        { glyph: "info", id: "identity", label: "Identity" },
        { disabled: true, glyph: "pin", id: "contact", label: "Contact" },
        { glyph: "check", id: "hours", label: "Hours" },
      ]}
      onChange={onChange}
    />,
  );

  row("Identity").focus();
  fireEvent.keyDown(row("Identity"), { key: "ArrowRight" });

  expect(onChange).toHaveBeenCalledExactlyOnceWith("hours");
});

test("a key that moves through no list is left to whoever else reads it", () => {
  const onChange = vi.fn();
  render(<Surface onChange={onChange} />);

  const pressed = fireEvent.keyDown(row("Identity"), { key: "a" });

  // Not prevented, and nothing opened.
  expect(pressed).toBe(true);
  expect(onChange).not.toHaveBeenCalled();
});

test("the open row is kept in view when the open section changes", () => {
  const scrollIntoView = vi.fn();
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(scrollIntoView);
  render(<Surface />);
  scrollIntoView.mockClear();

  fireEvent.click(row("Hours"));

  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "nearest", inline: "nearest" });
  expect(scrollIntoView.mock.contexts[0]).toBe(row("Hours"));
});

test("a value that names no section opens the first", () => {
  const onChange = vi.fn();
  render(
    <MantineProvider>
      <SectionTabs
        className="surface"
        id={ID}
        onChange={onChange}
        sections={SECTIONS}
        value="hours"
      >
        {/* A row whose value the surface's sections do not hold: a list out of step with them. */}
        <Tabs.List aria-label="Waypoint sections">
          <Tabs.Tab value="elsewhere">Elsewhere</Tabs.Tab>
        </Tabs.List>
      </SectionTabs>
    </MantineProvider>,
  );

  fireEvent.click(screen.getByRole("tab", { name: "Elsewhere" }));

  expect(onChange).toHaveBeenCalledExactlyOnceWith("identity");
});

test("the ids are the ones the tabs and the panels are rendered under", () => {
  expect(sectionTabId("base", "contact")).toBe("base-tab-contact");
  expect(sectionPanelId("base", "contact")).toBe("base-panel-contact");
});
