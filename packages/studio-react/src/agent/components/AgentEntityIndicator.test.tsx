// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { collabLockKey, createUiStore, type UiStoreApi } from "@mountaya/studio";

import { studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { AgentEntityIndicator } from "./AgentEntityIndicator.js";

afterEach(cleanup);

// The badge is counted at the glyph it draws, so a case reads how often the badge rendered.
const glyphs = vi.hoisted(() => ({ agent: vi.fn() }));

vi.mock("../../internal/components/Glyph.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../internal/components/Glyph.js")>();

  return {
    ...actual,
    Glyph: (props: Parameters<typeof actual.Glyph>[0]) => {
      if (props.name === "agent") {
        glyphs.agent();
      }

      return actual.Glyph(props);
    },
  };
});

beforeEach(() => {
  glyphs.agent.mockClear();
});

/** mount draws the indicator of the segment `seg-1` over a studio holding `store`. */
const mount = (store: UiStoreApi) =>
  render(
    <MountayaElementsProvider>
      <MantineProvider env="test">
        <StudioProvider data={{ store }} i18n={{ language: "en", studioTranslations }}>
          <AgentEntityIndicator id="seg-1" kind="segment" />
        </StudioProvider>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

/** lock marks the entities the agent's run holds, as the run's mirror writes them. */
const lock = (store: UiStoreApi, ...keys: string[]) =>
  act(() => {
    store.setState({ agentEditLocks: Object.fromEntries(keys.map((key) => [key, true])) });
  });

test("an entity the agent does not hold draws nothing", () => {
  mount(createUiStore());

  expect(screen.queryByRole("img")).toBeNull();
  expect(glyphs.agent).not.toHaveBeenCalled();
});

test("an entity the agent holds draws a badge named by the co-pilot's sentence", () => {
  const store = createUiStore();
  mount(store);

  lock(store, collabLockKey("segment", "seg-1"));

  expect(
    screen.getByRole("img", { name: "The co-pilot is editing this. Try again when they're done." }),
  ).not.toBeNull();
});

test("a lock on another entity does not render the badge again", () => {
  const store = createUiStore();
  mount(store);
  lock(store, collabLockKey("segment", "seg-1"));
  const drawn = glyphs.agent.mock.calls.length;
  expect(drawn).toBeGreaterThan(0);

  lock(store, collabLockKey("segment", "seg-1"), collabLockKey("waypoint", "wp-1"));

  expect(glyphs.agent.mock.calls.length).toBe(drawn);
});
