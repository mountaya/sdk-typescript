// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { MountayaMap } from "@mountaya/elements";

/**
 * A drop made with a Maps key and without `@googlemaps/js-api-loader` installed.
 *
 * The loader is an optional peer, so npm installs none unasked, and its absence fails every
 * coverage check. A reader sees the handle bounce as it does where Google holds no imagery. The
 * developer who forgot the install has to be told apart from that, by the control they mounted:
 * through its `onError` when they gave one, and once in the development console when they did not.
 */

vi.mock("@googlemaps/js-api-loader", () => {
  // What a bundler leaves where the package is not installed: an import that rejects.
  throw new Error("Cannot find package '@googlemaps/js-api-loader'");
});

const fakeMap = (): MountayaMap => {
  const map = {
    getCamera: () => ({ bearing: 0, center: [6.86, 45.83], pitch: 0, zoom: 15 }),
    on: () => () => undefined,
    raw: {
      getContainer: () => ({
        getBoundingClientRect: () => ({ height: 600, left: 0, top: 0, width: 800 }),
      }),
    },
    removeLayer: () => undefined,
    setLayerVisibility: () => undefined,
    setStreetviewCoverage: () => undefined,
    unproject: (point: [number, number]): [number, number] => [point[0] / 100, point[1] / 100],
  };

  // A stand-in for the facade: it holds the members these cases reach and no other.
  return map as unknown as MountayaMap;
};

/**
 * The modules under test, loaded afresh for each case: the console line is written once per page,
 * so a case that inherited another's page would be told nothing.
 */
const load = async () => {
  const { MountayaElementsProvider } =
    await import("../../headless/providers/MountayaElementsProvider.js");
  const { StreetViewControl } = await import("./StreetViewControl.js");
  const loader = await import("../rules/streetViewLoader.js");

  return { loader, MountayaElementsProvider, StreetViewControl };
};

const handle = () => screen.getByRole("button", { name: "Street View" });

/** Drags the handle onto the map and lets the coverage check answer. */
const drop = async () => {
  fireEvent.pointerDown(handle(), { clientX: 100, clientY: 200, pointerId: 1 });
  fireEvent.pointerUp(handle(), { clientX: 400, clientY: 300, pointerId: 1 });
  await act(async () => {});
};

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("a drop with the optional peer missing", () => {
  test("reaches onError as the error that names the install, and still bounces", async () => {
    const { MountayaElementsProvider, StreetViewControl } = await load();
    const console_ = vi.spyOn(console, "error").mockImplementation(() => {});
    const onError = vi.fn<(error: Error) => void>();
    const onOpen = vi.fn();
    const onUnavailable = vi.fn();
    render(
      <MountayaElementsProvider map={fakeMap()}>
        <StreetViewControl
          googleMapsApiKey="key"
          onError={onError}
          onOpen={onOpen}
          onUnavailable={onUnavailable}
        />
      </MountayaElementsProvider>,
    );

    await drop();

    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]?.[0]?.name).toBe("MountayaElementsError");
    expect(onError.mock.calls[0]?.[0]?.message).toContain("@googlemaps/js-api-loader");
    // The reader is still answered: nothing opened here.
    expect(onOpen).not.toHaveBeenCalled();
    expect(onUnavailable).toHaveBeenCalledExactlyOnceWith("unavailable");
    expect(handle().getAttribute("data-bouncing")).toBe("true");
    // The host was told through its handler, so the console is left alone.
    expect(console_).not.toHaveBeenCalled();
  });

  test("with no onError, says so once in the development console, however many drops fail", async () => {
    const { MountayaElementsProvider, StreetViewControl } = await load();
    const console_ = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <MountayaElementsProvider map={fakeMap()}>
        <StreetViewControl googleMapsApiKey="key" onOpen={vi.fn()} />
      </MountayaElementsProvider>,
    );

    await drop();
    await drop();

    expect(console_).toHaveBeenCalledOnce();
    expect(console_.mock.calls[0]?.[0]).toContain("@googlemaps/js-api-loader");
  });

  test("a production build prints nothing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { MountayaElementsProvider, StreetViewControl } = await load();
    const console_ = vi.spyOn(console, "error").mockImplementation(() => {});
    const onUnavailable = vi.fn();
    render(
      <MountayaElementsProvider map={fakeMap()}>
        <StreetViewControl googleMapsApiKey="key" onOpen={vi.fn()} onUnavailable={onUnavailable} />
      </MountayaElementsProvider>,
    );

    await drop();

    expect(onUnavailable).toHaveBeenCalledExactlyOnceWith("unavailable");
    expect(console_).not.toHaveBeenCalled();
  });

  test("the published check still answers false, and throws nothing", async () => {
    // The studio's context menu asks whether to offer Street View at all. "We cannot tell" and
    // "there is nothing there" lead to the same menu, so the check folds both into one answer.
    const { loader } = await load();

    await expect(loader.checkStreetViewCoverage([6.88, 45.85], "key")).resolves.toBe(false);
  });
});
