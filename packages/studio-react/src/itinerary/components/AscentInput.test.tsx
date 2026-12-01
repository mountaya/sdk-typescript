// @vitest-environment happy-dom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createUiStore, registerStudioTools, type StudioToolContext } from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

import { elementTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";

// Capture the props the inner NumberInput receives so the empty-input stepper seed
// (startValue) can be asserted exactly: startValue is a behavioral prop with no DOM
// reflection, and react-number-format's stepper pointer interaction does not
// simulate reliably under happy-dom.
const numberInputProps = vi.fn<(props: Record<string, unknown>) => void>();

vi.mock("@mantine/core", () => ({
  NumberInput: (props: Record<string, unknown>) => {
    numberInputProps(props);

    return (
      <input aria-label={props.label as string} readOnly value={(props.value as string) ?? ""} />
    );
  },
}));

// Imported after the mock so AscentInput binds to the stubbed NumberInput.
const { AscentInput } = await import("./AscentInput.js");

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

beforeEach(() => {
  numberInputProps.mockClear();
  store.getState().openSuggest();
});

// The control reaches the bus through the studio's own dispatcher, so the harness mounts the
// provider that carries one: the checking bus with every studio tool registered, over a store
// whose suggest session is open, so what the field dispatches is read off the session it wrote.
const bus = emptyStudioToolBus();
registerStudioTools(bus, createStudioHandlers());
const store = createUiStore();
const ctx: StudioToolContext = fakeStudioToolContext({
  bus,
  capabilities: new Set(["authenticated", "editor"]),
  ui: store,
});

/** Reports `value` as the field would on a change, and lets the dispatch land. */
const type = async (value: number | string): Promise<void> => {
  const onChange = numberInputProps.mock.calls.at(-1)?.[0].onChange as
    | ((next: number | string) => void)
    | undefined;
  if (onChange === undefined) {
    throw new Error("the field handed its input no onChange");
  }

  await act(async () => {
    onChange(value);
  });
};

/** The ascent the open suggest session holds, in meters, or null for none. */
const sessionAscent = (): number | null | undefined =>
  store.getState().suggestSession?.ascentMeters;

const renderInput = (length: "metric" | "imperial") =>
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
        <AscentInput length={length} meters={null} />
      </StudioProvider>
    </MountayaElementsProvider>,
  );

test("the metric stepper starts from 50 m", () => {
  renderInput("metric");

  // A + from empty climbs from 50 m, not the 0 floor.
  expect(numberInputProps.mock.calls.at(-1)?.[0].startValue).toBe(50);
});

test("the imperial stepper starts from 50 m expressed in feet (~164 ft)", () => {
  renderInput("imperial");

  // 50 m is ~164 ft, so the empty-input stepper seed is 164 in the reader's unit.
  expect(numberInputProps.mock.calls.at(-1)?.[0].startValue).toBe(164);
});

test("a metric ascent is written to the session in meters as typed", async () => {
  renderInput("metric");

  await type(500);

  expect(sessionAscent()).toBe(500);
});

test("an imperial ascent is written to the session in meters, converted from feet", async () => {
  renderInput("imperial");

  await type(500);

  expect(sessionAscent()).toBeCloseTo(152.4, 6);
});

test("a cleared field writes no ascent, which is not an ascent of zero", async () => {
  renderInput("metric");
  await type(500);

  await type("");

  expect(sessionAscent()).toBeNull();
});
