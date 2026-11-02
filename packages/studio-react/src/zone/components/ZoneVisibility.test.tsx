// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  createUiStore,
  type StudioCapability,
  type StudioToolContext,
  type ToolResult,
} from "@mountaya/studio";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { elementTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { ZoneVisibility } from "./ZoneVisibility.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

const bus = studioToolBus();
let dispatch = vi.spyOn(bus, "dispatch");

/** What the stubbed update answers, as the next case sets it. */
let updateAnswer: ToolResult = { ok: true, summary: "Updated." };

beforeEach(() => {
  updateAnswer = { ok: true, summary: "Updated." };
  // Bound before the spy is set, so every other verb reaches the bus itself.
  const real = bus.dispatch.bind(bus);
  dispatch = vi.spyOn(bus, "dispatch");
  // The update needs a persistence seam this harness does not wire, so it is answered here;
  // every other verb, the map alert among them, runs as the studio runs it.
  dispatch.mockImplementation((ctx, name, input) =>
    name === "studio.zone.update"
      ? Promise.resolve(updateAnswer as never)
      : real(ctx, name as never, input as never),
  );
});

const renderControl = (props: { disabled?: boolean; isPrivate?: boolean } = {}) => {
  const store = createUiStore();
  const ctx: StudioToolContext = fakeStudioToolContext({
    bus,
    // The map alert a refusal lands on is shown under the embedding grant.
    capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding"]),
    ui: store,
  });

  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider env="test">
        <StudioProvider data={{ bus, context: ctx, store }}>
          <ZoneVisibility
            disabled={props.disabled ?? false}
            isPrivate={props.isPrivate ?? true}
            zoneId="zone-1"
          />
        </StudioProvider>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

  return { store };
};

/** sentUpdates are the visibility writes the control dispatched. */
const sentUpdates = () =>
  dispatch.mock.calls
    .filter(([, name]) => name === "studio.zone.update")
    .map(([, , input]) => input);

test("a flip to public asks first and writes nothing until it is acknowledged", async () => {
  renderControl();

  fireEvent.click(screen.getByText("Public"));

  // Making a zone public changes what every publishable key reading the collections draws, so
  // the consequence is stated, and the confirm is held shut until it is acknowledged.
  expect(await screen.findByText("Make this zone public")).not.toBeNull();
  expect((screen.getByRole("button", { name: "Make public" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(sentUpdates()).toEqual([]);

  fireEvent.click(
    screen.getByLabelText(
      "I understand anonymous visitors will see this zone once it is published.",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Make public" }));

  await waitFor(() => expect(sentUpdates()).toEqual([{ isPrivate: false, zoneId: "zone-1" }]));
});

test("a flip to private takes the private wording", async () => {
  renderControl({ isPrivate: false });

  fireEvent.click(screen.getByText("Private"));

  expect(await screen.findByText("Make this zone private")).not.toBeNull();
  fireEvent.click(
    screen.getByLabelText("I understand collection embeds will stop showing this zone."),
  );
  fireEvent.click(screen.getByRole("button", { name: "Make private" }));

  await waitFor(() => expect(sentUpdates()).toEqual([{ isPrivate: true, zoneId: "zone-1" }]));
});

test("a flip the reader backs out of writes nothing", async () => {
  renderControl();

  fireEvent.click(screen.getByText("Public"));
  await screen.findByText("Make this zone public");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  await waitFor(() => expect(screen.queryByText("Make this zone public")).toBeNull());
  expect(sentUpdates()).toEqual([]);
});

test("a refused flip says why on the map's alert", async () => {
  updateAnswer = {
    code: "forbidden",
    detail: "Only an admin can change who sees this zone.",
    error: "update zone: 403",
    ok: false,
  };
  const { store } = renderControl();

  fireEvent.click(screen.getByText("Public"));
  await screen.findByText("Make this zone public");
  fireEvent.click(
    screen.getByLabelText(
      "I understand anonymous visitors will see this zone once it is published.",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Make public" }));

  // The dialog has closed and the control stays private: the reason is said where the panel's
  // other refusals land.
  await waitFor(() =>
    expect(store.getState().mapAlert?.message).toBe("Only an admin can change who sees this zone."),
  );
});

test("a reader who may change nothing reads the visibility with both segments frozen", () => {
  renderControl({ disabled: true });

  const radios = Array.from(document.querySelectorAll<HTMLInputElement>("input[type=radio]"));
  expect(radios.length).toBe(2);
  expect(radios.every((radio) => radio.disabled)).toBe(true);
});
