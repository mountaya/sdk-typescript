// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { StudioWriteResource } from "@mountaya/studio";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { OrganizationSelect } from "./OrganizationSelect.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

// The select reads its options off the host's roster seam; a hoisted holder lets each test
// seed the writable half the host would supply.
const resolved = vi.hoisted(() => ({
  current: {
    defaultOrganizationId: null,
    options: [],
    writableOrgIds: new Set<string>(),
  } as StudioOrganizations["writable"],
}));

/**
 * seeded is the roster a host supplies for a user who belongs to one organization:
 * the personal space first (an organization carrying no role; that null is what marks
 * it as personal), then the write-role membership. The personal space is NOT in the
 * writable id set, mirroring the hook's own rule.
 */
const seeded = (): StudioOrganizations["writable"] => ({
  defaultOrganizationId: "org-root",
  options: [
    { id: "org-root", label: "Personal space", role: null },
    { id: "org-team", label: "Trail Team", role: "owner" },
  ],
  writableOrgIds: new Set(["org-team"]),
});

/**
 * glyphMarkup returns the glyph one rendered node draws, so a test can assert WHICH glyph a row
 * drew rather than merely that it drew one.
 *
 * The reference is taken from the picker's OWN option rows rather than from a named artwork,
 * which is the stronger question and the only one this surface owes an answer to: the closed
 * field has to repeat the selected scope's mark, and which mark a scope wears is the scope
 * component's business. Naming an icon here would fail the day that component restyles and pass
 * the day the field stops following the selection.
 */
const glyphMarkup = (node: Element | null | undefined): string =>
  node?.querySelector("svg")?.outerHTML ?? "";

const renderSelect = (props: {
  onChange?: (id: string) => void;
  resource?: StudioWriteResource;
  value: string | null;
  writeRefusal?: StudioOrganizations["writeRefusal"];
}) =>
  render(
    <MountayaElementsProvider>
      <StudioOrganizationsProvider organizations={organizations(props.writeRefusal)}>
        <MantineProvider>
          <OrganizationSelect
            onChange={props.onChange ?? (() => {})}
            resource={props.resource ?? "itinerary"}
            value={props.value}
          />
        </MantineProvider>
      </StudioOrganizationsProvider>
    </MountayaElementsProvider>,
  );

/** organizations wraps the seeded writable half in the whole roster the provider takes. */
const organizations = (
  writeRefusal?: StudioOrganizations["writeRefusal"],
): StudioOrganizations => ({
  isPersonalScope: (id) => id == null || id === "org-root",
  readable: { isPending: false, options: [] },
  writable: resolved.current,
  writeRefusal,
});

/** openDropdown opens the combobox and returns its rendered option rows in order. */
const openDropdown = (container: HTMLElement): HTMLElement[] => {
  // Mantine opens on a pointer event on the visible input (the hidden one carries the
  // value); the dropdown itself renders in a portal, outside this container.
  fireEvent.click(container.querySelector("input:not([type=hidden])") as Element);

  return screen.getAllByRole("option");
};

test("renders the resolved organizations as a labeled select", () => {
  resolved.current = seeded();

  const { container } = renderSelect({ value: "org-root" });

  // The control shows under its label and reflects the selected value: a
  // non-searchable Mantine Select displays the selected option's label and holds
  // the chosen id in its hidden input.
  expect(screen.getByText("Organization")).toBeTruthy();
  expect(screen.getByText("Personal space")).toBeTruthy();
  const hidden = container.querySelector('input[type="hidden"]') as HTMLInputElement;
  expect(hidden.value).toBe("org-root");
});

test("leads with the personal space, named as one rather than by the root org's name", () => {
  resolved.current = seeded();

  const { container } = renderSelect({ value: "org-root" });

  // The personal space leads the option order under the label the hook resolves for
  // it, and its organization id (not a sentinel) sits in the hidden input: the create
  // still forwards a real organization_id.
  expect(openDropdown(container)[0]?.getAttribute("value")).toBe("org-root");
  expect(screen.getByText("Personal space")).toBeTruthy();
});

test("offers only the organizations the host takes the resource in", () => {
  // The personal space holds no zone, so a zone picker leaves it out, and the host's own rule
  // is the one asked: the itinerary picker over the same roster keeps it.
  resolved.current = seeded();
  const writeRefusal: StudioOrganizations["writeRefusal"] = (resource, organizationId) =>
    resource === "zone" && (organizationId == null || organizationId === "org-root")
      ? "personal"
      : null;

  const zone = renderSelect({ resource: "zone", value: "org-team", writeRefusal });
  expect(openDropdown(zone.container).map((option) => option.getAttribute("value"))).toEqual([
    "org-team",
  ]);
  cleanup();

  const itinerary = renderSelect({ resource: "itinerary", value: "org-root", writeRefusal });
  expect(openDropdown(itinerary.container).map((option) => option.getAttribute("value"))).toEqual([
    "org-root",
    "org-team",
  ]);
});

test("renders NOTHING when the user has no writable organization", () => {
  resolved.current = {
    defaultOrganizationId: null,
    options: [],
    writableOrgIds: new Set(),
  };

  const { container } = renderSelect({ value: null });

  // No options → no picker; the create simply omits organization_id.
  expect(container.querySelector("input")).toBeNull();
  expect(screen.queryByText("Organization")).toBeNull();
});

test("maps each option to its id as the select value, so a pick reports the id not the label", () => {
  resolved.current = seeded();

  const { container } = renderSelect({ value: "org-root" });

  // Each option carries the org id as its value attribute: the contract that makes
  // onChange report the id, which the component forwards verbatim (guarding only the
  // null clear).
  expect(openDropdown(container).map((option) => option.getAttribute("value"))).toEqual([
    "org-root",
    "org-team",
  ]);
});

test("captions each option with the user's standing in that scope", () => {
  resolved.current = seeded();

  const { container } = renderSelect({ value: "org-root" });
  const options = openDropdown(container);

  // The second line answers "what am I here?": the personal space says it is theirs
  // alone, an organization says the role they hold in it. A host's organization switcher
  // shows the same two lines, so one organization reads identically in both.
  expect(within(options[0] as HTMLElement).getByText("Your personal space")).toBeTruthy();
  expect(within(options[1] as HTMLElement).getByText("Owner")).toBeTruthy();
});

test("draws the account glyph for the personal space and the building for an organization", () => {
  resolved.current = seeded();

  const { container } = renderSelect({ value: "org-root" });

  // The field is read BEFORE the dropdown opens: the dropdown renders in a portal, so nothing
  // but the field itself is in this container either way, and reading it first says so.
  const field = container.innerHTML;

  const options = openDropdown(container);
  const personalGlyph = glyphMarkup(options[0]);
  const organizationGlyph = glyphMarkup(options[1]);

  // The control for the pair below: two rows drawing one mark would satisfy both assertions
  // while saying nothing, and an empty string is contained by everything.
  expect(personalGlyph).not.toBe("");
  expect(personalGlyph).not.toBe(organizationGlyph);

  // The closed input repeats the SELECTED scope's glyph, so the field says which KIND
  // of place a create lands in without being opened.
  expect(field).toContain(personalGlyph);
  expect(field).not.toContain(organizationGlyph);
});

test("labels the picker with an info tooltip trigger explaining why to use your own org", () => {
  resolved.current = seeded();

  renderSelect({ value: "org-root" });

  // The label carries an info glyph beside the text whose accessible name is the
  // tooltip's title, so the "create in your own org" explanation (privacy + integrations)
  // is reachable next to the picker rather than crowding the field with help text.
  expect(screen.getByRole("button", { name: "Create in your organization" })).toBeTruthy();
});

test("orders the label as text, then the required asterisk, then the help trigger", () => {
  resolved.current = seeded();

  renderSelect({ value: "org-root" });

  // The house order is "Organization * ⓘ": the required asterisk hugs the label text
  // and the help glyph trails it. Mantine's own asterisk (from `required`) always trails
  // the whole label node, which would read "Organization ⓘ *" once the glyph is inside
  // the label, so the field suppresses it (`withAsterisk={false}`) and the shared label
  // renders the mark manually between the text and the help trigger.
  const text = screen.getByText("Organization");
  const mark = screen.getByText("*");
  const info = screen.getByRole("button", { name: "Create in your organization" });
  const row = text.parentElement as HTMLElement;
  const order = Array.from(row.children);

  expect(order.indexOf(text)).toBeLessThan(order.indexOf(mark));
  expect(order.indexOf(mark)).toBeLessThan(order.indexOf(info));
});
