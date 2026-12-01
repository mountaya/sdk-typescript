// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ZoneCreateMethod } from "@mountaya/studio";

import { elementTranslations } from "../../../test/studioLanguages.js";
import { ZoneMethodSelect } from "./ZoneMethodSelect.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

const renderControl = (props: {
  onChange?: (method: ZoneCreateMethod) => void;
  value?: ZoneCreateMethod;
}) =>
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider>
        <ZoneMethodSelect onChange={props.onChange ?? (() => {})} value={props.value ?? "draw"} />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

test("the group of methods is named by the field's label", () => {
  renderControl({});

  expect(screen.getByRole("radiogroup", { name: "Define by" })).toBeTruthy();
});

test("picking a method reports it", () => {
  const onChange = vi.fn();
  renderControl({ onChange });

  fireEvent.click(screen.getByText("Reachability"));

  expect(onChange).toHaveBeenCalledWith("reachability");
});
