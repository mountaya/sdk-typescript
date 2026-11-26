import { Box, rem } from "@mantine/core";
import type { ReactNode } from "react";

import { cx } from "@mountaya/elements-react";

import { SectionTabs } from "../../sections/components/SectionTabs.js";

/** How wide a wizard's rail is where it stands in a column, in pixels. */
const WIZARD_RAIL_WIDTH = 240;

/**
 * How wide a wizard's open section is where it stands beside the stage, in pixels.
 *
 * A step wider than the studio's sidenav, and that is a legibility figure: a section lays three
 * picker cards on a row, and at the sidenav's width the third card's name is cut where the
 * section scrolls and its scrollbar takes its share of the column.
 */
const WIZARD_PANEL_WIDTH = 380;

/**
 * layoutVars publishes the two widths the stylesheet's container query lays the columns out
 * at: the rail's and the open section's. Hoisted so the object is a stable reference across
 * renders.
 */
const layoutVars = {
  "--mtya-section-rail-width": rem(WIZARD_RAIL_WIDTH),
  "--mtya-wizard-panel-width": rem(WIZARD_PANEL_WIDTH),
};

/**
 * WizardLayoutProps carry the full-screen wizard's loaded-body slots and the sections it is
 * laid out in.
 */
interface WizardLayoutProps<TSection extends string> {
  /** The stage: the live preview of what the open section changes. */
  readonly children: ReactNode;
  /**
   * A class of the wizard's own on the layout, beside `.mtya-wizard-layout`, which every wizard
   * shares: what a stylesheet names to reach one wizard's rail, sections and stage and no other's.
   */
  readonly className?: string | undefined;
  readonly footer?: ReactNode;
  readonly header: ReactNode;
  /** The base id the sections' tabs and their panels are named under. */
  readonly id: string;
  readonly onChange: (section: TSection) => void;
  /** The open section's panel, among the panels of every section the wizard holds. */
  readonly panel: ReactNode;
  /** What the rail holds: what the wizard is open on, where it says so, and the list. */
  readonly rail: ReactNode;
  /**
   * How the open section stands: beside the stage, or as a page of its own that takes the
   * stage's room as well. The stage stays mounted under a page, so a preview is not built
   * again when a reader comes back to it.
   *
   * @default "split"
   */
  readonly sectionLayout?: "page" | "split" | undefined;
  /** The wizard's sections, in the order its list draws them. */
  readonly sections: readonly TSection[];
  /** The stage's accessible name, which makes it a landmark a reader can move to. */
  readonly stageAriaLabel: string;
  /** The open section. */
  readonly value: TSection;
}

/**
 * WizardLayout is the loaded-body skeleton shared by the full-screen studio wizards: a
 * header, then the wizard's sections, then an optional footer.
 *
 * **It is laid out as the account and organization pages are**, so a reader who has changed
 * a setting already knows where everything is. A rail down the leading side lists the
 * wizard's sections, under what the wizard is open on where it has more than one thing to be
 * open on. The open section stands beside it, in a column of its own. The stage takes the room
 * that is left and shows, live, what the section changes.
 *
 * The sections are a vertical tablist and not links (`SectionTabs`): a row swaps what one
 * surface shows. A section whose content is a page of its own, a set of instructions with
 * code in it, takes the stage's room too.
 *
 * In a studio narrower than the medium breakpoint the three stack: the stage on top, the
 * rail across the page under it with its sections side by side, and the open section in the
 * room that is left. The breakpoint reads the studio's width rather than the window's
 * (`.mtya-wizard-layout` in the stylesheet), since a studio embedded in a page is narrower
 * than the window. The layout holds no state (every slot is passed in), so a wizard supplies
 * its own header, rail, panels, stage and footer.
 */
export const WizardLayout = <TSection extends string>({
  children,
  className,
  footer,
  header,
  id,
  onChange,
  panel,
  rail,
  sectionLayout = "split",
  sections,
  stageAriaLabel,
  value,
}: WizardLayoutProps<TSection>) => (
  <>
    {header}

    <SectionTabs
      className="mtya-wizard-sections"
      id={id}
      onChange={onChange}
      sections={sections}
      value={value}
    >
      <Box
        __vars={layoutVars}
        className={cx("mtya-wizard-layout", className)}
        data-page={sectionLayout === "page" || undefined}
      >
        <Box className="mtya-section-rail mtya-wizard-rail">{rail}</Box>

        <Box className="mtya-wizard-panel">{panel}</Box>

        <Box aria-label={stageAriaLabel} className="mtya-wizard-stage" role="region">
          {children}
        </Box>
      </Box>
    </SectionTabs>

    {footer}
  </>
);
