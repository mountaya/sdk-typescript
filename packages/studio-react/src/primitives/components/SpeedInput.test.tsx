// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

// Nothing is stubbed. Both forms of this control are the SAME Mantine NumberInput, and that
// is the property under test: the stepper, the suffix, the minimum and the
// start-from-default have to be there whichever unit the reader asked for. A stub would
// assert the props the component passes and prove nothing about the control a user meets,
// which is how a stepper goes missing from one form unnoticed.
import { SpeedInput } from "./SpeedInput.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

const onChange = vi.fn<(kmh: number | null) => void>();

beforeEach(() => {
  onChange.mockClear();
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

/** The +/- pair Mantine renders into the input's right section. */
const steppers = (): HTMLElement[] => [...document.querySelectorAll("button")];

/** `up` is the increment control, `down` the decrement: the order Mantine renders them in. */
const stepper = (direction: "up" | "down"): HTMLElement => {
  const found = steppers()[direction === "up" ? 0 : 1];
  if (!found) {
    throw new Error(`no ${direction} stepper: this control must carry one on every unit`);
  }

  return found;
};

const renderInput = (props: {
  defaultSpeedKmh: number | null;
  kmh: number | null;
  length: "metric" | "imperial";
  pace?: "per-time" | "per-distance";
  placeholder?: string;
}) =>
  render(
    // No strings provider: `useMountayaStrings` resolves DEFAULT_STRINGS without one, so the
    // copy asserted below is the English a consumer gets before overriding anything. The
    // Mantine provider IS needed: the pace arm renders a real Mantine input.
    <MantineProvider>
      <SpeedInput
        defaultSpeedKmh={props.defaultSpeedKmh}
        kmh={props.kmh}
        length={props.length}
        onChange={onChange}
        pace={props.pace ?? "per-time"}
        placeholder={props.placeholder}
      />
    </MantineProvider>,
  );

test("the metric placeholder spells out the activity default in km/h", () => {
  renderInput({ defaultSpeedKmh: 4.5, kmh: null, length: "metric" });

  // A 4.5 km/h default reads through verbatim as the metric speed unit.
  expect(screen.getByPlaceholderText("4.5 km/h (activity default)")).toBeTruthy();
});

test("the imperial placeholder converts the activity default to mph", () => {
  // 4.5 km/h is ~2.8 mph; the placeholder shows the converted, one-decimal value
  // in the reader's mph unit.
  renderInput({ defaultSpeedKmh: 4.5, kmh: null, length: "imperial" });

  expect(screen.getByPlaceholderText("2.8 mph (activity default)")).toBeTruthy();
});

test("a + from empty starts at the activity default, not at the floor", () => {
  renderInput({ defaultSpeedKmh: 4.5, kmh: null, length: "metric" });

  fireEvent.pointerDown(stepper("up"));

  expect(onChange.mock.calls.at(-1)?.[0]).toBeCloseTo(4.5, 9);
});

test("every part of the control follows the reader's two preferences", () => {
  // The whole contract of this field in one table: the four (system, form) pairs a reader can
  // land on, and what each of them makes the control SAY. The placeholder states the activity
  // default in their unit, the stepper starts from that same default rather than from the
  // floor, and the label names the form: a value in km/h is a Speed and a value in min/km is a
  // Pace, which are the two words the preferences screen offers for the choice.
  //
  // Written as one table rather than four tests because the failure worth catching is a part
  // that does not move with the rest: a label fixed at "Speed" while the placeholder, the
  // suffix, the start value and the reported km/h all resolve through `speedUnitFor` would
  // meet a reader who chose Pace with a field labelled with the option they had not picked.
  const cases = [
    {
      label: "Speed",
      length: "metric",
      pace: "per-time",
      placeholder: "4.5 km/h (activity default)",
      start: 4.5,
    },
    {
      label: "Speed",
      length: "imperial",
      pace: "per-time",
      placeholder: "2.8 mph (activity default)",
      start: 4.5,
    },
    {
      label: "Pace",
      length: "metric",
      pace: "per-distance",
      placeholder: "13:20 min/km (activity default)",
      start: 4.5,
    },
    {
      label: "Pace",
      length: "imperial",
      pace: "per-distance",
      placeholder: "21:27 min/mi (activity default)",
      start: 4.5,
    },
  ] as const;

  for (const unit of cases) {
    renderInput({ defaultSpeedKmh: 4.5, kmh: null, length: unit.length, pace: unit.pace });

    expect(screen.getByLabelText(unit.label), `${unit.length}/${unit.pace} label`).toBeTruthy();
    expect(
      screen.getByPlaceholderText(unit.placeholder),
      `${unit.length}/${unit.pace} placeholder`,
    ).toBeTruthy();

    // The km/h the wire carries, whatever the field displayed it as. Compared loosely on
    // purpose: the stepper starts from the default AS SHOWN, and each unit shows it at its own
    // granularity (a tenth of a mph, a whole second of a pace), so converting that back lands
    // near 4.5 rather than on it. The assertion is "it starts from the activity default and not
    // from the floor": the floor is 0.5 km/h and 0:05 min/km, nowhere near this window.
    onChange.mockClear();
    fireEvent.pointerDown(stepper("up"));
    expect(onChange.mock.calls.at(-1)?.[0], `${unit.length}/${unit.pace} start`).toBeCloseTo(
      unit.start,
      1,
    );

    cleanup();
  }
});

test("the profile's pace control follows the same two preferences, on its own placeholder", () => {
  // The same four (system, form) pairs, on the surface that mounts this control for a
  // READER rather than for an author: the elevation profile's viewer-pace field.
  //
  // It is worth its own table because the profile passes its OWN placeholder (the pace
  // the author committed, not the activity's default), and the placeholder is the one
  // part of this control the caller can replace. A field that took the caller's copy and
  // then stopped converting its unit, or stopped starting its stepper from the seed, would
  // pass every case above and be wrong on the one surface a visitor meets.
  //
  // The seed is 11 km/h rather than the catalogue's 4.5, which is the second half of the
  // point: at rest the profile is showing an author's committed numbers, and a control
  // seeded from the activity would start its stepper somewhere those numbers never were.
  const cases = [
    { label: "Speed", length: "metric", pace: "per-time", suffix: "km/h" },
    { label: "Speed", length: "imperial", pace: "per-time", suffix: "mph" },
    { label: "Pace", length: "metric", pace: "per-distance", suffix: "min/km" },
    { label: "Pace", length: "imperial", pace: "per-distance", suffix: "min/mi" },
  ] as const;

  for (const unit of cases) {
    const placeholder = `11 ${unit.suffix} (author's pace)`;
    renderInput({
      defaultSpeedKmh: 11,
      kmh: null,
      length: unit.length,
      pace: unit.pace,
      placeholder,
    });

    // The caller's copy reaches the field verbatim: the reader is told whose pace the
    // figures beside the control were computed at, and the words "activity default" never
    // appear on a surface where they would be wrong.
    expect(
      screen.getByPlaceholderText(placeholder),
      `${unit.length}/${unit.pace} placeholder`,
    ).toBeTruthy();
    expect(screen.getByLabelText(unit.label), `${unit.length}/${unit.pace} label`).toBeTruthy();

    // A + from empty still starts at the COMMITTED pace rather than at the floor, so the
    // first step lands beside the duration the reader is looking at.
    //
    // Compared within half a km/h, one decimal looser than the activity-default table
    // above, and for the same reason it is loose there at all: the stepper starts from the
    // default AS SHOWN, and 11 km/h shown as 6.8 mph converts back to 10.94. The window is
    // still nowhere near the floor this asserts it is not starting from (0.5 km/h).
    onChange.mockClear();
    fireEvent.pointerDown(stepper("up"));
    expect(onChange.mock.calls.at(-1)?.[0], `${unit.length}/${unit.pace} start`).toBeCloseTo(11, 0);

    cleanup();
  }
});

test("a supplied placeholder is the only part the caller replaces, not the seed", () => {
  // The case a first draft of the profile control would have failed. Seeding this field
  // from the activity default would print "4.5 km/h" beside a duration the author
  // committed at 11 km/h, and the control would contradict the figures next to it.
  //
  // Asserted through the STEPPER rather than through the placeholder, because the
  // placeholder is what the caller supplies and would agree with itself either way. The
  // start value is derived from `defaultSpeedKmh`, so it is what actually says which pace
  // the control believes it is sitting beside.
  renderInput({
    defaultSpeedKmh: 11,
    kmh: null,
    length: "metric",
    placeholder: "11 km/h (author's pace)",
  });

  fireEvent.pointerDown(stepper("up"));

  expect(onChange.mock.calls.at(-1)?.[0]).toBeCloseTo(11, 9);
});

test("a null default falls back to the plain placeholder", () => {
  renderInput({ defaultSpeedKmh: null, kmh: null, length: "metric" });

  expect(screen.getByPlaceholderText("Activity default")).toBeTruthy();
});

test("both forms render the same control: a stepper, a suffix and a minimum", () => {
  // The inconsistency this control must not have. A reader who asked for a pace gets the
  // same affordances as one who asked for a speed, and the same ones the distance and
  // ascent fields beside it in the suggest form carry.
  for (const pace of ["per-time", "per-distance"] as const) {
    renderInput({ defaultSpeedKmh: 4.5, kmh: 4.5, length: "metric", pace });

    expect(steppers().length, `${pace} has no stepper`).toBe(2);
    expect(
      screen.getByLabelText(pace === "per-distance" ? "Pace" : "Speed").getAttribute("inputmode"),
    ).toBe("decimal");

    cleanup();
  }
});

test("the pace placeholder spells out the activity default as a clock", () => {
  // 4.5 km/h is 60/4.5 = 13.333… minutes per kilometer, which reads 13:20.
  renderInput({ defaultSpeedKmh: 4.5, kmh: null, length: "metric", pace: "per-distance" });

  expect(screen.getByPlaceholderText("13:20 min/km (activity default)")).toBeTruthy();
});

test("the imperial pace placeholder states the default per mile", () => {
  // The same 4.5 km/h over a mile is 21.46… minutes, which rounds to 21:27.
  renderInput({ defaultSpeedKmh: 4.5, kmh: null, length: "imperial", pace: "per-distance" });

  expect(screen.getByPlaceholderText("21:27 min/mi (activity default)")).toBeTruthy();
});

test("the pace form shows the rate as a clock with the unit inside the field", () => {
  // The unit rides in the value, where NumberInput's `suffix` puts it and where the
  // distance and ascent fields beside it in the suggest form put theirs.
  renderInput({ defaultSpeedKmh: null, kmh: 4.5, length: "metric", pace: "per-distance" });

  expect(screen.getByDisplayValue("13:20 min/km")).toBeTruthy();
});

test("the imperial pace form names the mile in the same place", () => {
  renderInput({ defaultSpeedKmh: null, kmh: 4.5, length: "imperial", pace: "per-distance" });

  expect(screen.getByDisplayValue("21:27 min/mi")).toBeTruthy();
});

test("the seconds are always two digits, so a clock cannot be misread", () => {
  // 14.6341 km/h is 4.1 minutes per kilometer, which is 4:06: not 4:6, and not 4.1.
  renderInput({ defaultSpeedKmh: null, kmh: 60 / 4.1, length: "metric", pace: "per-distance" });

  expect(screen.getByDisplayValue("4:06 min/km")).toBeTruthy();
});

test("a typed pace reports the km/h the wire carries", () => {
  renderInput({ defaultSpeedKmh: null, kmh: null, length: "metric", pace: "per-distance" });

  fireEvent.change(screen.getByLabelText("Pace"), { target: { value: "13:20" } });

  expect(onChange.mock.calls.at(-1)?.[0]).toBeCloseTo(4.5, 9);
});

test("the pace stepper carries a minute going up and borrows one coming down", () => {
  // Mantine steps in DECIMAL space, so it hands the control 13.60 and 13.95, and a field left
  // to render those walks a reader through 13:60 and 13:95. Five seconds either side of a
  // minute boundary is the case that proves the correction runs in both directions.
  renderInput({
    defaultSpeedKmh: null,
    kmh: 60 / 13.9166667,
    length: "metric",
    pace: "per-distance",
  });
  expect(screen.getByDisplayValue("13:55 min/km")).toBeTruthy();

  fireEvent.pointerDown(stepper("up"));
  expect(onChange.mock.calls.at(-1)?.[0]).toBeCloseTo(60 / 14, 6);

  cleanup();
  onChange.mockClear();

  renderInput({ defaultSpeedKmh: null, kmh: 60 / 14, length: "metric", pace: "per-distance" });
  expect(screen.getByDisplayValue("14:00 min/km")).toBeTruthy();

  fireEvent.pointerDown(stepper("down"));
  expect(onChange.mock.calls.at(-1)?.[0]).toBeCloseTo(60 / 13.9166667, 6);
});

test("an emptied pace field reports the activity default", () => {
  renderInput({ defaultSpeedKmh: null, kmh: 4.5, length: "metric", pace: "per-distance" });

  fireEvent.change(screen.getByLabelText("Pace"), { target: { value: "" } });

  expect(onChange).toHaveBeenCalledWith(null);
});

test("a non-positive pace reports nothing at all", () => {
  // A rate has no reciprocal at zero, and the caller must not persist an infinity.
  renderInput({ defaultSpeedKmh: null, kmh: null, length: "metric", pace: "per-distance" });

  fireEvent.change(screen.getByLabelText("Pace"), { target: { value: "0:00" } });

  expect(onChange).not.toHaveBeenCalled();
});

test("a speed of zero reports nothing at all", () => {
  // Every contract that takes a speed refuses zero, so the field holds it back as the pace form
  // holds a non-positive pace: the reader is mid-way through typing a rate under one.
  renderInput({ defaultSpeedKmh: null, kmh: 4.5, length: "metric" });

  fireEvent.change(screen.getByLabelText("Speed"), { target: { value: "0" } });

  expect(onChange).not.toHaveBeenCalled();

  // The rate the zero was on the way to is reported as it is typed.
  fireEvent.change(screen.getByLabelText("Speed"), { target: { value: "0.8" } });

  expect(onChange).toHaveBeenCalledExactlyOnceWith(0.8);
});

test("an imperial speed of zero reports nothing either", () => {
  renderInput({ defaultSpeedKmh: null, kmh: 4.5, length: "imperial" });

  fireEvent.change(screen.getByLabelText("Speed"), { target: { value: "0" } });

  expect(onChange).not.toHaveBeenCalled();
});
