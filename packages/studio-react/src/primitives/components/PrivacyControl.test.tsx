// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { PrivacyControl } from "./PrivacyControl.js";

afterEach(cleanup);

// Mantine's SegmentedControl FloatingIndicator reads matchMedia + ResizeObserver
// at mount; happy-dom provides neither, so stub both so the control renders.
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

// No copy provider: the elements context defaults to the English studio bundle, which
// is the wording every assertion below reads. A provider here would only restate it.
const renderControl = (props: Partial<Parameters<typeof PrivacyControl>[0]> = {}) =>
  render(
    <MantineProvider>
      <PrivacyControl onChange={() => {}} resource="itinerary" value={true} {...props} />
    </MantineProvider>,
  );

/** privacyRadios returns the SegmentedControl's two radio inputs by role. */
const privacyRadios = (): HTMLInputElement[] => screen.getAllByRole("radio") as HTMLInputElement[];

test("the control carries the Visibility wrapper label", () => {
  renderControl({ resource: "itinerary", value: true });

  // The shared private/public control reads under a "Visibility" label, the same
  // labeled chrome the rest of the form's inputs carry.
  expect(screen.getByText("Visibility")).toBeTruthy();
});

test("the Visibility label carries the required asterisk", () => {
  const { container } = renderControl({ resource: "itinerary", value: true });

  // Visibility is a required choice, so the wrapper marks the label with the red
  // asterisk Mantine renders for `required`, matched by its InputWrapper class
  // (jest-dom matchers are not set up here).
  expect(container.querySelector(".mantine-InputWrapper-required")).toBeTruthy();
});

test("the itinerary resource renders the shared labels and the selected-state hint", () => {
  renderControl({ resource: "itinerary", value: true });

  // The segment labels are the shared Private/Public; the itinerary wording lives
  // only in the explanation below.
  expect(screen.getByText("Private")).toBeTruthy();
  expect(screen.getByText("Public")).toBeTruthy();
  // The private state shows the private explanation (org-only, secret-key APIs).
  expect(screen.getByText(/view or edit this itinerary.*can never discover it/)).toBeTruthy();
});

test("the zone resource renders the shared labels and the zone hint", () => {
  renderControl({ resource: "zone", value: true });

  // The segments read the same Private/Public; only the explanation switches to the
  // zone wording.
  expect(screen.getByText("Private")).toBeTruthy();
  expect(screen.getByText("Public")).toBeTruthy();
  expect(screen.getByText(/view or edit this zone.*never discovers it/)).toBeTruthy();
});

test("the collection resource renders the shared labels and the collection hint", () => {
  renderControl({ resource: "collection", value: true });

  // The segments read the same Private/Public; only the explanation switches to the
  // collection wording.
  expect(screen.getByText("Private")).toBeTruthy();
  expect(screen.getByText("Public")).toBeTruthy();
  expect(screen.getByText(/view or edit this collection.*can never discover it/)).toBeTruthy();
});

test("the explanation switches with the selected value", () => {
  // Public selected → the public explanation shows.
  renderControl({ resource: "itinerary", value: false });

  expect(
    screen.getByText(/A publishable key can serve a public itinerary.*share a link/),
  ).toBeTruthy();
  // The private explanation is gone. Both hints name the publishable key, so the
  // discriminator is the private one's claim about discovery: only it says the key
  // can never FIND the resource, where the public hint says it is served one.
  expect(screen.queryByText(/can never discover it/)).toBeNull();
});

test("selecting Public reports false, selecting Private reports true", () => {
  const onChange = vi.fn();
  // Start private; clicking the Public segment reports isPrivate=false.
  renderControl({ onChange, resource: "itinerary", value: true });

  fireEvent.click(screen.getByText("Public"));
  expect(onChange).toHaveBeenCalledWith(false);

  // Re-render at the public value; clicking Private reports isPrivate=true.
  cleanup();
  onChange.mockClear();
  renderControl({ onChange, resource: "itinerary", value: false });

  fireEvent.click(screen.getByText("Private"));
  expect(onChange).toHaveBeenCalledWith(true);
});

test("the zone variant offers both segments and explains the public state", () => {
  // A zone is public or private as an itinerary is, so neither segment is held shut.
  renderControl({ resource: "zone", value: false });

  const radios = privacyRadios();
  expect(radios.every((radio) => !radio.disabled)).toBe(true);
  expect(
    screen.getByText(/Once it is published, a publishable key can serve a public zone/),
  ).toBeTruthy();
});

test("the zone variant explains the private state", () => {
  renderControl({ resource: "zone", value: true });

  expect(screen.getByText(/A publishable key never discovers it/)).toBeTruthy();
});

test("the disabled prop freezes the whole control", () => {
  renderControl({ disabled: true, resource: "itinerary", value: true });

  // Both segments are disabled when the whole control is frozen (an edit dispatch
  // in flight).
  expect(privacyRadios().every((radio) => radio.disabled)).toBe(true);
});

test("without a caption the Visibility label stays plain and the explanation reads inline", () => {
  renderControl({ resource: "itinerary", value: true });

  // The create/import/suggest/zone/collection surfaces pass no caption, so the label
  // carries no help trigger and the explanation stays an always-visible line beneath the
  // segments, unchanged by the embed compact treatment.
  expect(screen.queryByRole("button", { name: "About visibility" })).toBeNull();
  expect(screen.getByText(/view or edit this itinerary.*can never discover it/)).toBeTruthy();
});

test("with a caption (the embed wizard) the explanation moves into the label help tooltip", async () => {
  renderControl({
    caption: "Saved to this itinerary · applies to every embed",
    resource: "itinerary",
    value: true,
  });

  // The caption states the persistence scope below the segments, and the required mark
  // still shows through the shared label.
  expect(screen.getByText("Saved to this itinerary · applies to every embed")).toBeTruthy();
  expect(screen.getByText("*")).toBeTruthy();

  // The long explanation is not an always-visible paragraph: it lives in the label's help
  // tooltip.
  expect(screen.queryByText(/view or edit this itinerary.*can never discover it/)).toBeNull();

  // Hovering the label's info glyph reveals the same explanation in its tooltip.
  fireEvent.mouseEnter(screen.getByRole("button", { name: "About visibility" }));
  expect(
    (await screen.findAllByText(/view or edit this itinerary.*can never discover it/)).length,
  ).toBeGreaterThan(0);
});
