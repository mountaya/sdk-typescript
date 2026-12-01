// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ModalFooter, type ModalFooterProps } from "./ModalFooter.js";

/**
 * The footer every studio dialog ends on: the confirm on the right, Cancel beside it, an
 * optional secondary on the left, and a confirm that is held back with its reason said.
 */

afterEach(cleanup);

const mount = (props: ModalFooterProps) =>
  render(
    <MantineProvider>
      <form
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <ModalFooter {...props} />
      </form>
    </MantineProvider>,
  );

const button = (name: string): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>("button", { name });

describe("the confirm", () => {
  it("is a submit button where the dialog hands no onConfirm, so the form's own submit runs", () => {
    mount({ confirmLabel: "Save" });

    expect(button("Save").type).toBe("submit");
  });

  it("is a plain button that calls onConfirm once per press where the dialog hands one", () => {
    const onConfirm = vi.fn();
    mount({ confirmLabel: "Delete", onConfirm });

    fireEvent.click(button("Delete"));

    expect(button("Delete").type).toBe("button");
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("is not rendered with no confirmLabel, whatever else is passed", () => {
    mount({ onConfirm: vi.fn(), secondary: <a href="#docs">The publishing guide</a> });

    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.getByRole("link", { name: "The publishing guide" })).toBeTruthy();
  });

  it.each([
    ["primary", "blue"],
    ["caution", "orange"],
    ["danger", "red"],
  ] as const)("paints the %s tone in the %s palette", (confirmColor, palette) => {
    mount({ confirmColor, confirmLabel: "Go" });

    expect(button("Go").style.getPropertyValue("--button-bg")).toContain(
      `--mantine-color-${palette}-`,
    );
  });
});

describe("a confirm held back", () => {
  it("is disabled by confirmDisabled alone, with no reason said", () => {
    const onConfirm = vi.fn();
    const { container } = mount({ confirmDisabled: true, confirmLabel: "Save", onConfirm });

    fireEvent.click(button("Save"));

    expect(button("Save").disabled).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(container.querySelector("[aria-live]")?.textContent).toBe("");
  });

  it("with a reason it is disabled, sits in the shim a tooltip needs, and says the reason in a live region", () => {
    const { container } = mount({
      confirmDisabledReason: "Publishing is not part of this agreement.",
      confirmLabel: "Publish",
    });

    const confirm = button("Publish");
    expect(confirm.disabled).toBe(true);
    // A disabled button swallows the pointer, so the tooltip's target is the span around it.
    expect(confirm.parentElement?.tagName).toBe("SPAN");
    const live = container.querySelector("[aria-live='polite']");
    expect(live?.textContent).toBe("Publishing is not part of this agreement.");
    expect(container.querySelectorAll("[aria-live]")).toHaveLength(1);
  });

  it("a confirm that goes from live to refused says its reason in a region that stood before it", () => {
    // Assistive technology announces a change inside a live region it already knows. A region
    // inserted together with its first text is one it may never read, so the region is in the
    // dialog from the start, empty, and the reason is the change.
    const footer = (reason: string | undefined) => (
      <MantineProvider>
        <ModalFooter confirmDisabledReason={reason} confirmLabel="Publish" onConfirm={vi.fn()} />
      </MantineProvider>
    );
    const view = render(footer(undefined));
    const before = view.container.querySelector("[aria-live='polite']");
    expect(before).not.toBeNull();
    expect(before?.textContent).toBe("");

    view.rerender(footer("A name takes at least two characters."));

    const after = view.container.querySelector("[aria-live='polite']");
    expect(after).toBe(before);
    expect(after?.textContent).toBe("A name takes at least two characters.");

    view.rerender(footer(undefined));

    expect(view.container.querySelector("[aria-live='polite']")).toBe(before);
    expect(before?.textContent).toBe("");
    expect(button("Publish").disabled).toBe(false);
  });

  it("a row with no confirm holds no live region, since nothing in it can be refused", () => {
    const { container } = mount({ secondary: <button type="button">Remove</button> });

    expect(container.querySelector("[aria-live]")).toBeNull();
  });

  it("an empty reason holds the confirm back and says nothing", () => {
    // Stated and empty: the confirm is refused, and there is no sentence to repeat.
    const { container } = mount({ confirmDisabledReason: "", confirmLabel: "Publish" });

    expect(button("Publish").disabled).toBe(true);
    expect(container.querySelector("[aria-live]")?.textContent).toBe("");
  });
});

describe("Cancel", () => {
  it("renders only with both its label and its handler, and calls the handler", () => {
    const onCancel = vi.fn();
    mount({ cancelLabel: "Cancel", confirmLabel: "Save", onCancel });

    fireEvent.click(button("Cancel"));

    expect(button("Cancel").type).toBe("button");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a label and no handler", { cancelLabel: "Cancel" }],
    ["a handler and no label", { onCancel: () => {} }],
  ])("does not render with %s", (_what, props) => {
    mount({ confirmLabel: "Save", ...props });

    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });
});

describe("while the confirm is pending", () => {
  it("the confirm spins and Cancel is disabled", () => {
    mount({ cancelLabel: "Cancel", confirmLabel: "Save", onCancel: () => {}, pending: true });

    expect(button("Save").hasAttribute("data-loading")).toBe(true);
    expect(button("Cancel").disabled).toBe(true);
  });

  it("neither is so while it is not", () => {
    mount({ cancelLabel: "Cancel", confirmLabel: "Save", onCancel: () => {} });

    expect(button("Save").hasAttribute("data-loading")).toBe(false);
    expect(button("Cancel").disabled).toBe(false);
  });
});

describe("the secondary", () => {
  it("sits first, on the left, ahead of the two buttons", () => {
    const { container } = mount({
      cancelLabel: "Cancel",
      confirmLabel: "Save",
      onCancel: () => {},
      secondary: <a href="#docs">The publishing guide</a>,
    });

    const order = [...container.querySelectorAll("a, button")].map((node) => node.textContent);
    expect(order).toEqual(["The publishing guide", "Cancel", "Save"]);
  });
});
