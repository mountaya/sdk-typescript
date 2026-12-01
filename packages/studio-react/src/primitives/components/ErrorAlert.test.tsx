// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { ErrorAlert } from "./ErrorAlert.js";
import { FormErrorAlert } from "./FormErrorAlert.js";
import { WarningAlert } from "./WarningAlert.js";

afterEach(cleanup);

const renderAlert = (ui: ReactNode) => render(<MantineProvider>{ui}</MantineProvider>);

/** glyphWidth reads the width the alert of the given text draws its glyph at. */
const glyphWidth = (text: string): string | null | undefined =>
  screen.getByText(text).closest('[role="alert"]')?.querySelector("svg")?.getAttribute("width");

test("renders the failure message under its title, as an alert region", () => {
  renderAlert(<ErrorAlert title="Export failed">The export could not be downloaded.</ErrorAlert>);

  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("Export failed");
  expect(alert.textContent).toContain("The export could not be downloaded.");
});

test("every alert draws its glyph at one size, so their text starts at one left edge", () => {
  // An alert's text stands beside its glyph, at the glyph's width and a gap. Two alerts one
  // under the other (a warning over a failure, in a form) whose glyphs differ by a step read
  // as two columns of text a hair apart.
  renderAlert(
    <>
      <ErrorAlert>The export could not be downloaded.</ErrorAlert>
      <WarningAlert>Store it somewhere safe.</WarningAlert>
      <FormErrorAlert message="Some details are invalid." />
    </>,
  );

  const failure = glyphWidth("The export could not be downloaded.");
  expect(failure).toBeTruthy();
  expect(glyphWidth("Store it somewhere safe.")).toBe(failure);
  expect(glyphWidth("Some details are invalid.")).toBe(failure);
});
