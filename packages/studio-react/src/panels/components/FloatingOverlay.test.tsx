// @vitest-environment happy-dom

import { MantineProvider, Popover, Select, Switch, TextInput } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { FloatingOverlay } from "./FloatingOverlay.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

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
  vi.unstubAllGlobals();
});

/**
 * Harness mounts the FloatingOverlay with an "outside" element and an "ignored"
 * toggle button so each test exercises the three cases the outside-click handler
 * has to distinguish: outside the overlay, inside the overlay, and the ignored ref.
 * The ignored element ref is captured after mount via state, so the overlay's
 * pointerdown listener receives a live element rather than null on the first
 * render.
 */
const Harness = ({ ignoreToggle, onClose }: { ignoreToggle: boolean; onClose: () => void }) => {
  const [toggleEl, setToggleEl] = useState<HTMLButtonElement | null>(null);

  return (
    <div>
      <button data-testid="outside" type="button">
        outside
      </button>
      <button data-testid="toggle" ref={setToggleEl} type="button">
        toggle
      </button>
      <FloatingOverlay
        ignoredOutsideRefs={ignoreToggle ? [toggleEl] : undefined}
        lockHint="Locked while the co-pilot works."
        onClose={onClose}
        title="Test overlay"
      >
        <span data-testid="body">body</span>
        {/* A control the panel never disables itself, so the shell's inherited lock is
            what the driving test observes. */}
        <Switch aria-label="Show hillshade" />
        {/* A labeled input that states neither a size nor a margin, so the density the
            shell mounts is what the tests below observe. */}
        <TextInput aria-label="Panel field" />
      </FloatingOverlay>
    </div>
  );
};

const renderOverlay = (onClose: () => void, ignoreToggle = false, driving = false) => {
  // The shell reads the shared run lock, so it mounts over a real UI store a test can
  // put into the driving state: the same mirror the agent shell writes.
  const store = createUiStore();
  if (driving) {
    store.getState().setAgentDriving(true);
  }

  return render(
    <StudioProvider data={{ store: store }}>
      <MantineProvider>
        <Harness ignoreToggle={ignoreToggle} onClose={onClose} />
      </MantineProvider>
    </StudioProvider>,
  );
};

test("a click outside the overlay closes it", () => {
  const onClose = vi.fn();
  renderOverlay(onClose);

  fireEvent.pointerDown(screen.getByTestId("outside"));

  expect(onClose).toHaveBeenCalledTimes(1);
});

test("pressing Escape closes the overlay", () => {
  const onClose = vi.fn();
  renderOverlay(onClose);

  fireEvent.keyDown(document.body, { key: "Escape" });

  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a click on the overlay body does not close it", () => {
  const onClose = vi.fn();
  renderOverlay(onClose);

  fireEvent.pointerDown(screen.getByTestId("body"));

  expect(onClose).not.toHaveBeenCalled();
});

test("a click on an ignored ref does not close the overlay", async () => {
  const onClose = vi.fn();
  renderOverlay(onClose, true);

  // The ignored ref is captured on the first render via setState; an extra tick
  // lets the FloatingOverlay pick up the live element before the click fires.
  await Promise.resolve();
  fireEvent.pointerDown(screen.getByTestId("toggle"));

  expect(onClose).not.toHaveBeenCalled();
});

test("the body scrolls inside the shell rather than growing it", () => {
  const { container } = renderOverlay(vi.fn());

  // The shell caps its own height against the positioned anchor box (PanelRouter
  // caps that box on a short viewport) and the picker content scrolls under the
  // title, so a long panel never spills past the bottom edge.
  const scroller = container.querySelector(".mantine-ScrollArea-root");
  expect(scroller).toBeTruthy();
  expect(scroller?.contains(screen.getByTestId("body"))).toBe(true);

  // The title stays outside the scroller so it holds its place while the body moves.
  expect(scroller?.contains(screen.getByText("Test overlay"))).toBe(false);
});

test("a control the panel never disables itself still goes inert while an agent run drives", () => {
  renderOverlay(vi.fn(), false, true);

  // The shell is the lock: the switch restates nothing, so a control added to a panel
  // later inherits the same treatment instead of shipping live. The reason reads out
  // beside the title.
  expect(
    (screen.getByRole("switch", { name: "Show hillshade" }) as HTMLInputElement).disabled,
  ).toBe(true);
  expect(document.querySelector('[role="img"]')).toBeTruthy();
});

test("a control the panel never disables itself stays live while nothing drives", () => {
  renderOverlay(vi.fn());

  expect(
    (screen.getByRole("switch", { name: "Show hillshade" }) as HTMLInputElement).disabled,
  ).toBe(false);
  expect(document.querySelector('[role="img"]')).toBeNull();
});

/**
 * inputDensityOf reads the style attribute of the nearest ancestor Mantine resolved the
 * input `size` onto. Mantine turns a registered size into `--input-height`/`--input-fz`
 * custom properties on the wrapper rather than a class or data attribute, so this is the
 * DOM-observable end of the chain from the `densityThemes` panel theme's `size: "xs"` to
 * the rendered control. Matched on the property rather than a class name so the assertion
 * does not hard-code Mantine's internal class shape.
 */
const inputDensityOf = (label: string): string =>
  screen.getByLabelText(label).closest("[style*='--input-height']")?.getAttribute("style") ?? "";

test("the shell mounts the studio's floating-chrome density over its children", () => {
  renderOverlay(vi.fn());

  // A panel input states no size of its own; the shell's nested theme steps it down to the
  // compact xs tier so it sits at the height of the Switch beside it rather than a step
  // taller, and zeroes the standalone-form vertical rhythm the global TextInput carries.
  const style = inputDensityOf("Panel field");
  expect(style).toContain("--input-height-xs");
  expect(style).not.toContain("--input-height-sm");
});

test("the density survives the run lock, so a locked panel only goes inert", () => {
  renderOverlay(vi.fn(), false, true);

  // The lock override is merged OVER the density rather than replacing it. Were it swapped
  // in wholesale, every input in an open panel would jump a size the moment a run started.
  expect(inputDensityOf("Panel field")).toContain("--input-height-xs");
  expect((screen.getByLabelText("Panel field") as HTMLInputElement).disabled).toBe(true);
});

test("a click on a portal popup spawned from the overlay does not close it", () => {
  const onClose = vi.fn();
  renderOverlay(onClose);

  // Mantine portals a Select dropdown to document.body: outside the overlay
  // ref, but logically inside the overlay (the user clicked an option in a
  // picker the overlay rendered). The handler must treat any element matching
  // the Combobox-dropdown class (and siblings: Popover, Menu, Tooltip) as
  // inside.
  const dropdown = document.createElement("div");
  dropdown.className = "mantine-Combobox-dropdown";
  const option = document.createElement("div");
  option.textContent = "Option";
  dropdown.appendChild(option);
  document.body.appendChild(dropdown);

  fireEvent.pointerDown(option);

  expect(onClose).not.toHaveBeenCalled();

  document.body.removeChild(dropdown);
});

/**
 * GlyphHarness mounts the overlay beside two controls that each draw a glyph: one outside the
 * overlay, and the overlay's own trigger, which the outside press leaves alone.
 */
const GlyphHarness = ({ onClose }: { onClose: () => void }) => {
  const [triggerEl, setTriggerEl] = useState<HTMLButtonElement | null>(null);

  return (
    <div>
      <button type="button">
        <svg aria-hidden="true" data-testid="outside-glyph" viewBox="0 0 16 16">
          <path d="M0 0h16v16H0z" data-testid="outside-glyph-path" />
        </svg>
      </button>
      <button ref={setTriggerEl} type="button">
        <svg aria-hidden="true" data-testid="trigger-glyph" viewBox="0 0 16 16" />
      </button>
      <FloatingOverlay ignoredOutsideRefs={[triggerEl]} onClose={onClose} title="Test overlay">
        <svg aria-hidden="true" data-testid="inside-glyph" viewBox="0 0 16 16" />
      </FloatingOverlay>
    </div>
  );
};

/** renderGlyphOverlay mounts {@link GlyphHarness} and waits for the trigger's ref to land. */
const renderGlyphOverlay = async (onClose: () => void): Promise<void> => {
  render(
    <StudioProvider data={{ store: createUiStore() }}>
      <MantineProvider>
        <GlyphHarness onClose={onClose} />
      </MantineProvider>
    </StudioProvider>,
  );
  await Promise.resolve();
};

test("a press on the glyph of a control outside the overlay closes it", async () => {
  // A glyph is an SVG node, and a press on a control lands on its glyph more often than on
  // the padding around it: both are a press outside the panel.
  const onClose = vi.fn();
  await renderGlyphOverlay(onClose);

  fireEvent.pointerDown(screen.getByTestId("outside-glyph-path"));

  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a press on the glyph of the overlay's own trigger, or of its body, does not close it", async () => {
  const onClose = vi.fn();
  await renderGlyphOverlay(onClose);

  fireEvent.pointerDown(screen.getByTestId("trigger-glyph"));
  fireEvent.pointerDown(screen.getByTestId("inside-glyph"));

  expect(onClose).not.toHaveBeenCalled();
});

/** renderOverlayWithSelect mounts the overlay around one picker, as a panel holds one. */
const renderOverlayWithSelect = (onClose: () => void) => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );

  return render(
    <StudioProvider data={{ store: createUiStore() }}>
      <MantineProvider env="test">
        <FloatingOverlay onClose={onClose} title="Test overlay">
          <Select aria-label="Units" data={["Metric", "Imperial"]} />
        </FloatingOverlay>
      </MantineProvider>
    </StudioProvider>,
  );
};

test("the Escape that closes a picker opened inside the overlay leaves the overlay open", () => {
  // One key, one dismissal: the picker's list is what the reader is leaving, and the panel
  // under it takes the next Escape.
  const onClose = vi.fn();
  const { container } = renderOverlayWithSelect(onClose);
  const picker = container.querySelector("input[aria-haspopup]") as HTMLInputElement;

  fireEvent.click(picker);
  expect(picker.getAttribute("aria-expanded")).toBe("true");

  fireEvent.keyDown(picker, { code: "Escape", key: "Escape" });

  expect(picker.getAttribute("aria-expanded")).toBe("false");
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.keyDown(picker, { code: "Escape", key: "Escape" });

  expect(onClose).toHaveBeenCalledTimes(1);
});

test.each([
  ["states no popup", undefined],
  ["states that it has no popup", "false" as const],
])(
  "the first Escape closes an overlay that holds an expanded disclosure, which %s",
  (_stated, hasPopup) => {
    // A disclosure (an accordion's control, a section's toggle) states `aria-expanded` for as long
    // as its section is open. It holds no popup and Escape collapses nothing, so the key is the
    // overlay's.
    const onClose = vi.fn();
    render(
      <StudioProvider data={{ store: createUiStore() }}>
        <MantineProvider env="test">
          <FloatingOverlay onClose={onClose} title="Test overlay">
            <button
              aria-controls="advanced-section"
              aria-expanded="true"
              aria-haspopup={hasPopup}
              type="button"
            >
              Advanced
            </button>
            <div id="advanced-section">The section the disclosure shows.</div>
          </FloatingOverlay>
        </MantineProvider>
      </StudioProvider>,
    );

    fireEvent.keyDown(screen.getByText("Advanced"), { code: "Escape", key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
  },
);

test("an Escape a popup inside the overlay does not take closes the overlay", async () => {
  // A popover opened by a press, with no focus trap, leaves the focus on its target and hears
  // Escape on its dropdown alone. The key pressed on the target dismisses no popup, so it is the
  // overlay's: an overlay that left it to the popover would have no keyboard exit.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
  const onClose = vi.fn();
  render(
    <StudioProvider data={{ store: createUiStore() }}>
      <MantineProvider env="test">
        <FloatingOverlay onClose={onClose} title="Test overlay">
          <Popover>
            <Popover.Target>
              <button type="button">Details</button>
            </Popover.Target>
            <Popover.Dropdown>More about the layer.</Popover.Dropdown>
          </Popover>
        </FloatingOverlay>
      </MantineProvider>
    </StudioProvider>,
  );
  const target = screen.getByText("Details");

  fireEvent.click(target);
  target.focus();
  expect(target.getAttribute("aria-expanded")).toBe("true");
  expect(target.getAttribute("aria-haspopup")).not.toBeNull();

  // The overlay reads what the key did once the popup has answered, a microtask later.
  await act(async () => {
    fireEvent.keyDown(target, { code: "Escape", key: "Escape" });
    await Promise.resolve();
  });

  expect(target.getAttribute("aria-expanded")).toBe("true");
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("the overlay is a group named by its title", () => {
  renderOverlay(vi.fn());

  // A reader who tabs into the panel hears what it is before its controls.
  expect(screen.getByRole("group", { name: "Test overlay" })).toBeTruthy();
});

test("Escape with focus inside hands focus back to the trigger", async () => {
  // The panel unmounts as it closes; focus left inside it would fall to the page.
  const onClose = vi.fn();
  renderOverlay(onClose, true);
  await Promise.resolve();
  const field = screen.getByRole("textbox", { name: "Panel field" });
  act(() => {
    field.focus();
  });

  fireEvent.keyDown(field, { key: "Escape" });

  expect(onClose).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(screen.getByTestId("toggle"));
});

/** ancestorsOfNode lists a node's ancestors up to the root that holds it, nearest first. */
const ancestorsOfNode = (node: Node): Node[] => {
  const ancestors: Node[] = [];
  for (let current = node.parentNode; current !== null; current = current.parentNode) {
    ancestors.push(current);
  }

  return ancestors;
};

/** ShadowHarness is an overlay beside its trigger, both inside whatever root they render in. */
const ShadowHarness = ({ onClose }: { onClose: () => void }) => {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);

  return (
    <>
      <button data-testid="shadow-trigger" ref={setTrigger} type="button">
        trigger
      </button>
      <FloatingOverlay ignoredOutsideRefs={[trigger]} onClose={onClose} title="Shadowed overlay">
        <span>body</span>
      </FloatingOverlay>
      <div className="mantine-Popover-dropdown">
        <span data-testid="shadow-popup">popup</span>
      </div>
    </>
  );
};

test("a press on the trigger or a popup of an overlay drawn in a shadow root leaves it open", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const container = document.createElement("div");
  shadow.append(container);
  const onClose = vi.fn();
  render(
    <StudioProvider data={{ store: createUiStore() }}>
      <MantineProvider>
        <ShadowHarness onClose={onClose} />
      </MantineProvider>
    </StudioProvider>,
    { container },
  );
  await act(async () => {});

  // A browser hands the document a press made inside the root with its target retargeted to the
  // root's host; the composed path still holds the node pressed. The test document does not
  // retarget, so each press is delivered as a browser delivers it.
  for (const testId of ["shadow-trigger", "shadow-popup"]) {
    const pressed = shadow.querySelector(`[data-testid="${testId}"]`);
    if (pressed === null) {
      throw new Error(`${testId} did not render in the shadow root`);
    }
    const press = new PointerEvent("pointerdown", { bubbles: true, composed: true });
    const path = [pressed, ...ancestorsOfNode(pressed), host, document.body, document, window];
    Object.defineProperty(press, "composedPath", { value: () => path });
    host.dispatchEvent(press);
  }

  expect(onClose).not.toHaveBeenCalled();
  host.remove();
});
