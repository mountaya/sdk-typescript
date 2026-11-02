// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MantineProvider, rem } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { STUDIO_NAVBAR_WIDTH } from "../../rules/sizing.js";
import { WizardLayout } from "./WizardLayout.js";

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

interface RenderOptions {
  footer?: boolean;
  railAriaLabel?: string;
}

const renderLayout = ({ footer, railAriaLabel }: RenderOptions = {}) =>
  render(
    <MantineProvider>
      <WizardLayout
        footer={footer ? <div data-testid="footer-slot">footer</div> : undefined}
        header={<div data-testid="header-slot">header</div>}
        rail={<div data-testid="rail-slot">rail</div>}
        railAriaLabel={railAriaLabel}
      >
        <div data-testid="stage-slot">stage</div>
      </WizardLayout>
    </MantineProvider>,
  );

test("renders the header, rail, and stage slots", () => {
  renderLayout();

  expect(screen.getByTestId("header-slot")).toBeTruthy();
  expect(screen.getByTestId("rail-slot")).toBeTruthy();
  expect(screen.getByTestId("stage-slot")).toBeTruthy();
});

test("a railAriaLabel names the rail as a landmark region", () => {
  renderLayout({ railAriaLabel: "Format settings" });

  // The rail Box becomes a labelled region only when a railAriaLabel is given, so a
  // wizard whose rail needs a landmark gets one addressable by its accessible name.
  const region = screen.getByRole("region", { name: "Format settings" });
  expect(region).toBeTruthy();
  expect(region.querySelector("[data-testid='rail-slot']")).toBeTruthy();
});

test("the rail renders without a region role when no railAriaLabel is given", () => {
  renderLayout();

  // With no label the rail carries no role, so it adds no anonymous landmark; its
  // own sections label themselves instead.
  expect(screen.queryByRole("region")).toBeNull();
  expect(screen.getByTestId("rail-slot")).toBeTruthy();
});

// The breakpoint lives in the package's stylesheet, as a container query on the studio: a
// wizard fills the studio, and a studio embedded in a page is narrower than the window, so a
// media query would lay the wizard out for a width it does not have. A DOM environment applies
// no author stylesheet, so the rules are read off the sheet's text, with its whitespace folded.
const SHEET = readFileSync(join(import.meta.dirname, "..", "..", "styles.css"), "utf8").replace(
  /\s+/g,
  " ",
);

/** The wide state's condition: a studio of Mantine's `md` width and up. */
const FROM_MD = "@container mtya-studio (width >= 62em)";

/** underCondition joins the bodies of every block the sheet opens with `prelude`. */
const underCondition = (prelude: string): string => {
  const bodies: string[] = [];
  let from = SHEET.indexOf(`${prelude} {`);

  while (from !== -1) {
    const open = SHEET.indexOf("{", from);
    let depth = 1;
    let close = open + 1;
    while (depth > 0 && close < SHEET.length) {
      if (SHEET[close] === "{") {
        depth += 1;
      } else if (SHEET[close] === "}") {
        depth -= 1;
      }
      close += 1;
    }
    bodies.push(SHEET.slice(open + 1, close - 1));
    from = SHEET.indexOf(`${prelude} {`, close);
  }

  expect(bodies.length, `no block opens with ${prelude}`).toBeGreaterThan(0);

  return bodies.join(" ");
};

test("the rail is sized to the studio sidenav width in a studio of md width and up", () => {
  renderLayout({ railAriaLabel: "Format settings" });

  // The rail width is the shared STUDIO_NAVBAR_WIDTH so the wizard rail lines up with the app
  // sidenav. The rail publishes it as a custom property, in the rem Mantine writes a numeric
  // width in, and the sheet applies it from the md breakpoint up; in a narrower studio the rail
  // spans the full stacked column width.
  const region = screen.getByRole("region", { name: "Format settings" });

  expect(region.classList.contains("mtya-wizard-rail")).toBe(true);
  expect(region.style.getPropertyValue("--mtya-wizard-rail-width")).toBe(rem(STUDIO_NAVBAR_WIDTH));
  expect(SHEET).toContain(".mtya-wizard-rail { width: 100%; }");
  expect(underCondition(FROM_MD)).toContain(
    ".mtya-wizard-rail { width: var(--mtya-wizard-rail-width); }",
  );
});

test("the main row stacks reversed in a narrow studio and sits side-by-side from md up", () => {
  renderLayout({ railAriaLabel: "Format settings" });

  // The rail and stage share the row: it stacks as a reversed column in a narrow studio (stage
  // on top of the rail) and becomes a row from the medium breakpoint up (rail beside the stage).
  const region = screen.getByRole("region", { name: "Format settings" });
  const row = region.parentElement;
  if (!row) {
    throw new Error("expected the rail to sit inside the row");
  }

  expect(row.classList.contains("mtya-wizard-row")).toBe(true);
  expect(SHEET).toContain(".mtya-wizard-row { flex-direction: column-reverse; }");
  expect(underCondition(FROM_MD)).toContain(".mtya-wizard-row { flex-direction: row; }");
});

test("the footer slot renders only when supplied", () => {
  renderLayout({ footer: false });
  expect(screen.queryByTestId("footer-slot")).toBeNull();

  cleanup();

  renderLayout({ footer: true });
  expect(screen.getByTestId("footer-slot")).toBeTruthy();
});
