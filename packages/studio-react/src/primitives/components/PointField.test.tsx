// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { PointField } from "./PointField.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

const onBegin = vi.fn();

beforeEach(() => {
  onBegin.mockClear();
});

const renderField = (props: { armed: boolean; label?: string; point: [number, number] | null }) =>
  render(
    <MantineProvider>
      <PointField
        armed={props.armed}
        label={props.label ?? "Start point"}
        onBegin={onBegin}
        point={props.point}
      />
    </MantineProvider>,
  );

test("an unset point renders the label and the plain call to action, alone on the row", () => {
  renderField({ armed: false, point: null });

  // The label is the consumer's, and the row carries exactly one control: nothing
  // to clear before a point exists.
  expect(screen.getByText("Start point")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Set on map" })).toBeTruthy();
  expect(screen.getAllByRole("button")).toHaveLength(1);
});

test("the label is whatever the consumer names the point", () => {
  renderField({ armed: false, label: "Origin", point: null });

  // The same row serves a route endpoint and a zone's origin, so it holds no
  // vocabulary of its own.
  expect(screen.getByText("Origin")).toBeTruthy();
});

test("pressing the button while not armed asks the consumer to begin a pick", () => {
  renderField({ armed: false, point: null });

  fireEvent.click(screen.getByRole("button", { name: "Set on map" }));

  expect(onBegin).toHaveBeenCalledTimes(1);
});

test("a set point reads back its own coordinate instead of repeating the call to action", () => {
  renderField({ armed: false, point: [6.12, 45.9] });

  // The button's label IS the point (hemisphere-suffixed degrees, latitude first), so
  // the field states the place it holds rather than asking again for one.
  const button = screen.getByRole("button", { name: "45.9000°N 6.1200°E" });
  expect(screen.queryByText("Set on map")).toBeNull();

  // It is the resting state, not the armed one: no pulse, and a press still arms a
  // fresh pick, which from here is how a placed point is MOVED.
  expect(button.className).not.toContain("mtya-point-armed-pulse");
  fireEvent.click(button);
  expect(onBegin).toHaveBeenCalledTimes(1);
});

test("a set point carries no second control to unset it", () => {
  renderField({ armed: false, point: [6.12, 45.9] });

  // No point this row serves is unset from it (a route's start and end and a zone's
  // origin are each corrected by placing them again), so a placed point reads the same
  // single control an unset one does.
  expect(screen.getByRole("button", { name: "45.9000°N 6.1200°E" })).toBeTruthy();
  expect(screen.getAllByRole("button")).toHaveLength(1);
});

test("the armed button reads Positioning…, is disabled, and carries the pulse", () => {
  renderField({ armed: true, point: null });

  // Armed, the button label flips to "Positioning…" (the map is waiting for the click),
  // it is disabled (the map takes the next click), and carries the blue pulse.
  const button = screen.getByRole("button", { name: "Positioning…" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(button.className).toContain("mtya-point-armed-pulse");

  // The disabled button does not report a press: Escape and a map click, wired by
  // the picking hook, are the only ways out of the armed state.
  fireEvent.click(button);
  expect(onBegin).not.toHaveBeenCalled();
});

test("arming a point that is already set overrides its coordinate", () => {
  renderField({ armed: true, point: [6.12, 45.9] });

  // What the map is doing this instant outranks what it did a moment ago: the label is
  // the pending verb, not the placed point.
  expect(screen.getByRole("button", { name: "Positioning…" })).toBeTruthy();
  expect(screen.queryByText("45.9000°N 6.1200°E")).toBeNull();
});
