// @vitest-environment happy-dom

import { MantineProvider, Text } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { resolveStudioTheme } from "./mountayaStudioTheme.js";

afterEach(cleanup);

test("a label passed the `xxs` font size is written that step's variable under the published theme", () => {
  // Mantine builds the reference to a font size only for a key the theme's `fontSizes` carries,
  // and writes any other key as it stands. `font-size: xxs` is no font size, so the browser
  // drops it and the label is drawn at its parent's size.
  render(
    <MantineProvider theme={resolveStudioTheme()}>
      <Text fz="xxs">Ascent</Text>
    </MantineProvider>,
  );

  expect(screen.getByText("Ascent").getAttribute("style") ?? "").toContain(
    "font-size: var(--mantine-font-size-xxs)",
  );
});

test("a consumer's theme merged over the published one keeps the step", () => {
  render(
    <MantineProvider theme={resolveStudioTheme({ fontSizes: { md: "1.0625rem" } })}>
      <Text fz="xxs">Descent</Text>
    </MantineProvider>,
  );

  expect(screen.getByText("Descent").getAttribute("style") ?? "").toContain(
    "font-size: var(--mantine-font-size-xxs)",
  );
});
