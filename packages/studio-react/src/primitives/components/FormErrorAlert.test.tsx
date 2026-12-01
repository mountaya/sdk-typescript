// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { FormErrorAlert } from "./FormErrorAlert.js";

/**
 * The alert a form shows its one error in: nothing while there is nothing to say.
 */

afterEach(cleanup);

describe("FormErrorAlert", () => {
  it("renders one alert that holds the message", () => {
    render(
      <MantineProvider>
        <FormErrorAlert message="The name is already taken." />
      </MantineProvider>,
    );

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toBe("The name is already taken.");
  });

  it.each([
    ["no message", null],
    ["an empty message", ""],
  ])("renders nothing for %s", (_what, message) => {
    const { container } = render(
      <MantineProvider>
        <FormErrorAlert message={message} />
      </MantineProvider>,
    );

    expect(screen.queryByRole("alert")).toBeNull();
    // Mantine's provider writes a style element and no markup of its own.
    expect(container.querySelector("div")).toBeNull();
  });

  it("shows the message that replaced another, and nothing once it is cleared", () => {
    const tree = (message: string | null) => (
      <MantineProvider>
        <FormErrorAlert message={message} />
      </MantineProvider>
    );
    const view = render(tree("First refusal."));

    view.rerender(tree("Second refusal."));
    expect(screen.getByRole("alert").textContent).toBe("Second refusal.");

    view.rerender(tree(null));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
