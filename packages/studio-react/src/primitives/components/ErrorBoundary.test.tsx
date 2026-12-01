// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, type MockInstance, test, vi } from "vite-plus/test";

import { ErrorBoundary } from "./ErrorBoundary.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

/**
 * Bomb throws on render while `explode` is true and renders normally once a parent
 * flips it false, so a test can drive the boundary into its caught state and then
 * out of it through reset.
 */
const Bomb = ({ explode }: { explode: boolean }) => {
  if (explode) {
    throw new Error("boom");
  }

  return <div>recovered</div>;
};

/**
 * The calls a spy on `console.error` saw that carry anything but Bomb's error. React reports each
 * error a boundary catches there, and a test that silences the report of its own fixture holds
 * this to empty, so an error it did not plant still fails it.
 */
const otherThanBomb = (spy: MockInstance<typeof console.error>) =>
  spy.mock.calls.filter(
    (call) => !call.some((arg: unknown) => arg instanceof Error && arg.message === "boom"),
  );

test("renders its children while nothing throws", () => {
  render(
    <ErrorBoundary fallback={() => <div>fallback</div>}>
      <div>safe child</div>
    </ErrorBoundary>,
  );

  expect(screen.getByText("safe child")).toBeTruthy();
});

test("renders the fallback and reports the error when a child throws", () => {
  const onError = vi.fn();
  // React reports the error the boundary caught on console.error, and the throw is the fixture.
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  render(
    <ErrorBoundary fallback={() => <div>fallback shown</div>} onError={onError}>
      <Bomb explode />
    </ErrorBoundary>,
  );

  expect(screen.getByText("fallback shown")).toBeTruthy();
  expect(onError).toHaveBeenCalledOnce();
  expect(consoleError).toHaveBeenCalled();
  expect(otherThanBomb(consoleError)).toEqual([]);
});

test("the fallback reset clears the error so the subtree recovers", () => {
  // React reports the error the boundary caught on console.error, and the throw is the fixture.
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  // The harness stops the child throwing before pressing reset, so the re-render
  // after the boundary clears succeeds and the recovered child shows.
  const Harness = () => {
    const [explode, setExplode] = useState(true);

    return (
      <ErrorBoundary
        fallback={(reset) => (
          <button
            onClick={() => {
              setExplode(false);
              reset();
            }}
            type="button"
          >
            retry
          </button>
        )}
      >
        <Bomb explode={explode} />
      </ErrorBoundary>
    );
  };

  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "retry" }));

  expect(screen.getByText("recovered")).toBeTruthy();
  expect(consoleError).toHaveBeenCalled();
  expect(otherThanBomb(consoleError)).toEqual([]);
});
