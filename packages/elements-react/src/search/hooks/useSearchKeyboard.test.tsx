// @vitest-environment happy-dom

import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { SearchRow } from "@mountaya/elements";

import { useSearchKeyboard } from "./useSearchKeyboard.js";

/**
 * The keyboard over a list of search results.
 *
 * Two rules carry the weight. The cursor moves over what is RENDERED, so a user filtered to zones
 * moves through zones, and a list with nothing in it, which is every list while a round is in
 * flight, has nothing to move through. And Enter never activates implicitly: a bare Enter on a
 * half-typed query submits nothing, because the alternative moves the map somewhere the user never
 * looked at and a map has no undo.
 */

const row = (id: string, title: string): SearchRow => ({
  id,
  payload: { itineraryId: id, kind: "itinerary" },
  title,
});

const aiguillette = row("itinerary:1", "Aiguillette des Posettes");
const brevent = row("itinerary:2", "Le Brévent");
const lognan = row("itinerary:3", "Lognan");

interface HarnessProps {
  readonly onSelect: (picked: SearchRow) => void;
  readonly onClear: () => void;
  readonly rows: readonly SearchRow[];
  readonly startAt?: number;
}

/**
 * The input the handler is bound to, with the cursor it owns reported back on the element.
 *
 * A real input rather than a hand-built event object, because half of what the handler decides
 * is whether the key ALSO belongs to the browser: an arrow that moves the caret and an arrow
 * that moves the cursor are told apart by `preventDefault` and nothing else.
 */
const Harness = ({ onSelect, onClear, rows, startAt = -1 }: HarnessProps) => {
  const [selectedIndex, setSelectedIndex] = useState(startAt);
  const { onKeyDown, rowCount } = useSearchKeyboard({
    onSelect,
    onClear,
    onSelectedIndexChange: setSelectedIndex,
    rows,
    selectedIndex,
  });

  return (
    <input
      aria-label="Search"
      data-row-count={rowCount}
      data-selected={selectedIndex}
      onChange={() => undefined}
      onKeyDown={onKeyDown}
      value=""
    />
  );
};

/** A caller that places the index itself, as a reset or a pointer does, beside the hook's moves. */
const Placed = ({ onSelect, rows }: Pick<HarnessProps, "onSelect" | "rows">) => {
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const { onKeyDown } = useSearchKeyboard({
    onClear: () => undefined,
    onSelect,
    onSelectedIndexChange: setSelectedIndex,
    rows,
    selectedIndex,
  });

  return (
    <>
      <input
        aria-label="Search"
        data-selected={selectedIndex}
        onChange={() => undefined}
        onKeyDown={onKeyDown}
        value=""
      />
      <button onClick={() => setSelectedIndex(1)} type="button">
        Place on the second row
      </button>
    </>
  );
};

const box = () => screen.getByRole("textbox", { name: "Search" });

const cursor = () => box().getAttribute("data-selected");

/** Presses a key and reports whether the handler claimed it from the browser. */
const press = (key: string): boolean => {
  const event = createEvent.keyDown(box(), { key });
  fireEvent(box(), event);

  return event.defaultPrevented;
};

afterEach(cleanup);

describe("useSearchKeyboard", () => {
  test("reports how many rows the cursor can reach", () => {
    // What a caller draws the highlight from. Read off the rows rather than held, so a list
    // that re-flows as a slower section lands cannot leave the count behind.
    render(<Harness onClear={vi.fn()} onSelect={vi.fn()} rows={[aiguillette, brevent]} />);

    expect(box().getAttribute("data-row-count")).toBe("2");
  });

  test("an arrow enters the list at the first row", () => {
    render(<Harness onClear={vi.fn()} onSelect={vi.fn()} rows={[aiguillette, brevent]} />);

    expect(cursor()).toBe("-1");
    expect(press("ArrowDown")).toBe(true);
    expect(cursor()).toBe("0");
  });

  test("the cursor stops at the last row rather than wrapping", () => {
    // Wrapping reads as the list jumping back to the top under a held key, which is
    // indistinguishable from the list having reloaded.
    render(<Harness onClear={vi.fn()} onSelect={vi.fn()} rows={[aiguillette, brevent]} />);

    press("ArrowDown");
    press("ArrowDown");
    press("ArrowDown");

    expect(cursor()).toBe("1");
  });

  test("the cursor stops at the first row rather than leaving the list", () => {
    render(
      <Harness onClear={vi.fn()} onSelect={vi.fn()} rows={[aiguillette, brevent]} startAt={1} />,
    );

    press("ArrowUp");
    press("ArrowUp");

    expect(cursor()).toBe("0");
  });

  test("Enter activates the row under the cursor", () => {
    const onSelect = vi.fn();
    render(<Harness onClear={vi.fn()} onSelect={onSelect} rows={[aiguillette, brevent]} />);

    press("ArrowDown");
    press("ArrowDown");

    expect(press("Enter")).toBe(true);
    expect(onSelect).toHaveBeenCalledWith(brevent);
  });

  test("Enter with nothing selected submits nothing, and leaves the key to the browser", () => {
    // The load-bearing one. No row is selected until the user arrows in, so a bare Enter on a
    // half-typed query does nothing at all, where "Enter takes the first result" moves the camera
    // to a place the user never read the name of, and a map has no undo.
    const onSelect = vi.fn();
    render(<Harness onClear={vi.fn()} onSelect={onSelect} rows={[aiguillette, brevent]} />);

    expect(press("Enter")).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
  });

  test("the arrows and Enter are inert over a list with no rows, and left to the browser", () => {
    // The hook holds no state for a round in flight and is told of none. A search that is still
    // loading has rendered nothing, so its caller hands over no rows, which is this case.
    const onSelect = vi.fn();
    render(<Harness onClear={vi.fn()} onSelect={onSelect} rows={[]} />);

    expect(press("ArrowDown")).toBe(false);
    expect(press("ArrowUp")).toBe(false);
    expect(press("Enter")).toBe(false);
    expect(cursor()).toBe("-1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  test("Escape clears over a list with no rows", () => {
    // Deliberately ahead of the empty-list guard. Escape is the way out of a search that is
    // still thinking, which is exactly when there are no rows to move through.
    const onClear = vi.fn();
    render(<Harness onClear={onClear} onSelect={vi.fn()} rows={[]} />);

    expect(press("Escape")).toBe(true);
    expect(onClear).toHaveBeenCalledOnce();
  });

  test("the cursor moves through what is rendered, not through everything found", () => {
    // A user who has filtered the list to zones moves through zones. The hook is handed the
    // visible rows flattened in render order, so the cursor and the highlight cannot disagree
    // about which row is the second one.
    const onSelect = vi.fn();
    render(<Harness onClear={vi.fn()} onSelect={onSelect} rows={[brevent, lognan]} />);

    press("ArrowDown");
    press("ArrowDown");
    press("Enter");

    expect(onSelect).toHaveBeenCalledWith(lognan);
  });

  test("the cursor follows its row when rows land above it", () => {
    // The list re-flows under the cursor whenever a section lands: a branch that answers late is
    // drawn above the ones already on screen. Held as a position, the cursor would then be on
    // whichever row took that position, and Enter would move the map to a row nobody arrowed to.
    const onSelect = vi.fn();
    const { rerender } = render(
      <Harness onClear={vi.fn()} onSelect={onSelect} rows={[brevent, lognan]} />,
    );

    press("ArrowDown");
    press("ArrowDown");
    expect(cursor()).toBe("1");

    rerender(
      <Harness onClear={vi.fn()} onSelect={onSelect} rows={[aiguillette, brevent, lognan]} />,
    );

    expect(cursor()).toBe("2");
    expect(press("Enter")).toBe(true);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(lognan);
  });

  test("the cursor follows its row when rows above it leave", () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <Harness
        onClear={vi.fn()}
        onSelect={onSelect}
        rows={[aiguillette, brevent, lognan]}
        startAt={2}
      />,
    );

    rerender(<Harness onClear={vi.fn()} onSelect={onSelect} rows={[lognan]} startAt={2} />);

    expect(cursor()).toBe("0");
    expect(press("Enter")).toBe(true);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(lognan);
  });

  test("a cursor whose row left the list is cleared, and Enter then picks nothing", () => {
    // The row the reader highlighted is gone, so there is nothing they chose. The row now at
    // that position, or the last one, is a row they never arrowed to.
    const onSelect = vi.fn();
    const { rerender } = render(
      <Harness
        onClear={vi.fn()}
        onSelect={onSelect}
        rows={[aiguillette, brevent, lognan]}
        startAt={2}
      />,
    );

    // `startAt` seeds the cursor and nothing more, so the index stays where the first render put
    // it while the row under it leaves.
    rerender(
      <Harness onClear={vi.fn()} onSelect={onSelect} rows={[aiguillette, brevent]} startAt={2} />,
    );

    expect(cursor()).toBe("-1");
    expect(press("Enter")).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
  });

  test("a row that left the list and comes back is not lit, and Enter picks nothing", () => {
    // Clearing the cursor ends its hold on the row. A later list that holds the row again is a
    // list the reader has not arrowed into: lighting the row there would be a cursor no key put.
    const onSelect = vi.fn();
    const { rerender } = render(
      <Harness onClear={vi.fn()} onSelect={onSelect} rows={[aiguillette, brevent, lognan]} />,
    );

    press("ArrowDown");
    press("ArrowDown");
    press("ArrowDown");
    expect(cursor()).toBe("2");

    rerender(<Harness onClear={vi.fn()} onSelect={onSelect} rows={[aiguillette, brevent]} />);
    expect(cursor()).toBe("-1");

    rerender(
      <Harness onClear={vi.fn()} onSelect={onSelect} rows={[lognan, aiguillette, brevent]} />,
    );

    expect(cursor()).toBe("-1");
    expect(press("Enter")).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
  });

  test("an empty list after a cursor, then rows again, starts from no row", () => {
    // Every round in flight is an empty list, so this is the ordinary path of a query typed
    // after an arrow: the answer that lands must not light the row the last answer was left on.
    const { rerender } = render(
      <Harness onClear={vi.fn()} onSelect={vi.fn()} rows={[aiguillette, brevent]} />,
    );

    press("ArrowDown");
    expect(cursor()).toBe("0");

    rerender(<Harness onClear={vi.fn()} onSelect={vi.fn()} rows={[]} />);
    expect(cursor()).toBe("-1");

    rerender(<Harness onClear={vi.fn()} onSelect={vi.fn()} rows={[aiguillette, brevent]} />);

    expect(cursor()).toBe("-1");
    expect(press("ArrowDown")).toBe(true);
    expect(cursor()).toBe("0");
  });

  test("an arrow after the cursor's row left enters the list at its first row", () => {
    const { rerender } = render(
      <Harness onClear={vi.fn()} onSelect={vi.fn()} rows={[aiguillette, brevent]} startAt={1} />,
    );

    rerender(<Harness onClear={vi.fn()} onSelect={vi.fn()} rows={[aiguillette, lognan]} />);
    press("ArrowDown");

    expect(cursor()).toBe("0");
  });

  test("an index the caller places is a cursor on the row there", () => {
    // A caller resets the index when the query changes, and may place it for a pointer. Each is
    // a placement by position: the row at that index is the one the cursor then follows.
    const onSelect = vi.fn();
    render(<Placed onSelect={onSelect} rows={[aiguillette, brevent, lognan]} />);

    fireEvent.click(screen.getByRole("button", { name: "Place on the second row" }));
    expect(cursor()).toBe("1");

    expect(press("Enter")).toBe(true);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(brevent);
  });

  test("a key pressed while an input method composes is left to it", () => {
    // A reader composing Japanese or Chinese arrows through the candidates and commits one with
    // Enter. Those keys are the input method's: moving the result cursor with them, or picking a
    // row on the Enter that commits a candidate, acts on a list the reader is not looking at.
    const onSelect = vi.fn();
    const onClear = vi.fn();
    render(
      <Harness onClear={onClear} onSelect={onSelect} rows={[aiguillette, brevent]} startAt={0} />,
    );

    for (const key of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) {
      const event = createEvent.keyDown(box(), { isComposing: true, key });
      fireEvent(box(), event);

      expect(event.defaultPrevented, key).toBe(false);
    }

    expect(cursor()).toBe("0");
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClear).not.toHaveBeenCalled();
  });

  test("a key the list has no use for is left alone entirely", () => {
    // Typing has to keep working with the list open, so every key that is not one of the four
    // reaches the input untouched.
    const onSelect = vi.fn();
    const onClear = vi.fn();
    render(<Harness onClear={onClear} onSelect={onSelect} rows={[aiguillette]} />);

    expect(press("a")).toBe(false);
    expect(press("Tab")).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClear).not.toHaveBeenCalled();
  });
});
