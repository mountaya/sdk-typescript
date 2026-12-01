// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { elementTranslations } from "../../../test/studioLanguages.js";

/** fieldRenders counts the date fields that rendered, which is what asks for the calendar's chunk. */
const fieldRenders = vi.hoisted(() => ({ count: 0 }));

// The date field is stood in by one that counts its renders: the real one asks for the picker's
// chunk as it renders, shown or folded away, and that request is what a closed window must not
// make.
vi.mock("../../primitives/components/DateTimeInput.js", () => ({
  DateTimeInput: ({ label }: { label: string }) => {
    fieldRenders.count += 1;

    return <span>{label}</span>;
  },
}));

const { ZoneAvailabilityFields } = await import("./ZoneAvailabilityFields.js");

// The vitest config sets `globals: false`, so cleanup is registered here.
afterEach(cleanup);

beforeEach(() => {
  fieldRenders.count = 0;
});

const fields = (windowOpen: boolean, startAt: Date | null = null) => (
  <MountayaElementsProvider language="en" translations={elementTranslations}>
    <MantineProvider env="test">
      <ZoneAvailabilityFields
        endAt={null}
        onEndChange={() => undefined}
        onStartChange={() => undefined}
        onWindowToggle={() => undefined}
        startAt={startAt}
        windowOpen={windowOpen}
      />
    </MantineProvider>
  </MountayaElementsProvider>
);

test("a window that was never opened renders no date field", () => {
  // Most zones apply from the moment they exist, so most forms never show the bounds, and a
  // field that renders asks for the calendar's chunk whether or not anyone sees it.
  render(fields(false));

  screen.getByRole("switch", { name: /Availability/ });
  expect(fieldRenders.count).toBe(0);
  expect(screen.queryByText("Start")).toBeNull();
  expect(screen.queryByText("End")).toBeNull();
});

test("opening the window renders both bounds, and closing it keeps them to fold", () => {
  const view = render(fields(false));

  view.rerender(fields(true));

  screen.getByText("Start");
  screen.getByText("End");

  // The collapse folds what it holds, so the bounds are still there to animate away.
  view.rerender(fields(false));

  screen.getByText("Start");
  screen.getByText("End");
});

test("a zone that carries a window opens with its bounds rendered", () => {
  render(fields(true, new Date("2026-03-01T08:00:00Z")));

  screen.getByText("Start");
  screen.getByText("End");
});
