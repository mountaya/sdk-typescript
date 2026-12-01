// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ActivityEntry } from "@mountaya/elements/agent";
import { studioStrings } from "@mountaya/studio/strings";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { ActivityRow } from "./ActivityRow.js";

/**
 * What a settled row says on its one line. The label is the tool's own summary, and a tool may
 * answer an empty one, so each text of the chain is read as absent where it says nothing: a row
 * is never blank.
 */

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

/** A settled action that states nothing but what a case names. */
const settledAction = (stated: Partial<ActivityEntry>): ActivityEntry => ({
  abandonedReason: null,
  error: null,
  id: "action-1",
  input: null,
  label: null,
  name: null,
  recovery: null,
  role: "activity",
  status: "ok",
  ...stated,
});

/** The one line a row of this action draws, in `language`. */
const lineOf = (stated: Partial<ActivityEntry>, language: "en" | "fr" = "en"): string => {
  const view = render(
    <MantineProvider>
      <StudioProvider i18n={{ language, studioTranslations }}>
        <ActivityRow entry={settledAction(stated)} />
      </StudioProvider>
    </MantineProvider>,
  );
  const line = view.container.querySelector(".mtya-activity-row-label")?.textContent ?? "";
  view.unmount();

  return line;
};

test("an action whose summary is empty reads as its tool's name, and never as a blank row", () => {
  // A tool that answers `summary: ""` settles a row whose label is the empty string.
  expect(lineOf({ label: "", name: "studio.map.flyTo" })).toBe("studio.map.flyTo");
  expect(lineOf({ label: "   ", name: "studio.map.flyTo" })).toBe("studio.map.flyTo");
});

test.each(["en", "fr"] as const)(
  "an action that states no text at all reads as its outcome, in %s",
  (language) => {
    const words = studioCopy[language].prompt;

    expect(lineOf({ label: "" }, language)).toBe(words.activityDone);
    expect(lineOf({ label: "", name: "" }, language)).toBe(words.activityDone);
    expect(lineOf({ error: "", label: "", status: "error" }, language)).toBe(words.activityFailed);
  },
);

test("a failed action reads the first line of its error that says something", () => {
  expect(
    lineOf({ error: "\n  \nThe route could not be computed.\nat step 3", status: "error" }),
  ).toBe("The route could not be computed.");
});

test("an action that states its texts reads as it did: the summary, then the error, then the name", () => {
  // The control for the cases above: a text that says something is the line.
  expect(lineOf({ label: "Flew to Chamonix.", name: "studio.map.flyTo" })).toBe(
    "Flew to Chamonix.",
  );
  expect(lineOf({ error: "No route.\nsecond line", name: "studio.route", status: "error" })).toBe(
    "No route.",
  );
  expect(lineOf({ name: "studio.map.flyTo" })).toBe("studio.map.flyTo");
  expect(lineOf({ abandonedReason: "timeout", status: "abandoned" })).toBe(
    studioStrings.en.prompt.activityNoResponse,
  );
});

test.each(["en", "fr"] as const)(
  "a running action that states no name reads as an action in progress, in %s",
  (language) => {
    const words = studioCopy[language].prompt;
    const view = render(
      <MantineProvider>
        <StudioProvider i18n={{ language, studioTranslations }}>
          <ActivityRow entry={settledAction({ name: null, status: "running" })} />
        </StudioProvider>
      </MantineProvider>,
    );

    expect(view.container.querySelector(".mtya-activity-row-label")?.textContent).toBe(
      words.activityRunning,
    );
    expect(view.getByRole("img", { name: words.activityRunning })).toBeTruthy();
  },
);
