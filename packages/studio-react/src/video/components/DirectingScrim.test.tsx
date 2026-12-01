// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

// The scrim reads the provider's live `directing` flag through useDirectorChat; a
// mutable holder lets each test drive that flag without standing up a real director
// session (which would build an SSE transport + agent).
const chat = vi.hoisted(() => ({ directing: false }));

vi.mock("../providers/DirectorChatProvider.js", () => ({
  useDirectorChat: () => chat,
}));

const { DirectingScrim } = await import("./DirectingScrim.js");

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

const renderScrim = () =>
  render(
    <MantineProvider>
      <DirectingScrim />
    </MantineProvider>,
  );

test("renders nothing while the director is idle", () => {
  chat.directing = false;
  const { container } = renderScrim();

  // Idle: the scrim leaves the tree entirely rather than dimming with opacity, so
  // no Overlay is rendered (the MantineProvider's own injected style tag aside).
  expect(container.querySelector(".mantine-Overlay-root")).toBeNull();
});

test("renders the dimming overlay while the director is directing", () => {
  chat.directing = true;
  const { container } = renderScrim();

  // Directing: a bare Mantine Overlay fills the anchor; it carries no Stop (the
  // single Stop lives on the stage indicator), so only the overlay root renders.
  expect(container.querySelector(".mantine-Overlay-root")).toBeTruthy();
});
