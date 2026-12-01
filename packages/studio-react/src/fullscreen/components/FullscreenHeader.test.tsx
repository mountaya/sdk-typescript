// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { FullscreenHeader, type FullscreenHeaderProps } from "./FullscreenHeader.js";

/**
 * The header of a full-screen surface: its title, the subject it is about once there is one, a
 * centred slot and the close button.
 */

afterEach(cleanup);

const mount = (props: Partial<FullscreenHeaderProps> = {}) =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <FullscreenHeader
          closeLabel="Close the wizard"
          onClose={() => {}}
          title="Export"
          {...props}
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

test("states the title as the surface's heading", () => {
  mount();

  expect(screen.getByRole("heading", { level: 2, name: "Export" })).toBeTruthy();
});

test("shows the subject after a separator, and neither while there is no subject", () => {
  const withSubject = mount({ subject: "Tour du Mont Blanc" });
  const subject = withSubject.container.querySelector(".mtya-fullscreen-header-subject");
  expect(subject?.textContent).toBe("·Tour du Mont Blanc");
  cleanup();

  for (const absent of [undefined, null, ""]) {
    const { container } = mount({ subject: absent });
    expect(container.querySelector(".mtya-fullscreen-header-subject")).toBeNull();
    expect(container.textContent).not.toContain("·");
    cleanup();
  }
});

test("the close button carries closeLabel and calls onClose once per press", () => {
  const onClose = vi.fn();
  mount({ onClose });

  fireEvent.click(screen.getByRole("button", { name: "Close the wizard" }));

  expect(onClose).toHaveBeenCalledTimes(1);
});

test("renders its children between the title and the close button", () => {
  const { container } = mount({ children: <nav aria-label="Steps">Format</nav> });

  const order = [...container.querySelectorAll("h2, nav, button")].map((node) => node.tagName);
  expect(order).toEqual(["H2", "NAV", "BUTTON"]);
  expect(screen.getByRole("navigation", { name: "Steps" }).textContent).toBe("Format");
});

test("the title and its subject are one group, beside the slot and the close", () => {
  const { container } = mount({
    children: <nav aria-label="Steps">Format</nav>,
    subject: "Tour du Mont Blanc",
  });

  const identity = container.querySelector(".mtya-fullscreen-header-identity");

  // The title and what the surface is about yield together, and nothing else is in their group:
  // a long name gives up its own room and never the close button's.
  expect(identity?.querySelector("h2")?.textContent).toBe("Export");
  expect(identity?.querySelector(".mtya-fullscreen-header-subject")).not.toBeNull();
  expect(identity?.contains(screen.getByRole("navigation", { name: "Steps" }))).toBe(false);
  expect(identity?.contains(screen.getByRole("button", { name: "Close the wizard" }))).toBe(false);
});

// A DOM environment applies no author stylesheet, so what the bar does with its room is read
// off the sheet's text, with its whitespace folded.
const SHEET = readFileSync(join(import.meta.dirname, "..", "..", "styles.css"), "utf8").replace(
  /\s+/g,
  " ",
);

/** ruleOf answers the declarations of the first rule `selector` opens in `sheet`. */
const ruleOf = (sheet: string, selector: string): string => {
  const from = sheet.indexOf(`${selector} {`);

  expect(from, `no rule opens with ${selector}`).toBeGreaterThan(-1);

  return sheet.slice(from + selector.length + 2, sheet.indexOf("}", from));
};

test("the subject is what yields: the title keeps its width and a long name is cut", () => {
  // The group takes the room the bar has left and may shrink below its content, which is what
  // lets the name inside it end in an ellipsis. A cap on the subject's own share would cut a
  // name the bar has room for.
  expect(ruleOf(SHEET, ".mtya-fullscreen-header-identity")).toContain("flex: 1;");
  expect(ruleOf(SHEET, ".mtya-fullscreen-header-identity")).toContain("min-width: 0;");
  expect(ruleOf(SHEET, ".mtya-fullscreen-header-title")).toContain("flex: none;");
  expect(ruleOf(SHEET, ".mtya-fullscreen-header-subject")).toContain("min-width: 0;");
  expect(ruleOf(SHEET, ".mtya-fullscreen-header-subject")).not.toContain("max-width: 30%");
});

test("in a narrow studio the subject stands under the title, with no dot between them", () => {
  expect(ruleOf(SHEET, ".mtya-fullscreen-header-identity")).toContain("flex-direction: column;");
  expect(ruleOf(SHEET, ".mtya-fullscreen-header-dot")).toContain("display: none;");

  // From Mantine's `sm` up the two share the bar's one line, parted by the dot. The condition
  // asks the studio's width, since a studio embedded in a page is narrower than the window.
  const from = SHEET.indexOf(
    "@container mtya-studio (width >= 48em) { .mtya-fullscreen-header-identity",
  );

  expect(from).toBeGreaterThan(-1);

  const wide = SHEET.slice(from, SHEET.indexOf("} }", from));

  expect(ruleOf(wide, ".mtya-fullscreen-header-identity")).toContain("flex-direction: row;");
  expect(ruleOf(wide, ".mtya-fullscreen-header-dot")).toContain("display: block;");
});
