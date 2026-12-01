// @vitest-environment happy-dom

import { MantineProvider, Menu } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { DescriptiveMenuItem } from "./DescriptiveMenuItem.js";

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

const renderItem = () =>
  render(
    <MountayaElementsProvider>
      <MantineProvider env="test">
        <Menu opened>
          <Menu.Target>
            <button type="button">open</button>
          </Menu.Target>
          <Menu.Dropdown>
            <DescriptiveMenuItem
              icon={<Glyph name="routed" size={iconSizes.sm} />}
              onClick={vi.fn()}
              sub="Follows paths and roads"
              title="Smart routing"
            />
          </Menu.Dropdown>
        </Menu>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

test("states the font size every other item in a studio menu states", () => {
  renderItem();

  // Mantine's `Menu` carries no `size`, and `Menu.Item` pins `--mantine-font-size-sm` in its own
  // stylesheet, so an item that says nothing renders a step above the plain items beside it.
  // This row is the one the add-segment and add-waypoint pickers are both built from, and it
  // said nothing. `boundary.test.ts` holds the rule for the package; this holds it for the row a
  // reader actually meets.
  const item = screen.getByText("Smart routing").closest("button");
  expect(item?.getAttribute("style") ?? "").toContain("--mantine-font-size-xs");
});

test("lets the item's own size carry the title, and keeps the sub a step below it", () => {
  renderItem();

  // The title IS the item's label; it is a Text only because there is a second line under it.
  // Sized on its own it resolved to Mantine's `md`, two steps above every plain item in the same
  // dropdown. The sub keeps its explicit `xs`: it is a caption, and it is dimmed for the same
  // reason a row's metadata line is.
  const title = screen.getByText("Smart routing");
  expect(title.getAttribute("data-inherit")).toBe("true");
  expect(title.getAttribute("style") ?? "").not.toContain("--text-fz");

  expect(screen.getByText("Follows paths and roads").getAttribute("data-size")).toBe("xs");
});
