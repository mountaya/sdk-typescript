import { Menu, Stack, Text, UnstyledButton } from "@mantine/core";
import { useId } from "@mantine/hooks";
import type { ReactNode } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** How tall the list grows before it scrolls. */
const LIST_MAX_HEIGHT = 320;

/**
 * The row's two lines give up their width to the row, so a long name ends in an ellipsis inside
 * the list rather than running under its edge. Hoisted so the object is a stable reference
 * across renders.
 */
const rowStyles = { itemLabel: { minWidth: 0 } } as const;

/** The list scrolls on its own once it is taller than {@link LIST_MAX_HEIGHT}. */
const listStyle = { overflowY: "auto" } as const;

/** RailSwitcherOption is one row of the list: something the rail can be opened on. */
export interface RailSwitcherOption<TValue extends string = string> {
  /** What the row says under its name, dimmed: what choosing it gives. */
  readonly description?: string | undefined;
  readonly id: TValue;
  /** The row's mark, at the size a row of a menu draws one. */
  readonly mark: ReactNode;
  readonly name: string;
}

/**
 * RailSwitcherProps carry what the rail is open on, the others it can be opened on, and
 * whether a move to another is held.
 */
interface RailSwitcherProps<TValue extends string> {
  /** The control's name, for what it does: "Switch waypoint". */
  readonly ariaLabel: string;
  /** The line under the control: where the open one stands, or why a move is held. */
  readonly caption: ReactNode;
  /** Whether a move to another is held. A held switcher opens nothing. */
  readonly held?: boolean | undefined;
  /** The heading of the list: what its rows are. */
  readonly listLabel: string;
  /**
   * How wide the list is: the control's own width, or a width in pixels for a list whose rows
   * say more than the control's line has room for.
   *
   * @default "target"
   */
  readonly listWidth?: number | "target" | undefined;
  /** The mark of what the rail is open on, at the size the control's own line draws one. */
  readonly mark: ReactNode;
  /** The name of what the rail is open on. */
  readonly name: string;
  readonly onSelect: (id: TValue) => void;
  readonly options: readonly RailSwitcherOption<TValue>[];
  /**
   * How words longer than their line are met, on the control and in a row's second line: cut
   * with an ellipsis, or wrapped onto as many lines as they need. Names a reader wrote are cut,
   * so the control and every row keep one height. The words of a fixed vocabulary wrap, so each
   * is read whole in every language.
   *
   * @default "truncate"
   */
  readonly overflow?: "truncate" | "wrap" | undefined;
  /** The id of what the rail is open on. */
  readonly value: TValue;
}

/**
 * RailSwitcher heads a rail of sections: what the sections under it are about, and the way to
 * another one.
 *
 * **It is the organization switcher of the account pages, for whatever a surface is open
 * on.** That rail opens on the thing its pages are about and lets a reader change it without
 * leaving; this one opens on the thing whose sections are listed under it, a waypoint in its
 * editor or the element an embed is made of. One compact line, so the sections keep the rail,
 * with the whole list one press away.
 *
 * Each row states what choosing it gives, under its name, so the list reads without opening
 * one. The open row is marked as the current one and choosing it changes nothing.
 *
 * **A refusal states itself where the refused control is.** While a move is held the control
 * opens nothing, and the caption under it is where its surface says why.
 *
 * A list that holds one row has nowhere to move to, and the line is then no button.
 */
export const RailSwitcher = <TValue extends string>({
  ariaLabel,
  caption,
  held = false,
  listLabel,
  listWidth = "target",
  mark,
  name,
  onSelect,
  options,
  overflow = "truncate",
  value,
}: RailSwitcherProps<TValue>) => {
  const nameId = useId();
  const captionId = useId();
  const wraps = overflow === "wrap";

  const line = (
    <>
      {mark}
      <span className="mtya-rail-switcher-name" id={nameId}>
        {name}
      </span>
    </>
  );

  return (
    <Stack gap="xxs">
      {options.length > 1 ? (
        <Menu disabled={held} position="bottom-start" width={listWidth}>
          <Menu.Target>
            {/* Named for what it does, as the organization switcher is, and described by what
                it is open on and what stands under it. */}
            <UnstyledButton
              aria-describedby={`${nameId} ${captionId}`}
              aria-label={ariaLabel}
              className="mtya-rail-switcher"
              disabled={held}
              mod={{ wraps }}
            >
              {line}
              <span className="mtya-rail-switcher-end">
                <Glyph name="chevron-down" size={iconSizes.sm} />
              </span>
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown mah={LIST_MAX_HEIGHT} style={listStyle}>
            <Menu.Label>{listLabel}</Menu.Label>
            {options.map((option) => {
              const current = option.id === value;

              return (
                <Menu.Item
                  aria-current={current ? "true" : undefined}
                  fz="xs"
                  key={option.id}
                  leftSection={option.mark}
                  onClick={() => {
                    if (!current) {
                      onSelect(option.id);
                    }
                  }}
                  rightSection={current ? <Glyph name="check" size={iconSizes.sm} /> : null}
                  styles={rowStyles}
                >
                  {/* The name at the size every item of the studio's menus is written in, and
                      what choosing the row gives under it, dimmed. */}
                  <Text inherit truncate>
                    {option.name}
                  </Text>
                  {option.description === undefined ? null : (
                    <Text c="dimmed" inherit truncate={!wraps}>
                      {option.description}
                    </Text>
                  )}
                </Menu.Item>
              );
            })}
          </Menu.Dropdown>
        </Menu>
      ) : (
        <div className="mtya-rail-switcher" data-wraps={wraps || undefined}>
          {line}
        </div>
      )}

      <Text c="dimmed" id={captionId} px="xxs" size="xs">
        {caption}
      </Text>
    </Stack>
  );
};
