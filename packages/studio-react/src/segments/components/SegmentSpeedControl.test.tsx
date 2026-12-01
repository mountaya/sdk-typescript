// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";

import { SegmentSpeedControl } from "./SegmentSpeedControl.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => vi.unstubAllGlobals());

interface RenderOptions {
  activityDefaultSpeed?: number | null;
  durationSeconds?: number | null;
  onChange?: (speedKmh: number | null) => void;
  onClose?: () => void;
  speed?: number | null;
  units?: UnitFormatOptions;
}

// The default identity store resolves to metric units, so the display unit is km/h
// (the input shows the number with a " km/h" suffix) and the wire value passes
// through 1:1: the onChange assertions read the bare km/h numbers.
const renderControl = ({
  activityDefaultSpeed = 5,
  durationSeconds = null,
  onChange = vi.fn(),
  onClose = vi.fn(),
  speed = null,
  units = defaultUnits,
}: RenderOptions = {}) =>
  render(
    <MantineProvider>
      <SegmentSpeedControl
        activityDefaultSpeed={activityDefaultSpeed}
        distanceMeters={9000}
        durationSeconds={durationSeconds}
        onChange={onChange}
        onClose={onClose}
        opened
        speed={speed}
        units={units}
      >
        <button type="button">menu</button>
      </SegmentSpeedControl>
    </MantineProvider>,
  );

/**
 * The rate field, addressed by the name the reader's own preference gives it.
 *
 * Two names rather than one, because the control is named for the FORM it is showing: a km/h
 * field is a Speed and a min/km field is a Pace, which are the two words the preferences screen
 * offers. A helper that only knew one of them would silently pass whichever tests happened to
 * render the other form, so the pace cases below pass "Pace" and say so.
 */
const speedInput = (name: "Pace" | "Speed" = "Speed"): HTMLInputElement =>
  screen.getByRole("textbox", { name }) as HTMLInputElement;

const setButton = (): HTMLElement => screen.getByRole("button", { name: "Set speed" });

const useDefaultButton = (): HTMLElement =>
  screen.getByRole("button", { name: "Use activity default speed" });

test("seeds the input from the segment's own speed when it has one", () => {
  renderControl({ activityDefaultSpeed: 5, speed: 8 });

  expect(speedInput().value).toBe("8 km/h");
});

test("a segment with no speed of its own opens empty, with the activity pace as the placeholder", () => {
  renderControl({ activityDefaultSpeed: 5, speed: null });

  // The field shows the segment's OWN override and nothing else, so an empty field is
  // the honest reading of "this one follows the activity". Pre-filling it with the
  // default would make a segment that was never given a speed look like one that was.
  // The pace is not lost: the shared control spells it in the placeholder, and its
  // stepper starts from it, so a first +/- lands there rather than at the floor.
  expect(speedInput().value).toBe("");
  expect(speedInput().placeholder).toBe("5 km/h (activity default)");
});

test("the confirm button reads 'Set speed' and leads the activity-default reset", () => {
  renderControl();

  const buttons = screen.getAllByRole("button");
  const setIndex = buttons.findIndex((button) => button.textContent === "Set speed");
  const defaultIndex = buttons.findIndex(
    (button) => button.textContent === "Use activity default speed",
  );

  expect(setIndex).toBeGreaterThanOrEqual(0);
  // "Set speed" is the primary action and renders above the activity-default reset.
  expect(setIndex).toBeLessThan(defaultIndex);
});

test("the persisted hint shows the stored duration at the segment's current speed", () => {
  // A persisted segment passes durationSeconds (its stored duration at its own
  // speed). With the input seeded to that speed (5 km/h), the hint shows the base
  // duration unchanged: 3600 s is a whole hour, which drops its zero minutes the way
  // the profile's formatDuration does.
  renderControl({ activityDefaultSpeed: 5, durationSeconds: 3600, speed: 5 });

  expect(screen.getByText("≈ 1 h at this speed")).toBeTruthy();
});

test("the hint carries a remainder that rounds to sixty minutes into the hours", () => {
  // 7,170 s is 119.5 minutes, which rounds to two hours, and 3,570 s is 59.5, which rounds
  // to one. Rounding the minutes left over after the whole hours reads them as "1 h 60 min"
  // and "60 min"; splitDuration rounds the total first, so the carry lands in the hours.
  renderControl({ activityDefaultSpeed: 5, durationSeconds: 7170, speed: 5 });
  expect(screen.getByText("≈ 2 h at this speed")).toBeTruthy();

  cleanup();
  renderControl({ activityDefaultSpeed: 5, durationSeconds: 3570, speed: 5 });
  expect(screen.getByText("≈ 1 h at this speed")).toBeTruthy();
});

test("a duration that rounds to no minutes states no hint rather than a zero", () => {
  // 20 s rounds to zero minutes, which splitDuration reports as no hours and no minutes.
  // "≈ 0 min" would be a claim about a duration the estimate cannot state, so the row goes,
  // as the profile's formatDuration states nothing for the same figure.
  renderControl({ activityDefaultSpeed: 5, durationSeconds: 20, speed: 5 });

  expect(screen.queryByText(/at this speed/)).toBeNull();
});

test("the persisted hint rescales the stored duration when the entered speed changes", () => {
  // Doubling the speed from 5 to 10 km/h halves the 3600 s stored duration to
  // 1800 s (duration ∝ 1/speed): the hint follows the live profile rather than the
  // raw distance/speed estimate. The hint tracks the local draft live even though
  // nothing is persisted until commit.
  renderControl({ activityDefaultSpeed: 5, durationSeconds: 3600, speed: 5 });

  fireEvent.change(speedInput(), { target: { value: "10" } });

  expect(screen.getByText("≈ 30 min at this speed")).toBeTruthy();
});

test("editing holds the draft locally and commits exactly one revision on Set speed", () => {
  const onChange = vi.fn();
  const onClose = vi.fn();
  renderControl({ onChange, onClose, speed: 8 });

  // Several keystrokes update the draft (the input reflects the latest) but persist
  // nothing: no per-keystroke revision storm.
  fireEvent.change(speedInput(), { target: { value: "10" } });
  fireEvent.change(speedInput(), { target: { value: "12" } });
  expect(speedInput().value).toBe("12 km/h");
  expect(onChange).not.toHaveBeenCalled();

  // The commit writes exactly one revision, at the final value, and closes.
  fireEvent.click(setButton());
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith(12);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a look-and-close writes nothing: committing with no edit dispatches no revision", () => {
  const onChange = vi.fn();
  const onClose = vi.fn();
  renderControl({ onChange, onClose, speed: 8 });

  // Open and confirm without touching the value: the pending override equals the
  // opened value, so no revision is written, but the popover still closes.
  fireEvent.click(setButton());

  expect(onChange).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("'Use activity default speed' commits null exactly once and closes", () => {
  const onChange = vi.fn();
  const onClose = vi.fn();
  renderControl({ activityDefaultSpeed: 5, onChange, onClose, speed: 8 });

  fireEvent.click(useDefaultButton());

  // The reset is a terminal commit: it clears the override (null on the wire → follow
  // the activity default) in exactly one revision, then closes.
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith(null);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("an outside pointer press commits the final draft and closes", () => {
  const onChange = vi.fn();
  const onClose = vi.fn();
  renderControl({ onChange, onClose, speed: 8 });

  fireEvent.change(speedInput(), { target: { value: "12" } });
  fireEvent.pointerDown(document.body);

  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith(12);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("Escape discards the draft and closes without writing", () => {
  // Escape is the gesture a user reaches for to abandon an edit, and this popover has
  // no other way out that does not write, so committing here would make the discard
  // key the one that persists a speed the user just decided against.
  const onChange = vi.fn();
  const onClose = vi.fn();
  renderControl({ onChange, onClose, speed: 8 });

  fireEvent.change(speedInput(), { target: { value: "12" } });
  fireEvent.keyDown(window, { key: "Escape" });

  expect(onChange).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("an outside press after Escape cannot commit the draft Escape discarded", () => {
  // Closing the dropdown produces an outside press of its own, and the commit path is
  // still wired to it: the once-per-session latch is what stops it landing.
  const onChange = vi.fn();
  const onClose = vi.fn();
  renderControl({ onChange, onClose, speed: 8 });

  fireEvent.change(speedInput(), { target: { value: "12" } });
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.pointerDown(document.body);

  expect(onChange).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a pointer press inside the dropdown neither commits nor closes", () => {
  const onChange = vi.fn();
  const onClose = vi.fn();
  renderControl({ onChange, onClose, speed: 8 });

  fireEvent.change(speedInput(), { target: { value: "12" } });
  // A press on the field itself is inside the dropdown, so it is left to run: the
  // outside-press dismissal must not fire.
  fireEvent.pointerDown(speedInput());

  expect(onChange).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

/** The same reader, asking for a pace instead of a speed. */
const paceUnits: UnitFormatOptions = { ...defaultUnits, pace: "per-distance" };

test("a pace reader sees the stored rate as a clock, unit inside the field", () => {
  // 4.5 km/h is 60/4.5 = 13.333… minutes per kilometer. The unit rides in the value, the
  // same place the km/h arm's suffix puts it.
  renderControl({ speed: 4.5, units: paceUnits });

  expect(speedInput("Pace").value).toBe("13:20 min/km");
});

test("re-entering the same pace writes no revision", () => {
  // The change check rounds the display value, and the granularity it rounds to has to
  // be the one the FIELD offers. A pace is entered to the second, so rounding it to a
  // tenth of a MINUTE both fabricates and swallows revisions.
  //
  // This rate is the fabricating half. 60/13.2499 km/h shows as 13:15, and re-typing
  // 13:15 yields exactly 13.25 minutes. At tenths those are 132.499 → 132 and 132.5 →
  // 133: two different keys for a value nobody changed, and a revision written for a
  // look-and-retype. At whole seconds both are 795, which is what the field showed.
  const onChange = vi.fn();
  renderControl({ onChange, speed: 60 / 13.2499, units: paceUnits });

  expect(speedInput("Pace").value).toBe("13:15 min/km");
  // Away and back, not a re-type of the unchanged string: React suppresses a change
  // event whose value matches the one already in the field, so typing "13:15" over
  // "13:15 min/km" would assert nothing at all.
  fireEvent.change(speedInput("Pace"), { target: { value: "13:16" } });
  fireEvent.change(speedInput("Pace"), { target: { value: "13:15" } });
  fireEvent.click(setButton());

  expect(onChange).not.toHaveBeenCalled();
});

test("a pace edit of a single second still writes a revision", () => {
  // The swallowing half of the same rule: at tenths of a minute, 13:23 and 13:25 both
  // round to 134 and the edit disappears. The entry's granularity is the second, so a
  // second is a change.
  const onChange = vi.fn();
  renderControl({ onChange, speed: 60 / (13 + 23 / 60), units: paceUnits });

  expect(speedInput("Pace").value).toBe("13:23 min/km");
  fireEvent.change(speedInput("Pace"), { target: { value: "13:25" } });
  fireEvent.click(setButton());

  expect(onChange).toHaveBeenCalledTimes(1);
  // Reported in km/h, the wire unit, whatever the field showed.
  expect(onChange.mock.calls[0]?.[0]).toBeCloseTo(60 / (13 + 25 / 60), 9);
});
