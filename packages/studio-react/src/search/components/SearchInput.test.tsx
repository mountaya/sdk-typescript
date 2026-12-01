// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { SearchInput } from "./SearchInput.js";

/**
 * renderInput mounts the bar inside Mantine and the elements provider (the copy its
 * placeholder and clear label resolve through) with stub handlers, returning the onChange spy
 * the clear assertions read so a test names only the props it overrides.
 */
const renderInput = (props: { open?: boolean; value: string }) => {
  const onChange = vi.fn();
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <SearchInput
          listboxId="results"
          onChange={onChange}
          onKeyDown={vi.fn()}
          open={props.open ?? false}
          value={props.value}
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  return { onChange };
};

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("the clear control shows only once the field has content", () => {
  renderInput({ value: "" });

  expect(screen.queryByLabelText("Clear search")).toBeNull();
});

test("the Mantine CloseButton clears the value when clicked", () => {
  const { onChange } = renderInput({ value: "Chamonix" });

  const clear = screen.getByLabelText("Clear search");
  fireEvent.click(clear);

  // The default Mantine CloseButton drives the clear, emitting the empty value
  // back to the owner so the search effect re-runs against it.
  expect(onChange).toHaveBeenCalledWith("");
});
