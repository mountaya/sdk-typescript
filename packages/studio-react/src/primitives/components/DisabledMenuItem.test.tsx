// @vitest-environment happy-dom

import { MantineProvider, Menu } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vitest";

import { DisabledMenuItem } from "./DisabledMenuItem.js";

/**
 * How every contextual menu in this package refuses, drawn by one component for every surface.
 *
 * Its whole job is that the refusals look and READ identical, which makes the two assertions worth
 * having the ones nothing else states: the reason reaches both audiences, and the Tooltip's target
 * is the Box rather than the item. The second is the easy one to get wrong: a Tooltip on a
 * disabled `<button>` never fires, because the button swallows the pointer events it would have
 * opened on.
 */

afterEach(cleanup);

const REASON = "The co-pilot is working on this itinerary.";

const inMenu = (children: ReactNode) =>
  render(
    <MantineProvider env="test">
      <Menu opened>
        <Menu.Target>
          <button type="button">open</button>
        </Menu.Target>
        <Menu.Dropdown>{children}</Menu.Dropdown>
      </Menu>
    </MantineProvider>,
  );

test("shows the verb, dimmed, rather than removing it", () => {
  // The posture: the verb stays where the user reaches for it, naming WHY, instead of vanishing
  // and reading as a missing feature.
  inMenu(<DisabledMenuItem icon={null} label="Delete segment" reason={REASON} />);

  const item = screen.getByRole("menuitem");

  expect(item.textContent).toContain("Delete segment");
  expect(item).toHaveProperty("disabled", true);
});

test("carries the reason into the ACCESSIBLE NAME, for a reader who hovers nothing", () => {
  // A disabled control is dropped from the tab order and a Tooltip only exists once something
  // hovers it, so without this a keyboard or screen-reader user meets a dimmed row that never
  // says why.
  inMenu(<DisabledMenuItem icon={null} label="Delete segment" reason={REASON} />);

  expect(screen.getByRole("menuitem").textContent).toBe(`Delete segment (${REASON})`);
});

test("puts the tooltip's target on a WRAPPER, not on the disabled item", () => {
  // The load-bearing element. A disabled `Menu.Item` renders a native `<button disabled>`, which
  // swallows pointer events, so a Tooltip placed directly on it would never open, and the
  // pointer user would get nothing at all.
  inMenu(<DisabledMenuItem icon={null} label="Delete segment" reason={REASON} />);

  const item = screen.getByRole("menuitem");

  expect(item.parentElement?.tagName.toLowerCase()).toBe("div");
  expect(item.parentElement?.getAttribute("data-disabled")).toBeNull();
});

test("keeps a destructive verb red whether or not it is available", () => {
  // Delete reads as Delete either way: a refusal changes whether the verb can run, not what it
  // would have done.
  inMenu(<DisabledMenuItem color="red" icon={null} label="Delete segment" reason={REASON} />);

  expect(screen.getByRole("menuitem").outerHTML).toContain("red");
});

test("renders the glyph the live item would have carried", () => {
  inMenu(
    <DisabledMenuItem icon={<span data-testid="glyph" />} label="Delete segment" reason={REASON} />,
  );

  expect(screen.getByTestId("glyph")).toBeTruthy();
});
