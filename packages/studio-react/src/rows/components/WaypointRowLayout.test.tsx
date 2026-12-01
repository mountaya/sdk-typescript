// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

// The layout calls its rename hook once at each of its renders, so a spy that calls through
// counts them. A profiler would not: one that bails out with its parent misses a render that
// only a context asked for.
const layoutRenders = vi.hoisted(() => vi.fn());

vi.mock("../../headless/hooks/useInlineRename.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../headless/hooks/useInlineRename.js")>();

  return {
    ...actual,
    useInlineRename: (...args: Parameters<typeof actual.useInlineRename>) => {
      layoutRenders();

      return actual.useInlineRename(...args);
    },
  };
});

const { WaypointRowLayout } = await import("./WaypointRowLayout.js");

afterEach(() => {
  cleanup();
  layoutRenders.mockClear();
});

/**
 * The layout's inline rename: when Enter writes, when it holds the field, and what a click away
 * does to a field that is still open.
 */

const mountLayout = (name = "The spring") => {
  const onRename = vi.fn<(next: string) => void>();
  render(
    <MantineProvider env="test">
      <WaypointRowLayout iconCircle={<span />} name={name} onRename={onRename} />
    </MantineProvider>,
  );

  return { onRename };
};

/** The open rename field, or null while the row shows its name. */
const renameField = (): HTMLInputElement | null =>
  screen.queryByRole<HTMLInputElement>("textbox", { name: "Waypoint name" });

/** Opens the rename as a reader does, by a double-click on the name, and returns its field. */
const openRename = (name: string): HTMLInputElement => {
  fireEvent.doubleClick(screen.getByText(name));
  const field = renameField();
  if (field === null) {
    throw new Error("the rename did not open");
  }

  return field;
};

test("Enter on a changed name writes it once, trimmed, and closes the field", () => {
  const { onRename } = mountLayout();

  const field = openRename("The spring");
  fireEvent.change(field, { target: { value: "  The source " } });
  fireEvent.keyDown(field, { key: "Enter" });

  expect(onRename).toHaveBeenCalledExactlyOnceWith("The source");
  expect(renameField()).toBeNull();
});

test("after a committed rename, a second rename is abandoned by its click away", () => {
  // React calls no blur handler for a focused field it unmounts, so nothing follows the commit
  // that would spend a latch set for it: a rename opened next begins with none standing.
  const { onRename } = mountLayout();

  const first = openRename("The spring");
  fireEvent.change(first, { target: { value: "The source" } });
  fireEvent.keyDown(first, { key: "Enter" });
  expect(renameField()).toBeNull();

  const second = openRename("The spring");
  fireEvent.change(second, { target: { value: "Half typed" } });
  fireEvent.blur(second);

  expect(renameField()).toBeNull();
  expect(onRename).toHaveBeenCalledTimes(1);
});

test("Enter on an unchanged name closes the field and writes nothing", () => {
  const { onRename } = mountLayout();

  fireEvent.keyDown(openRename("The spring"), { key: "Enter" });

  expect(onRename).not.toHaveBeenCalled();
  expect(renameField()).toBeNull();
});

test("Enter on a name the field marks invalid holds the field open on what was typed", () => {
  // A name the contract refuses would be dispatched, refused and replaced by the old one with
  // nothing said. Held, the field keeps the text beside its own error.
  const { onRename } = mountLayout();

  const field = openRename("The spring");
  fireEvent.change(field, { target: { value: "A" } });
  fireEvent.keyDown(field, { key: "Enter" });

  expect(onRename).not.toHaveBeenCalled();
  expect(renameField()?.value).toBe("A");
  expect(screen.getByText("Name must be between 2 and 30 characters.")).toBeTruthy();

  // A held Enter set no latch, so the click away still abandons the rename.
  fireEvent.blur(field);
  expect(renameField()).toBeNull();
  expect(onRename).not.toHaveBeenCalled();
});

test("Escape and a click away abandon the rename", () => {
  const { onRename } = mountLayout();

  const escaped = openRename("The spring");
  fireEvent.change(escaped, { target: { value: "The source" } });
  fireEvent.keyDown(escaped, { key: "Escape" });
  expect(renameField()).toBeNull();

  const blurred = openRename("The spring");
  fireEvent.change(blurred, { target: { value: "The source" } });
  fireEvent.blur(blurred);
  expect(renameField()).toBeNull();

  expect(onRename).not.toHaveBeenCalled();
});

/**
 * heldLayout is one element across every render of its parent, so the layout renders again only
 * for a context it reads.
 */
const heldLayout = <WaypointRowLayout iconCircle={<span />} name="The spring" onRename={vi.fn()} />;

/**
 * LayoutUnderRestatedFormatter words the elements with a formatter written inline, a new function
 * at each of its renders, around {@link heldLayout}.
 */
const LayoutUnderRestatedFormatter = () => {
  const [count, setCount] = useState(0);

  return (
    <MountayaElementsProvider
      strings={{
        waypointCard: { summary: { stop: (elapsed) => `${elapsed} halt` } },
        waypoints: { renameLabel: "Place name" },
      }}
    >
      <button onClick={() => setCount((value) => value + 1)} type="button">
        bump {count}
      </button>
      {heldLayout}
    </MountayaElementsProvider>
  );
};

test("a formatter restated on the elements' provider renders no layout", () => {
  // The layout's words hold no formatter, so it reads the settled bundle and one object stands
  // across the renders of a host that words another element with an inline formatter.
  render(
    <MantineProvider env="test">
      <LayoutUnderRestatedFormatter />
    </MantineProvider>,
  );
  const mounted = layoutRenders.mock.calls.length;
  expect(mounted).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole("button", { name: /bump 0/ }));

  expect(screen.getByRole("button", { name: /bump 1/ })).toBeTruthy();
  expect(layoutRenders).toHaveBeenCalledTimes(mounted);
  // The provider's own words still reach it.
  fireEvent.doubleClick(screen.getByText("The spring"));
  expect(screen.getByRole("textbox", { name: "Place name" })).toBeTruthy();
});
