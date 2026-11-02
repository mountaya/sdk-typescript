import { Group, MantineThemeProvider, Paper, ScrollArea, Text, Tooltip } from "@mantine/core";
import { useClickOutside } from "@mantine/hooks";
import { type CSSProperties, type ReactNode, useEffect, useId, useRef } from "react";

import type { ElementStyle } from "@mountaya/elements-react";
import { cx } from "@mountaya/elements-react";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useEscapeKey } from "../../headless/hooks/useEscapeKey.js";
import { useStudioDensity } from "../../headless/providers/studio.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { densityThemes } from "../../theme/rules/density.js";

/**
 * PORTAL_POPUP_SELECTOR matches any Mantine-rendered popup portalled under `document.body`
 * and spawned FROM a control inside the overlay: a Select dropdown, a Popover, a Menu, a
 * Tooltip, or anything advertising itself as a listbox or a dialog.
 *
 * A click on one of these is the user driving the overlay's own content, so the outside-click
 * handler has to treat it as inside. Without this, opening a select inside a panel and picking
 * an option dismisses the panel underneath it.
 */
const PORTAL_POPUP_SELECTOR = [
  ".mantine-Combobox-dropdown",
  ".mantine-Popover-dropdown",
  ".mantine-Menu-dropdown",
  ".mantine-Tooltip-tooltip",
  "[role='listbox']",
  "[role='dialog']",
].join(", ");

/**
 * EXPANDED_CONTROL_SELECTOR matches a control that holds a popup open: a picker with its list
 * down, a menu's trigger, a popover's. An Escape pressed while the overlay holds one is that
 * popup's dismissal where the popup takes it, and the overlay takes the next.
 *
 * The control states the popup as well as the expansion (`aria-haspopup`, with any value but
 * `false`). A disclosure is not matched: an accordion's control or a section's toggle states
 * `aria-expanded` for as long as its section is open, holds no popup, and Escape collapses
 * nothing there, so the key stays the overlay's.
 */
const EXPANDED_CONTROL_SELECTOR =
  "[aria-expanded='true'][aria-haspopup]:not([aria-haspopup='false'])";

/**
 * lockGlyphStyle tints the lock warning-orange, hoisted so the object is one reference.
 *
 * The glyph is the tooltip's own target, with no wrapping span: a `<Glyph>` publishing a
 * closed prop list leaves a Tooltip around one attached to nothing and never opening, and
 * this one forwards its ref and its DOM props.
 *
 * A custom property rather than a literal, so it follows a consumer's own warning colour: the
 * glyph says "something is holding this", and which orange that is belongs to their theme.
 */
const lockGlyphStyle: CSSProperties = { color: "var(--mantine-color-orange-filled)" };

/** FloatingOverlayProps are a floating panel's title, body, trigger and dismissal. */
interface FloatingOverlayProps {
  readonly children: ReactNode;
  readonly className?: string | undefined;
  /**
   * The trigger control that opened this overlay, excluded from the outside click.
   *
   * A click on it would otherwise race: the outside-click fires close, then the button's own
   * click fires toggle and re-opens. The overlay dismisses only on a click landing strictly
   * outside both itself and these.
   */
  readonly ignoredOutsideRefs?: (HTMLElement | null)[] | undefined;
  /**
   * The resolved sentence for why the panel is inert while a run drives, shown beside the
   * title. A panel that explains its own locks section by section passes nothing and keeps its
   * indicators; the lock applies either way.
   */
  readonly lockHint?: string | undefined;
  readonly onClose: () => void;
  readonly style?: ElementStyle | undefined;
  readonly title: string;
}

/**
 * FloatingOverlay is the shell a floating studio panel renders inside: a bordered card with a
 * title row and a scrolling body.
 *
 * It is a small card anchored under a control stack rather than a full-height drawer, so it
 * overlays the map without claiming an edge, and it carries no close button: its trigger
 * control toggles it, and an outside click or Escape dismisses it. A press counts wherever it
 * lands, on a control's glyph as on its padding. An Escape a popup inside the overlay takes
 * closes that popup alone: one key is one dismissal. One the popup does not take, pressed on
 * the target of a popover that hears the key on its dropdown alone, closes the overlay. A
 * disclosure that stands expanded holds no popup, and the key closes the overlay. A key that
 * closes it with focus inside hands focus back to the trigger, the first of
 * `ignoredOutsideRefs` still in the document. The card is a group named by its title.
 *
 * **The body scrolls inside the shell rather than growing it.** A caller caps the anchor box
 * on a short viewport; the title stays put and the content scrolls under it, so every section
 * of a long panel stays reachable without the card spilling past the bottom edge.
 *
 * **The shell owns the density and the run lock for everything it hosts**, through one nested
 * theme provider. That is what stops each panel restating a size, a tooltip direction, or a
 * `disabled` per control, and what makes any control a panel holds inherit both.
 */
export const FloatingOverlay = ({
  children,
  className,
  ignoredOutsideRefs,
  lockHint,
  onClose,
  style,
  title,
}: FloatingOverlayProps) => {
  const locked = useAgentDriving();
  const tier = densityThemes[useStudioDensity()];
  // The title names the panel, which is a group of controls to a reader who tabs into it.
  const titleId = useId();

  // The outside-click handler reads the latest onClose and refs at event time through a ref,
  // so a parent re-render never tears the listener down: closing the overlay mid-teardown
  // would leak a stale handler across remounts.
  const guardRef = useRef({ ignoredOutsideRefs, onClose });
  guardRef.current = { ignoredOutsideRefs, onClose };

  // useClickOutside owns the contains-check against the ref it returns. On a pointerdown
  // landing outside, the two remaining "inside" cases are re-checked before closing: the
  // caller's trigger control, and any portal spawned from a control within. "pointerdown"
  // keeps the dismiss firing on press, ahead of the trigger's own click.
  //
  // Both are read along the press's composed path rather than from its target: inside a shadow
  // root the document sees the root's host as the target of every press. Any node on the path
  // counts, so a press on a control's glyph, an SVG node, is a press on the control.
  const overlayRef = useClickOutside<HTMLDivElement>(
    (event) => {
      const path = event.composedPath();
      const { ignoredOutsideRefs: ignored, onClose: handler } = guardRef.current;
      if (ignored?.some((node) => node !== null && path.includes(node))) {
        return;
      }

      if (path.some((node) => node instanceof Element && node.matches(PORTAL_POPUP_SELECTOR))) {
        return;
      }

      handler();
    },
    ["pointerdown"],
  );

  // A key that closes the overlay while focus is inside it hands focus back to the trigger, the
  // first of the ignored refs still in the document: the overlay unmounts as it closes, and focus
  // left inside it would fall to the page.
  const closeByKey = (): void => {
    const overlay = overlayRef.current;
    // The document, or the shadow root the overlay is drawn in: each answers its own focus.
    const root = overlay?.getRootNode();
    const active = root !== undefined && "activeElement" in root ? root.activeElement : null;
    const focusInside = active instanceof Element && overlay?.contains(active) === true;
    const { ignoredOutsideRefs: ignored, onClose: handler } = guardRef.current;

    handler();

    if (focusInside) {
      ignored?.find((node) => node?.isConnected === true)?.focus();
    }
  };

  // An Escape pressed while a control inside the overlay holds a popup open is that popup's,
  // where the popup takes it. The popup closes as its own handler hears the key, ahead of the
  // window's listener below, so what stood open is read on the way down, in the capture phase,
  // and the control that held it is remembered beside the event that found it.
  const popupEscape = useRef<{ control: Element; event: KeyboardEvent } | null>(null);
  useEffect(() => {
    const onKeyDownCapture = (event: KeyboardEvent): void => {
      const control = overlayRef.current?.querySelector(EXPANDED_CONTROL_SELECTOR) ?? null;
      popupEscape.current = event.key === "Escape" && control !== null ? { control, event } : null;
    };

    window.addEventListener("keydown", onKeyDownCapture, true);

    return () => {
      window.removeEventListener("keydown", onKeyDownCapture, true);
    };
  }, [overlayRef]);

  // Escape dismisses for keyboard users: with no close button, the only other keyboard exit is
  // shift-tabbing back to the trigger.
  useEscapeKey((event) => {
    const held = popupEscape.current;
    popupEscape.current = null;
    if (held === null || held.event !== event) {
      closeByKey();

      return;
    }

    // Whether the popup took the key is read once it has answered. A popup that hears Escape on
    // its dropdown alone leaves a key pressed on its target untaken: the control still stands
    // expanded, the key dismissed nothing, and it is the overlay's.
    queueMicrotask(() => {
      if (held.control.isConnected && held.control.matches(EXPANDED_CONTROL_SELECTOR)) {
        closeByKey();
      }
    });
  });

  // The provider wraps the title row as well as the body, because the lock glyph beside the
  // title carries a tooltip and the theme owns its direction. It is mounted unconditionally so
  // the lock flip swaps a theme rather than remounting the subtree.
  return (
    // `-studio-` infix, not decoration: `@mountaya/elements-react` publishes a `.mtya-panel` of
    // its own for the panels IT draws, and this stylesheet bundles that one. Sharing the name
    // would dress this Paper in that panel's whole skin: a 12px gap between the title and the
    // body, and an `overflow-y: auto` that makes the shell a second scroll container around the
    // ScrollArea already inside it. The radius is explicit for the same reason, since that rule
    // would otherwise supply it, and md is what the controls and the search bar beside it wear.
    <Paper
      aria-labelledby={titleId}
      className={cx("mtya-studio-panel", className)}
      p="sm"
      radius="md"
      ref={overlayRef}
      role="group"
      shadow="md"
      style={style}
      withBorder
    >
      <MantineThemeProvider theme={locked ? tier.lockedPanel : tier.panel}>
        <Group gap="xxs" mb="xs">
          <Text fw="bold" id={titleId}>
            {title}
          </Text>
          {locked && lockHint !== undefined ? (
            <Tooltip label={lockHint}>
              <Glyph label={lockHint} name="locked" size={iconSizes.xs} style={lockGlyphStyle} />
            </Tooltip>
          ) : null}
        </Group>
        <ScrollArea className="mtya-panel-body" scrollbarSize={6} scrollbars="y">
          {children}
        </ScrollArea>
      </MantineThemeProvider>
    </Paper>
  );
};
