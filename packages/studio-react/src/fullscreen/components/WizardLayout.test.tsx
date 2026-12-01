// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MantineProvider, rem, Tabs } from "@mantine/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { SectionNav, type SectionNavEntry } from "../../sections/components/SectionTabs.js";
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

/** The sections of the wizard under test, in the order its list draws them. */
const SECTIONS = ["format", "camera", "code"] as const;
type Section = (typeof SECTIONS)[number];

const entries: readonly SectionNavEntry<Section>[] = [
  { glyph: "frame-widescreen", id: "format", label: "Format" },
  { glyph: "action-capture-view", id: "camera", label: "Camera" },
  { glyph: "action-copy", id: "code", label: "Code" },
];

interface RenderOptions {
  readonly footer?: boolean;
  readonly onChange?: (section: Section) => void;
  readonly sectionLayout?: "page" | "split";
  readonly value?: Section;
}

const renderLayout = ({
  footer = false,
  onChange = vi.fn(),
  sectionLayout,
  value = "format",
}: RenderOptions = {}) =>
  render(
    <MantineProvider>
      <WizardLayout
        footer={footer ? <div data-testid="footer-slot">footer</div> : undefined}
        header={<div data-testid="header-slot">header</div>}
        id="wizard"
        onChange={onChange}
        panel={SECTIONS.map((section) => (
          <Tabs.Panel key={section} value={section}>
            <p>{`${section} fields`}</p>
          </Tabs.Panel>
        ))}
        rail={
          <SectionNav ariaLabel="Wizard sections" entries={entries} id="wizard" value={value} />
        }
        sectionLayout={sectionLayout}
        sections={SECTIONS}
        stageAriaLabel="Preview"
        value={value}
      >
        <div data-testid="stage-slot">stage</div>
      </WizardLayout>
    </MantineProvider>,
  );

/** The layout's own box, which holds the rail, the open section and the stage. */
const layoutOf = (container: HTMLElement): HTMLElement => {
  const layout = container.querySelector<HTMLElement>(".mtya-wizard-layout");
  if (layout === null) {
    throw new Error("expected the wizard to draw its layout");
  }

  return layout;
};

test("the header stands over the sections, and the footer under them where there is one", () => {
  const { container } = renderLayout({ footer: true });

  const header = screen.getByTestId("header-slot");
  const footer = screen.getByTestId("footer-slot");
  const layout = layoutOf(container);

  // Document order is reading order: the header, then the wizard's sections, then the footer.
  expect(header.compareDocumentPosition(layout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(layout.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("the footer slot renders only when supplied", () => {
  renderLayout({ footer: false });

  expect(screen.queryByTestId("footer-slot")).toBeNull();
});

test("the layout holds the rail, then the open section, then the stage", () => {
  const { container } = renderLayout();

  const [rail, panel, stage] = [...layoutOf(container).children];

  // The order a reader meets them in, whatever the stylesheet lays them out as: the list of
  // sections, the fields of the open one, and what they change.
  expect(rail?.classList.contains("mtya-wizard-rail")).toBe(true);
  expect(rail?.classList.contains("mtya-section-rail")).toBe(true);
  expect(panel?.classList.contains("mtya-wizard-panel")).toBe(true);
  expect(stage?.classList.contains("mtya-wizard-stage")).toBe(true);
  expect(
    within(rail as HTMLElement).getByRole("tablist", { name: "Wizard sections" }),
  ).toBeTruthy();
  expect(within(panel as HTMLElement).getByText("format fields")).toBeTruthy();
  expect(within(stage as HTMLElement).getByTestId("stage-slot")).toBeTruthy();
});

test("the stage is a landmark a reader moves to by its name", () => {
  renderLayout();

  const stage = screen.getByRole("region", { name: "Preview" });

  expect(stage.querySelector("[data-testid='stage-slot']")).not.toBeNull();
});

test("a row of the rail opens its section through the layout's own tabs", () => {
  const onChange = vi.fn();
  renderLayout({ onChange });

  fireEvent.click(screen.getByRole("tab", { name: "Camera" }));

  expect(onChange).toHaveBeenCalledExactlyOnceWith("camera");
});

test("the open section's panel is the one drawn, named by its row", () => {
  renderLayout({ value: "camera" });

  expect(screen.getByRole("tabpanel", { name: "Camera" })).toBeTruthy();
  expect(screen.getByText("camera fields")).toBeTruthy();
  expect(screen.queryByText("format fields")).toBeNull();
});

test("a section stands beside the stage unless it is a page of its own", () => {
  const { container } = renderLayout();

  expect(layoutOf(container).hasAttribute("data-page")).toBe(false);

  cleanup();

  expect(
    layoutOf(renderLayout({ sectionLayout: "split" }).container).hasAttribute("data-page"),
  ).toBe(false);
});

test("a section that is a page takes the stage's room, and the stage stays mounted under it", () => {
  const { container } = renderLayout({ sectionLayout: "page", value: "code" });

  expect(layoutOf(container).hasAttribute("data-page")).toBe(true);
  // Hidden by the stylesheet and never unmounted: a preview is not built again when a reader
  // comes back to it.
  expect(screen.getByTestId("stage-slot")).toBeTruthy();
});

test("the layout publishes the two widths its columns are laid out at", () => {
  const { container } = renderLayout();
  const layout = layoutOf(container);

  // In the rem Mantine writes a numeric width in, so both follow the reader's font size.
  expect(layout.style.getPropertyValue("--mtya-section-rail-width")).toBe(rem(240));
  expect(layout.style.getPropertyValue("--mtya-wizard-panel-width")).toBe(rem(380));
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

/** ruleOf answers the declarations of the first rule `selector` opens in `sheet`. */
const ruleOf = (sheet: string, selector: string): string => {
  const from = sheet.indexOf(`${selector} {`);

  expect(from, `no rule opens with ${selector}`).toBeGreaterThan(-1);

  return sheet.slice(from + selector.length + 2, sheet.indexOf("}", from));
};

test("in a narrow studio the three stack: the stage, the rail under it, then the open section", () => {
  const narrow = ruleOf(SHEET, ".mtya-wizard-layout");

  expect(narrow).toContain('grid-template-areas: "stage" "rail" "panel";');
  expect(narrow).toContain("grid-template-columns: minmax(0, 1fr);");
  // The open section takes the room that is left, and scrolls on its own inside it.
  expect(narrow).toContain("grid-template-rows: auto auto minmax(0, 1fr);");
  expect(ruleOf(SHEET, ".mtya-wizard-panel")).toContain("overflow-y: auto;");
  // The stage keeps a share of the dialog's height, so the preview is neither crushed by a
  // long section nor allowed to push the section off the screen.
  expect(ruleOf(SHEET, ".mtya-wizard-stage")).toContain("height: 40cqh;");
});

test("from md up the three stand side by side: the rail, the open section, the stage", () => {
  const wide = underCondition(FROM_MD);

  expect(ruleOf(wide, ".mtya-wizard-layout")).toContain('grid-template-areas: "rail panel stage";');
  expect(ruleOf(wide, ".mtya-wizard-layout")).toContain(
    "grid-template-columns: var(--mtya-section-rail-width) var(--mtya-wizard-panel-width) minmax(0, 1fr);",
  );
  // The stage takes the row's height there, in place of its narrow share.
  expect(ruleOf(wide, ".mtya-wizard-stage")).toContain("height: auto;");
});

test("a page section is laid out without the stage, at every width", () => {
  expect(ruleOf(SHEET, ".mtya-wizard-layout[data-page]")).toContain(
    'grid-template-areas: "rail" "panel";',
  );
  expect(ruleOf(SHEET, ".mtya-wizard-layout[data-page] .mtya-wizard-stage")).toContain(
    "display: none;",
  );

  const wide = underCondition(FROM_MD);

  expect(ruleOf(wide, ".mtya-wizard-layout[data-page]")).toContain(
    'grid-template-areas: "rail panel";',
  );
  expect(ruleOf(wide, ".mtya-wizard-layout[data-page]")).toContain(
    "grid-template-columns: var(--mtya-section-rail-width) minmax(0, 1fr);",
  );
});

test("the tabs' own root draws no box, so the layout is the shell's column child", () => {
  expect(ruleOf(SHEET, ".mtya-wizard-sections")).toContain("display: contents;");
  expect(ruleOf(SHEET, ".mtya-wizard-layout")).toContain("flex: 1;");
});
