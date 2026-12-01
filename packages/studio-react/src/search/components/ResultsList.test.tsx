// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { SearchSection } from "@mountaya/elements/search";
import { createUiStore } from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { ResultsList } from "./ResultsList.js";

/**
 * What a section in error says. A refused search round rejects with the refusal's `code` and
 * `detail` beside a message written for a log, and the list words the failure for a reader: the
 * server's own sentence where it sent one, the failure copy's sentence for the code otherwise.
 */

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

/** What a refused round writes for a log, which no reader is shown. */
const NARRATION = "studio.search.run: the search service answered 429";

/** The state of a section whose round failed. */
type FailedState = Extract<SearchSection["state"], { kind: "error" }>;

/** Mounts the list over one failed section, in `language`. */
const renderFailedSection = (failure: Omit<FailedState, "kind">, language: "en" | "fr" = "en") => {
  const store = createUiStore();
  const section: SearchSection = {
    id: "itineraries",
    results: [],
    state: { kind: "error", ...failure },
  };

  return render(
    <MantineProvider>
      <StudioProvider
        data={{
          activities: null,
          bus: studioToolBus(),
          context: fakeStudioToolContext({ ui: store }),
          store,
        }}
        i18n={{ language, studioTranslations }}
      >
        <ResultsList
          activeSection={section}
          listboxId="results"
          onRetry={vi.fn()}
          onSelect={vi.fn()}
          selectedIndex={0}
        />
      </StudioProvider>
    </MantineProvider>,
  );
};

test("a section in error shows its detail, the server's own sentence, and not the narration", () => {
  renderFailedSection({
    code: "rate-limited",
    detail: "Too many searches in a minute. Try again shortly.",
    message: NARRATION,
  });

  expect(screen.getByText("Too many searches in a minute. Try again shortly.")).toBeTruthy();
  expect(screen.queryByText(NARRATION)).toBeNull();
});

test.each(["en", "fr"] as const)(
  "a section in error with a code and no detail is worded from the failure copy, in %s",
  (language) => {
    renderFailedSection({ code: "rate-limited", message: NARRATION }, language);

    expect(screen.getByText(studioCopy[language].failure["rate-limited"])).toBeTruthy();
    expect(screen.queryByText(NARRATION)).toBeNull();
  },
);

test("an empty detail is read as none, and the code is worded", () => {
  renderFailedSection({ code: "forbidden", detail: "", message: NARRATION });

  expect(screen.getByText(studioStrings.en.failure.forbidden)).toBeTruthy();
});

test("a section in error that states no code and no detail says what the failure said", () => {
  // A branch the API reported failed carries the API's own sentence as its message.
  renderFailedSection({ message: "The points of interest are unavailable right now." });

  expect(screen.getByText("The points of interest are unavailable right now.")).toBeTruthy();
});

test("a code the studio's vocabulary does not hold leaves the section on what the failure said", () => {
  // The code is the transport's own text. One the failure copy has no sentence for words nothing.
  renderFailedSection({ code: "E_UPSTREAM", message: "The search could not be reached." });

  expect(screen.getByText("The search could not be reached.")).toBeTruthy();
});
