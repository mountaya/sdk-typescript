// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { WarningAlert } from "./WarningAlert.js";

afterEach(cleanup);

const renderAlert = (ui: ReactNode) => render(<MantineProvider>{ui}</MantineProvider>);

test("renders the caution message", () => {
  renderAlert(<WarningAlert>Store it somewhere safe.</WarningAlert>);

  expect(screen.getByText("Store it somewhere safe.")).toBeTruthy();
});

test("renders as an alert region", () => {
  renderAlert(<WarningAlert>Heads up.</WarningAlert>);

  expect(screen.getByRole("alert")).toBeTruthy();
});
