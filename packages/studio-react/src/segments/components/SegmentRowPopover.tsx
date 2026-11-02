import { Box, Popover } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useRef } from "react";

import { useLatestRef } from "@mountaya/elements-react";

import { useEscapeKey } from "../../headless/hooks/useEscapeKey.js";

/**
 * anchorStyle positions the popover's invisible anchor over the row's `…` menu
 * trigger. It fills the relative row-end wrapper (so the dropdown opens
 * `bottom-end` under the menu button) but never intercepts a pointer, so the menu
 * button beneath it stays clickable. The anchor is deliberately decoupled from the
 * Menu (a plain positioning reference rather than the portalled Menu itself), so
 * the popover owns its own outside-click / Escape dismissal instead of inheriting
 * the Menu's focus-managed portal, which swallows both.
 */
const anchorStyle = {
  inset: 0,
  pointerEvents: "none",
} satisfies CSSProperties;

/**
 * DROPDOWN_MARKER tags the dropdown's subtree so the capture-phase outside-pointer
 * listener can tell an inside press from an outside one by the press's composed
 * path. One attribute serves every row popover: at most one is open at a time, and
 * the question the listener asks is only ever "did this press land inside the open
 * dropdown".
 */
const DROPDOWN_MARKER = "data-segment-row-popover";

/**
 * SegmentRowPopoverProps drive the shared shell: whether it is `opened`, the
 * `dropdown` the shell renders, the `children` (the row's menu trigger) rendered
 * as a SIBLING of the anchor inside the shared row-end wrapper, the `label` naming
 * the dropdown for assistive technology, and the two ways an open session can end.
 *
 * The two endings are separate because they mean opposite things to a consumer
 * that writes on close. `onDismiss` is the user turning away (a press outside the
 * dropdown), which an inline editor conventionally treats as "keep what I typed".
 * `onCancel` is Escape, which every surface treats as "discard what I typed", and
 * conflating the two makes Escape the one gesture that writes. A consumer with
 * nothing to commit passes the same handler to both. Whichever fires, it fires at
 * most once per open session.
 */
interface SegmentRowPopoverProps {
  children: ReactNode;
  dropdown: ReactNode;
  label: string;
  onCancel: () => void;
  onDismiss: () => void;
  opened: boolean;
}

/**
 * SegmentRowPopover is the popover shell the per-row editors (speed, engine) share:
 * a dropdown anchored beneath the row's `…` trigger that the menu opens, and whose
 * dismissal it owns itself rather than delegating to the Menu.
 *
 * That ownership is the whole reason the shell exists. The dropdown is opened from
 * inside a portalled, focus-managed Mantine Menu, which swallows both the outside
 * click and the Escape key before a nested Popover's own handlers see them, so
 * Mantine's `closeOnClickOutside` / `closeOnEscape` are turned off and replaced by a
 * window-level Escape listener and a capture-phase pointer listener that fires the
 * moment a press lands anywhere outside the dropdown, including on the map canvas or
 * the row's own menu button. Exactly one ending fires per open session no matter how
 * many signals arrive, so a consumer that commits on dismiss writes exactly one
 * revision, and an Escape that already cancelled cannot then be committed by the
 * outside press that closing the dropdown produces.
 */
export const SegmentRowPopover = ({
  children,
  dropdown,
  label,
  onCancel,
  onDismiss,
  opened,
}: SegmentRowPopoverProps) => {
  // The latest ending actions, read by the listeners through the shared latest-value
  // ref so the outside-pointer listener attaches once per open session (the handler
  // identities change with the parent) while still calling the current handler.
  const dismissRef = useLatestRef(onDismiss);
  const cancelRef = useLatestRef(onCancel);

  // Whichever ending fires, it fires once: the latch is what keeps an Escape that
  // already cancelled from being committed by the outside press that closing the
  // dropdown then produces.
  const endedRef = useRef(false);
  const end = useCallback((action: () => void) => {
    if (endedRef.current) {
      return;
    }

    endedRef.current = true;
    action();
  }, []);

  // Re-arm the once-per-session latch on the closed→open edge, so the next open
  // session can end again.
  const wasOpenRef = useRef(opened);
  if (opened !== wasOpenRef.current) {
    wasOpenRef.current = opened;
    if (opened) {
      endedRef.current = false;
    }
  }

  useEscapeKey(() => end(cancelRef.current), opened);

  useEffect(() => {
    if (!opened) {
      return;
    }

    // The press is read along its composed path: inside a shadow root, the document sees
    // its target as the root's host.
    const onPointerDown = (event: PointerEvent) => {
      const inside = event
        .composedPath()
        .some((node) => node instanceof Element && node.hasAttribute(DROPDOWN_MARKER));
      if (!inside) {
        end(dismissRef.current);
      }
    };

    document.addEventListener("pointerdown", onPointerDown, true);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [dismissRef, end, opened]);

  return (
    // The relative row-end wrapper holds the popover's absolute anchor (a positioning
    // reference under the menu button) and the `…` menu trigger as siblings, so the
    // menu is decoupled from the anchor and the popover owns its own dismissal.
    <Box pos="relative">
      <Popover
        closeOnClickOutside={false}
        closeOnEscape={false}
        opened={opened}
        position="bottom-end"
        returnFocus
        trapFocus
        withinPortal
        // The target is an aria-hidden positioning box, so Mantine's roles would
        // stamp aria-haspopup / aria-expanded / aria-controls onto an element
        // assistive technology cannot reach. The dropdown names itself instead.
        withRoles={false}
      >
        <Popover.Target>
          {/* mantine:exempt, see anchorStyle: a decorative, pointer-transparent
              anchor filling the wrapper so the dropdown opens under the menu button. */}
          <Box aria-hidden pos="absolute" style={anchorStyle} />
        </Popover.Target>
        <Popover.Dropdown aria-label={label} data-segment-row-popover role="dialog">
          {dropdown}
        </Popover.Dropdown>
      </Popover>
      {children}
    </Box>
  );
};
