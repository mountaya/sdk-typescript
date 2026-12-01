// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, waitFor } from "@testing-library/react";
import { createHighlighterCore } from "shiki/core";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { EmbedSnippetCode } from "./EmbedSnippetCode.js";

// The highlighter's factory runs as it is, and is observed: the block asks for it through a
// dynamic import, and a case counts how often it was built.
vi.mock("shiki/core", async (importOriginal) => {
  const shiki = await importOriginal<typeof import("shiki/core")>();

  return { ...shiki, createHighlighterCore: vi.fn(shiki.createHighlighterCore) };
});

// The vitest config sets `globals: false`, so cleanup is registered here.
afterEach(cleanup);

const SNIPPET =
  '<div id="mountaya-embed"></div>\n<script async src="https://app.test/e.js"></script>';

/** The module a table's snippet is: enough of one for the grammar to have something to colour. */
const MODULE = [
  'import { ItinerarySegmentTable } from "@mountaya/elements-react/elements";',
  "",
  "export const SegmentTable = () => (",
  '  <ItinerarySegmentTable itineraryId="itinerary-1" surface="published" />',
  ");",
].join("\n");

const block = (code = SNIPPET, language: "html" | "text" | "tsx" = "html") => (
  <MantineProvider env="test">
    <EmbedSnippetCode
      ariaLabel="Copy the snippet"
      code={code}
      copiedLabel="Copied"
      copyLabel="Copy"
      language={language}
    />
  </MantineProvider>
);

/** highlighted reports whether the mounted block shows tokens, which only a highlighter writes. */
const highlighted = (container: HTMLElement): boolean =>
  container.querySelector("pre span[style]") !== null;

test("every block shares one highlighter, built by the first that highlights", async () => {
  // The wizard mounts the block once per open, and a highlighter compiles its grammar when it
  // is built. Built per mount, the tenth open also meets shiki's own warning about instances.
  const first = render(block());
  await waitFor(() => expect(highlighted(first.container)).toBe(true));

  const second = render(block('<div id="other"></div>'));
  await waitFor(() => expect(highlighted(second.container)).toBe(true));

  first.unmount();
  const third = render(block());
  await waitFor(() => expect(highlighted(third.container)).toBe(true));

  expect(vi.mocked(createHighlighterCore)).toHaveBeenCalledTimes(1);
});

test("a React module is coloured by a grammar of its own, on the highlighter the blocks share", async () => {
  // The highlighter is built with the hosted map's grammar alone. A table's module asks for its
  // own the first time a block shows one, so a publisher who embeds the map never fetches it.
  const built = vi.mocked(createHighlighterCore).mock.calls.length;
  const { container } = render(block(MODULE, "tsx"));

  await waitFor(() => expect(highlighted(container)).toBe(true));

  expect(container.querySelector("pre")?.textContent).toBe(MODULE);
  // No second highlighter: the grammar joins the one already built.
  expect(vi.mocked(createHighlighterCore).mock.calls.length).toBeLessThanOrEqual(
    Math.max(built, 1),
  );
});

test("a command a reader runs is drawn as it is written, with no grammar to colour it", async () => {
  const command = "npm install @mountaya/elements-react @mountaya/elements @mountaya/client";
  const html = render(block());
  await waitFor(() => expect(highlighted(html.container)).toBe(true));

  // The highlighter has resolved by now, so a block left plain is plain by its language and
  // not for want of time.
  const { container } = render(block(command, "text"));
  await waitFor(() => expect(container.querySelector("pre")?.textContent).toBe(command));

  expect(highlighted(container)).toBe(false);
});

test("the block's one copy control is the studio's own, named by its caller", () => {
  const { container, getByRole } = render(block());

  expect(getByRole("button", { name: "Copy the snippet" })).toBeTruthy();
  // The code-highlight package's own copy control is switched off, so there is one way to
  // copy, and it reads like every other copy button of the studio.
  expect(container.querySelector(".mantine-CodeHighlight-control")).toBeNull();
  expect(
    [...container.querySelectorAll("button")].filter((button) =>
      /copy/i.test(`${button.getAttribute("aria-label") ?? ""} ${button.textContent ?? ""}`),
    ),
  ).toHaveLength(1);
});
