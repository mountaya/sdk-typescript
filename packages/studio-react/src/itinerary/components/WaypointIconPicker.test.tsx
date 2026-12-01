// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  USER_WAYPOINT_ICONS,
  type UserWaypointIcon,
  WAYPOINT_ICON_GROUPS,
} from "@mountaya/elements/icons";

import { elementTranslations } from "../../../test/studioLanguages.js";
import { WaypointIconPicker } from "./WaypointIconPicker.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

const renderPicker = (props: {
  onChange?: (icon: UserWaypointIcon) => void;
  value: UserWaypointIcon | null;
}) =>
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider>
        <WaypointIconPicker onChange={props.onChange ?? (() => {})} value={props.value} />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

test("renders one button per user-pickable icon, and nothing else", () => {
  renderPicker({ value: null });

  // The grid is the whole user vocabulary exactly once. A duplicate would mean two
  // groups claim the same icon; a shortfall would mean an icon is unreachable.
  expect(screen.getAllByRole("button")).toHaveLength(USER_WAYPOINT_ICONS.length);
});

test("renders every group under its own localized section label", () => {
  renderPicker({ value: null });

  // One heading per group, all localized. Asserted by text rather than by the
  // section-label class: that class comes from the theme's Text variant, which a
  // bare MantineProvider does not resolve.
  const headings = ["Markers", "Getting there", "Staying over", "Facilities", "Safety"];

  expect(headings).toHaveLength(WAYPOINT_ICON_GROUPS.length);
  for (const heading of headings) {
    expect(screen.getByText(heading)).toBeTruthy();
  }
});

test("each icon is named by its localized label, never by its wire value", () => {
  renderPicker({ value: null });

  // The accessible name is what a screen reader announces and what the tooltip
  // shows; a raw wire value ("cable-car", "medical-cross") is not copy.
  expect(screen.getByRole("button", { name: "Cable car" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "First aid" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /cable-car/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /medical-cross/ })).toBeNull();
});

test("marks only the selected icon as pressed", () => {
  renderPicker({ value: "camping" });

  const pressed = screen
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-pressed") === "true");

  expect(pressed).toHaveLength(1);
  expect(pressed[0]?.getAttribute("aria-label")).toBe("Campsite");
});

test("reports the chosen icon by its wire value", () => {
  const onChange = vi.fn<(icon: UserWaypointIcon) => void>();
  renderPicker({ onChange, value: null });

  fireEvent.click(screen.getByRole("button", { name: "Helicopter landing" }));

  // The label is localized; what leaves the picker is the value the bus writes.
  expect(onChange).toHaveBeenCalledWith("helicopter");
});

test("never offers the reserved endpoint glyphs", () => {
  renderPicker({ value: null });

  // flag-start / flag-end are auto-emitted at the chain head and tail; offering
  // them would let a user claim a marker the itinerary owns.
  const labels = screen.getAllByRole("button").map((button) => button.getAttribute("aria-label"));

  expect(labels).not.toContain("flag-start");
  expect(labels).not.toContain("flag-end");
});
