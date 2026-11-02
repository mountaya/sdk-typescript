// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, waitFor } from "@testing-library/react";
import { createHighlighterCore } from "shiki/core";
import { afterEach, expect, test, vi } from "vitest";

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

const block = (code = SNIPPET) => (
  <MantineProvider env="test">
    <EmbedSnippetCode
      ariaLabel="Copy the snippet"
      code={code}
      copiedLabel="Copied"
      copyLabel="Copy"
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
