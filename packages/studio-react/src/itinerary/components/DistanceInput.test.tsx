// @vitest-environment happy-dom

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createUiStore, registerStudioTools, type StudioToolContext } from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

import { elementTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";

// The props the inner NumberInput receives, so a case reports a value the way the field does:
// react-number-format's own typing does not simulate reliably under happy-dom.
const numberInputProps = vi.fn<(props: Record<string, unknown>) => void>();

vi.mock("@mantine/core", () => ({
  NumberInput: (props: Record<string, unknown>) => {
    numberInputProps(props);

    return (
      <input aria-label={props.label as string} readOnly value={(props.value as string) ?? ""} />
    );
  },
}));

// Imported after the mock so DistanceInput binds to the stubbed NumberInput.
const { DistanceInput } = await import("./DistanceInput.js");

afterEach(cleanup);

beforeEach(() => {
  numberInputProps.mockClear();
  store.getState().openSuggest();
});

// The checking bus with every studio tool registered, over a store whose suggest session is
// open, so what the field dispatches is read off the session it wrote.
const bus = emptyStudioToolBus();
registerStudioTools(bus, createStudioHandlers());
const store = createUiStore();
const ctx: StudioToolContext = fakeStudioToolContext({
  bus,
  capabilities: new Set(["authenticated", "editor"]),
  ui: store,
});

const renderInput = (length: "metric" | "imperial", meters: number) =>
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
        <DistanceInput length={length} meters={meters} />
      </StudioProvider>
    </MountayaElementsProvider>,
  );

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

/** The distance the open suggest session holds, in meters. */
const sessionDistance = (): number | undefined => store.getState().suggestSession?.distanceMeters;

test("the field shows the session's meters in kilometers, to one decimal", () => {
  renderInput("metric", 12_340);

  expect(numberInputProps.mock.calls.at(-1)?.[0].value).toBe(12.3);
});

test("a metric distance is written to the session in meters", async () => {
  renderInput("metric", 10_000);

  await type(12.5);

  expect(sessionDistance()).toBe(12_500);
});

test("an imperial distance is written to the session in meters, converted from miles", async () => {
  renderInput("imperial", 10_000);

  await type(10);

  expect(sessionDistance()).toBeCloseTo(16_093.44, 2);
});

test("a cleared field writes nothing: the session keeps its last distance", async () => {
  renderInput("metric", 10_000);
  await type(12.5);

  await type("");

  expect(sessionDistance()).toBe(12_500);
});
