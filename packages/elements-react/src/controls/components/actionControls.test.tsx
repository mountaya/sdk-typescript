// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import { DirectionsControl, DownloadControl } from "./ActionControls.js";

/**
 * The two controls that ask the application to do something rather than driving the map.
 *
 * What is worth pinning is exactly the way they differ from the rest of the set: they carry
 * no default, and they do not go inert without a map.
 */

const withoutMap = (children: ReactNode) => (
  <MountayaElementsProvider map={null}>{children}</MountayaElementsProvider>
);

// Explicit, because auto-cleanup only runs when vitest globals are enabled and they are not
// here. Without it every render stacks in the same document and getByRole finds two.
afterEach(cleanup);

describe("action controls", () => {
  test("a press calls the handler", () => {
    const onClick = vi.fn();
    render(withoutMap(<DownloadControl onClick={onClick} />));

    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test("stays live with no map, unlike every control that drives one", () => {
    // The distinction is the point. A zoom button without a map has nothing to zoom, so it
    // renders inert. These export and itinerary what the APPLICATION holds, which it holds
    // whether or not the canvas has finished loading: going inert would make a working
    // action look broken for as long as the tiles take.
    const onClick = vi.fn();
    render(withoutMap(<DirectionsControl onClick={onClick} />));

    const button = screen.getByRole("button", { name: "Directions" });

    expect((button as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(button);

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test("disabled is the caller's to set, and suppresses the press", () => {
    const onClick = vi.fn();
    render(withoutMap(<DownloadControl disabled onClick={onClick} />));

    fireEvent.click(screen.getByRole("button", { name: "Download" }));

    expect(onClick).not.toHaveBeenCalled();
  });

  test("each carries its own glyph and accessible name", () => {
    // They share a body, so a wiring slip would render two identical buttons, which reads
    // as a duplicate control rather than as a bug.
    render(
      withoutMap(
        <>
          <DownloadControl onClick={vi.fn()} />
          <DirectionsControl onClick={vi.fn()} />
        </>,
      ),
    );

    expect(screen.getByRole("button", { name: "Download" }).getAttribute("data-mtya-control")).toBe(
      "download",
    );
    expect(
      screen.getByRole("button", { name: "Directions" }).getAttribute("data-mtya-control"),
    ).toBe("directions");
  });
});
