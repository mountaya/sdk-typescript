// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { SegmentRowPopover } from "./SegmentRowPopover.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * mount renders the shell with a dropdown and a trigger, returning the two ending
 * spies and a rerender bound to them so a spec can drive the closed→open edge the
 * latch re-arms on.
 */
const mount = (opened: boolean) => {
  const onCancel = vi.fn();
  const onDismiss = vi.fn();

  // The dropdown holds a control, as every editor the shell wraps does: the shell traps focus,
  // and a trap with nothing to land on warns on `console.warn` a tick after it opens.
  const shell = (isOpen: boolean) => (
    <MantineProvider>
      <SegmentRowPopover
        dropdown={
          <>
            <p>Speed editor</p>
            <input aria-label="Speed value" />
          </>
        }
        label="Speed"
        onCancel={onCancel}
        onDismiss={onDismiss}
        opened={isOpen}
      >
        <button type="button">Row menu</button>
      </SegmentRowPopover>
    </MantineProvider>
  );

  const view = render(shell(opened));

  const setOpened = (next: boolean) => {
    view.rerender(shell(next));
  };

  return { onCancel, onDismiss, setOpened };
};

/** pressOutside fires the capture-phase press the shell listens for, on the document body. */
const pressOutside = () => {
  act(() => {
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  });
};

/** pressEscape fires the window-level Escape the shell binds while open. */
const pressEscape = () => {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
  });
};

test("an outside press dismisses the open dropdown", () => {
  const { onDismiss } = mount(true);

  pressOutside();

  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test("Escape cancels the open dropdown rather than dismissing it", () => {
  // Both signals are bound by the shell rather than by Mantine: the dropdown is opened
  // from inside a portalled, focus-managed Menu, which swallows the Popover's own
  // closeOnEscape / closeOnClickOutside before they ever fire.
  //
  // They lead to DIFFERENT endings on purpose. A consumer that writes on dismiss
  // must not write on Escape, which is the gesture users reach for to abandon an edit.
  const { onCancel, onDismiss } = mount(true);

  pressEscape();

  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onDismiss).not.toHaveBeenCalled();
});

test("an Escape already taken cannot then be committed by a later outside press", () => {
  // One ending per open session, whichever it is: closing the dropdown produces an
  // outside press of its own, and reading that as a commit would undo the cancel.
  const { onCancel, onDismiss } = mount(true);

  pressEscape();
  pressOutside();

  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onDismiss).not.toHaveBeenCalled();
});

test("a press inside the dropdown does not dismiss it", () => {
  const { onDismiss } = mount(true);

  act(() => {
    screen
      .getByText("Speed editor")
      .dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  });

  expect(onDismiss).not.toHaveBeenCalled();
});

test("a press inside the dropdown of a studio drawn in a shadow root does not end it", () => {
  const { onCancel, onDismiss } = mount(true);
  const inside = screen.getByText("Speed editor");
  const host = document.createElement("div");
  document.body.append(host);

  // A browser hands a listener on the document a press made inside a shadow root with its
  // target retargeted to the root's host; the press's composed path still holds the element
  // pressed. The test document does not retarget, so the press is delivered as a browser does.
  const path: EventTarget[] = [inside];
  for (let parent = inside.parentElement; parent !== null; parent = parent.parentElement) {
    path.push(parent);
  }
  const press = new PointerEvent("pointerdown", { bubbles: true, composed: true });
  Object.defineProperty(press, "composedPath", { value: () => [...path, host, document, window] });
  act(() => {
    host.dispatchEvent(press);
  });

  expect(onDismiss).not.toHaveBeenCalled();
  expect(onCancel).not.toHaveBeenCalled();
});

test("one ending fires per open session however many signals arrive", () => {
  // This is the whole reason the latch exists: a consumer that commits on dismiss must
  // write exactly one revision, and a press that also moves focus can raise both
  // signals for one user action.
  const { onCancel, onDismiss } = mount(true);

  pressOutside();
  pressEscape();
  pressOutside();

  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(onCancel).not.toHaveBeenCalled();
});

test("the latch re-arms on the closed→open edge so the next session can dismiss again", () => {
  const { onDismiss, setOpened } = mount(true);

  pressOutside();
  expect(onDismiss).toHaveBeenCalledTimes(1);

  setOpened(false);
  setOpened(true);

  pressOutside();
  expect(onDismiss).toHaveBeenCalledTimes(2);
});

test("a closed shell listens for nothing", () => {
  const { onCancel, onDismiss } = mount(false);

  pressOutside();
  pressEscape();

  expect(onDismiss).not.toHaveBeenCalled();
  expect(onCancel).not.toHaveBeenCalled();
});

test("the dropdown carries its own accessible name", () => {
  // The Popover target is an aria-hidden positioning box, so Mantine's roles are off
  // and the dropdown has to name itself or reach assistive technology unlabelled.
  mount(true);

  expect(screen.getByRole("dialog", { name: "Speed" })).not.toBeNull();
});

test("the trigger renders as a sibling of the anchor, so the menu beneath stays reachable", () => {
  // The anchor is a pointer-transparent positioning reference, not the Menu itself:
  // if it swallowed the press the row's own `…` button would stop opening.
  mount(true);

  expect(screen.getByRole("button", { name: "Row menu" })).not.toBeNull();
});
