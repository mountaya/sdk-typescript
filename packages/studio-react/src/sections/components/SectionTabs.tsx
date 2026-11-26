import { Tabs } from "@mantine/core";
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";

import type { UiGlyph } from "@mountaya/elements/icons";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * The parts of the tabs the stylesheet names. A tab is drawn as a row of the navigation of the
 * account and organization pages, so Mantine's own tab styles are dropped whole (`unstyled`)
 * and these classes are the only look the parts have. Hoisted so the object is a stable
 * reference across renders.
 */
const sectionTabsClassNames = {
  tab: "mtya-section-nav-item",
  tabLabel: "mtya-section-nav-label",
} as const;

/**
 * sectionTabId is the id of a section's tab, and sectionPanelId the id of its panel, under the
 * base id their tabs were given. They are Mantine's own derivations, restated for a surface that
 * draws a panel of its own and has to name the tab that labels it.
 */
export const sectionTabId = (baseId: string, section: string): string => `${baseId}-tab-${section}`;

export const sectionPanelId = (baseId: string, section: string): string =>
  `${baseId}-panel-${section}`;

/** SectionTabsProps carry the open section, its setter, and the parts laid out inside. */
interface SectionTabsProps<TSection extends string> {
  readonly children: ReactNode;
  /** The layout class of the surface: where the list and the panels stand. */
  readonly className: string;
  /**
   * The base id the tabs and their panels are named under, which a surface that draws its own
   * panels reads through {@link sectionTabId} and {@link sectionPanelId}.
   */
  readonly id: string;
  readonly onChange: (section: TSection) => void;
  /** The sections a row may open, in the order the list draws them. */
  readonly sections: readonly TSection[];
  readonly value: TSection;
}

/**
 * SectionTabs is the root a surface lays its sections out under: the sections listed down one
 * side, the open one beside them.
 *
 * **Tabs, and not links.** The navigation this layout borrows its look from leads to pages, so
 * its rows are anchors. Here a row swaps what one surface shows, which is what a tab is: one
 * stop in the tab order, the arrow keys to move between sections, and each panel named by the
 * row that opens it.
 *
 * Only the open section is mounted. A panel that holds a state worth keeping across a move to
 * another section says so itself (`keepMounted` on its `Tabs.Panel`), and is then hidden
 * rather than suspended, so what it subscribed to stays subscribed.
 */
export const SectionTabs = <TSection extends string>({
  children,
  className,
  id,
  onChange,
  sections,
  value,
}: SectionTabsProps<TSection>) => (
  <Tabs
    className={className}
    classNames={sectionTabsClassNames}
    id={id}
    keepMounted={false}
    keepMountedMode="display-none"
    onChange={(next) => {
      // A tab's value is a section's id. One the sections do not hold opens the first.
      const open = sections.find((section) => section === next) ?? sections[0];
      if (open !== undefined) {
        onChange(open);
      }
    }}
    orientation="vertical"
    unstyled
    value={value}
  >
    {children}
  </Tabs>
);

/**
 * SectionNavStatus is what stands at the end of a row: a figure of what the section holds, or
 * the mark of something in it to attend to. Its `description` is what a reader who cannot see
 * the mark is told after the row's name.
 */
type SectionNavStatus =
  | { readonly description: string; readonly kind: "attention" }
  | { readonly count: number; readonly description: string; readonly kind: "count" };

/** SectionNavEntry is one row of the list: a section, and what stands at its end. */
export interface SectionNavEntry<TSection extends string = string> {
  /** Whether the row is held: it is listed, and opens nothing. */
  readonly disabled?: boolean | undefined;
  readonly glyph: UiGlyph;
  readonly id: TSection;
  readonly label: string;
  /** What stands at the row's end. Left out, the row ends on its name. */
  readonly status?: SectionNavStatus | undefined;
}

/** SectionNavProps carry the rows to list and the base id their tabs are named under. */
interface SectionNavProps<TSection extends string> {
  /** The list's accessible name: what these sections are sections of. */
  readonly ariaLabel: string;
  /**
   * The id of a panel this surface draws itself for each section, so a row names the panel it
   * opens. Left out where the panels are Mantine's own, which the rows name by themselves.
   */
  readonly controls?: ((section: TSection) => string) | undefined;
  readonly entries: readonly SectionNavEntry<TSection>[];
  /** The base id given to {@link SectionTabs}. */
  readonly id: string;
  /** The open section, which the list keeps in view where it scrolls sideways. */
  readonly value: TSection;
}

/**
 * stepToSibling moves to the tab before or after the one a key was pressed on, and opens it.
 *
 * The list stands in a column, where the arrow keys that move through it are up and down. In a
 * narrow studio a surface lays the same list across its rail, where left and right are the
 * keys a reader reaches for, so the row answers those too. A held row is stepped over.
 */
const stepToSibling = (event: KeyboardEvent<HTMLButtonElement>): void => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
    return;
  }

  const tabs = [
    ...(event.currentTarget
      .closest('[role="tablist"]')
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)') ?? []),
  ];
  const next =
    tabs[
      (tabs.indexOf(event.currentTarget) + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) %
        tabs.length
    ];
  if (next === undefined) {
    return;
  }

  event.preventDefault();
  next.focus();
  next.click();
};

/**
 * SectionNav lists a surface's sections as the rows of a navigation rail: a glyph, the
 * section's name, and what stands at its end.
 *
 * **The end of a row says what the section holds.** A figure counts what the section records,
 * so the sections still empty read at a glance, and a warning takes its place while something
 * in the section is to attend to, which is what says WHERE the field that withholds an action
 * stands. Both are the row's description and not its name: a reader moving by name meets
 * "Contact", and is told the rest after it.
 *
 * It renders inside {@link SectionTabs}.
 */
export const SectionNav = <TSection extends string>({
  ariaLabel,
  controls,
  entries,
  id,
  value,
}: SectionNavProps<TSection>) => {
  const listRef = useRef<HTMLDivElement>(null);

  // The open row is kept in view where the list scrolls sideways. Nothing moves where it does
  // not scroll, and an environment that lays nothing out has no method to call.
  useEffect(() => {
    const open = listRef.current?.querySelector(`#${CSS.escape(sectionTabId(id, value))}`);
    if (open !== null && open !== undefined && typeof open.scrollIntoView === "function") {
      open.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [id, value]);

  return (
    <Tabs.List aria-label={ariaLabel} className="mtya-section-nav" ref={listRef}>
      {entries.map((entry) => {
        const { status } = entry;
        const statusId = `${id}-status-${entry.id}`;

        return (
          <Tabs.Tab
            {...(controls === undefined ? {} : { "aria-controls": controls(entry.id) })}
            {...(status === undefined ? {} : { "aria-describedby": statusId })}
            disabled={entry.disabled}
            key={entry.id}
            leftSection={
              <span className="mtya-section-nav-glyph">
                <Glyph name={entry.glyph} size={iconSizes.sm} />
              </span>
            }
            onKeyDown={stepToSibling}
            rightSection={
              status === undefined ? null : (
                <span className="mtya-section-nav-end">
                  {status.kind === "attention" ? (
                    <span aria-hidden className="mtya-section-nav-attention">
                      <Glyph name="warning" size={iconSizes.sm} />
                    </span>
                  ) : (
                    <span aria-hidden className="mtya-section-nav-count">
                      {status.count}
                    </span>
                  )}
                  {/* The row's description, read after its name. Hidden from the name a row is
                      found by, which stays the section's alone. */}
                  <span hidden id={statusId}>
                    {status.description}
                  </span>
                </span>
              )
            }
            value={entry.id}
          >
            {entry.label}
          </Tabs.Tab>
        );
      })}
    </Tabs.List>
  );
};
