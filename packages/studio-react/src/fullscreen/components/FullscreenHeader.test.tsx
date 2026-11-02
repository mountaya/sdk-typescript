// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { FullscreenHeader, type FullscreenHeaderProps } from "./FullscreenHeader.js";

/**
 * The header of a full-screen surface: its title, the subject it is about once there is one, a
 * centred slot and the close button.
 */

afterEach(cleanup);

const mount = (props: Partial<FullscreenHeaderProps> = {}) =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <FullscreenHeader
          closeLabel="Close the wizard"
          onClose={() => {}}
          title="Export"
          {...props}
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

test("states the title as the surface's heading", () => {
  mount();

  expect(screen.getByRole("heading", { level: 2, name: "Export" })).toBeTruthy();
});

test("shows the subject after a separator, and neither while there is no subject", () => {
  const withSubject = mount({ subject: "Tour du Mont Blanc" });
  const subject = withSubject.container.querySelector(".mtya-fullscreen-header-subject");
  expect(subject?.textContent).toBe("·Tour du Mont Blanc");
  cleanup();

  for (const absent of [undefined, null, ""]) {
    const { container } = mount({ subject: absent });
    expect(container.querySelector(".mtya-fullscreen-header-subject")).toBeNull();
    expect(container.textContent).not.toContain("·");
    cleanup();
  }
});

test("the close button carries closeLabel and calls onClose once per press", () => {
  const onClose = vi.fn();
  mount({ onClose });

  fireEvent.click(screen.getByRole("button", { name: "Close the wizard" }));

  expect(onClose).toHaveBeenCalledTimes(1);
});

test("renders its children between the title and the close button", () => {
  const { container } = mount({ children: <nav aria-label="Steps">Format</nav> });

  const order = [...container.querySelectorAll("h2, nav, button")].map((node) => node.tagName);
  expect(order).toEqual(["H2", "NAV", "BUTTON"]);
  expect(screen.getByRole("navigation", { name: "Steps" }).textContent).toBe("Format");
});
