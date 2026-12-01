// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { UseSearchOptions } from "@mountaya/elements-react";
import { createStaticViewer, createUiStore, type StudioToolContext } from "@mountaya/studio";

import type { StudioContextValue } from "../../headless/providers/studio.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { WithStudioHostRegistry } from "../../testing/hostRegistry.js";
import { SearchTab } from "./SearchTab.js";

/**
 * What the search asks in. The Data API answers every search in the language it is asked in, so
 * a reader who reads the studio in German and is handed English place names is reading a search
 * that never asked in German. The tab reads the language off the viewer's preferences and hands
 * the search the Data API's spelling of it.
 */

const dispatch = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as StudioContextValue["bus"];

// The options each render hands the search, recorded rather than run: what this suite is about is
// the question the tab asks, and running the fan-out would need a transport and a map.
const asked = vi.hoisted(() => ({ options: [] as UseSearchOptions[] }));

vi.mock("@mountaya/elements-react", async () => ({
  ...(await vi.importActual<typeof import("@mountaya/elements-react")>("@mountaya/elements-react")),
  useSearch: (options: UseSearchOptions) => {
    asked.options.push(options);

    return {
      retry: () => {},
      snapshot: { fallbackActive: false, isSearching: false, roundsSettled: 0, sections: [] },
    };
  },
  useSearchKeyboard: () => ({ onKeyDown: () => {}, rowCount: 0 }),
}));

/**
 * renderFor mounts the tab for a reader whose preferences name `language`, inside the stack it
 * reads through, and answers the language the search was last asked in.
 */
const renderFor = (language: string | undefined): string | undefined => {
  const viewer = createStaticViewer({
    getPreferences: () => (language === undefined ? null : { language }),
  });
  const context = { viewer } as unknown as StudioToolContext;

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus, context, store: createUiStore() }}>
        <WithStudioHostRegistry>
          <SearchTab />
        </WithStudioHostRegistry>
      </StudioProvider>
    </MantineProvider>,
  );

  return asked.options.at(-1)?.language;
};

beforeEach(() => {
  asked.options.length = 0;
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test.each([
  ["de", "DE"],
  ["es", "ES"],
  ["it", "IT"],
  ["ja", "JA"],
  ["zh", "ZH"],
])("a reader who reads %s searches in %s", (language, expected) => {
  expect(renderFor(language)).toBe(expected);
});

test("a regional tag searches in its language", () => {
  // `fr-CH` is French as Switzerland writes it, and the Data API names places in French.
  expect(renderFor("fr-CH")).toBe("FR");
  cleanup();
  expect(renderFor("de_AT")).toBe("DE");
});

test("a reader with no language, or one the Data API does not answer in, searches in English", () => {
  expect(renderFor(undefined)).toBe("EN");
  cleanup();
  expect(renderFor("pt")).toBe("EN");
});
