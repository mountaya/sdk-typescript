// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  DisabledActionsButton,
  flattenLockLabel,
  LockTooltip,
  lockTooltipStyles,
} from "./lockChrome.js";

/**
 * What a held row puts in place of its actions: the disabled trigger, the sentence that says
 * who holds the row, and that sentence as an accessible name of one line.
 */

afterEach(cleanup);

describe("flattenLockLabel", () => {
  it("replaces every line break with a space", () => {
    expect(flattenLockLabel("Ada is editing this segment.\nIt unlocks when she saves.")).toBe(
      "Ada is editing this segment. It unlocks when she saves.",
    );
    expect(flattenLockLabel("a\nb\nc")).toBe("a b c");
    expect(flattenLockLabel("a\n\nb")).toBe("a  b");
  });

  it("leaves a sentence of one line as it is, an empty one included", () => {
    expect(flattenLockLabel("Ada is editing this segment.")).toBe("Ada is editing this segment.");
    expect(flattenLockLabel("")).toBe("");
  });
});

describe("DisabledActionsButton", () => {
  const sentence = "Ada is editing this segment.\nIt unlocks when she saves.";

  it("is disabled, and named by the action and its reason in parentheses, on one line", () => {
    render(
      <MantineProvider>
        <DisabledActionsButton ariaLabel="Segment actions" tooltipLabel={sentence} />
      </MantineProvider>,
    );

    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: "Segment actions (Ada is editing this segment. It unlocks when she saves.)",
    });
    expect(button.disabled).toBe(true);
  });

  it("sits in a shim that takes the pointer a disabled button swallows", () => {
    render(
      <MantineProvider>
        <DisabledActionsButton ariaLabel="Segment actions" tooltipLabel={sentence} />
      </MantineProvider>,
    );

    expect(screen.getByRole("button").parentElement?.tagName).toBe("SPAN");
  });
});

describe("LockTooltip", () => {
  it("shows the sentence in a bubble that keeps its line break, once the pointer is over the row", async () => {
    render(
      <MantineProvider>
        <LockTooltip label={"Ada is editing this.\nIt unlocks when she saves."}>
          <button type="button">Held</button>
        </LockTooltip>
      </MantineProvider>,
    );
    expect(screen.queryByRole("tooltip")).toBeNull();

    // The pointer's own event: the tooltip listens on the element, outside React's delegation.
    act(
      () =>
        void screen
          .getByRole("button", { name: "Held" })
          .dispatchEvent(new MouseEvent("mouseenter")),
    );

    const bubble = await screen.findByRole("tooltip");
    expect(bubble.textContent).toBe("Ada is editing this.\nIt unlocks when she saves.");
    expect(bubble.style.whiteSpace).toBe("pre-line");
  });

  it("states the one style a row's own tooltip shares with it", () => {
    expect(lockTooltipStyles).toEqual({ tooltip: { whiteSpace: "pre-line" } });
  });
});
