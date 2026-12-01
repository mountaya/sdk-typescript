// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  createUiStore,
  type StudioToolContext,
  selectSegmentViaPrompt,
  type ToolBusDispatch,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useStudioSegmentEditing } from "../hooks/useStudioSegmentEditing.js";
import { MapAnchoredPopup } from "./MapAnchoredPopup.js";
import { SegmentViaPopup } from "./SegmentViaPopup.js";

/**
 * What the shell of a map popup does with a key and with its anchor, seen from the two places it
 * matters: under a geometry edit, whose keymap listens on the same window, and near an edge of
 * the studio's root.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

/** The pixel the map double projects every coordinate to. */
const ANCHOR: [number, number] = [320, 480];

/** EditingMap is a map under a segment edit: the edit's keymap and the handle prompt. */
const EditingMap = ({ client }: { readonly client: MapClient }) => {
  useStudioSegmentEditing(client, null);

  return <SegmentViaPopup client={client} />;
};

/** Edit is a segment edit with the handle prompt open, and what a case reads it through. */
interface Edit {
  /** Every verb dispatched since the prompt opened, in order. */
  readonly dispatched: string[];
  /** Resolves once every dispatch started so far has answered. */
  readonly settled: () => Promise<void>;
  readonly store: UiStoreApi;
}

/**
 * arrangeEdit opens a segment edit over the checking bus, raises the handle prompt through its
 * own verb, and mounts the edit's keymap beside the prompt.
 */
const arrangeEdit = async (): Promise<Edit> => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({
    activitySlug: "hiking-and-trail",
    draftColor: "#1c7ed6",
    draftName: "Day 1",
    mode: "linestring",
    segmentId: "seg-1",
  });

  const client = createMapClientSpy(vi.fn, { project: () => ANCHOR });
  const context = fakeStudioToolContext({ map: client, ui: store });
  const checked = studioToolBus();
  const opened = await checked.dispatch(context, "studio.itinerary.segment.via.promptOpen", {
    index: 1,
    lngLat: [6.88, 45.85],
  });
  expect(opened.ok).toBe(true);

  // The slice the provider takes, over the checking bus: it records each verb and keeps its
  // answer, so a case waits for every dispatch a key started before it reads the store.
  const dispatched: string[] = [];
  const answers: Promise<ToolResult>[] = [];
  const recorded = (ctx: StudioToolContext, name: string, input: unknown): Promise<ToolResult> => {
    dispatched.push(name);
    const answer = checked.dispatchUnsafe(ctx, name, input);
    answers.push(answer);

    return answer;
  };
  const bus: ToolBusDispatch<StudioToolContext> = { dispatch: recorded, dispatchUnsafe: recorded };

  // The edit tooltip mounts in the studio's root.
  const root = document.createElement("div");
  root.setAttribute("data-studio-root", "");
  document.body.append(root);

  render(
    <MantineProvider>
      <StudioProvider data={{ bus, context, store }}>
        <EditingMap client={client} />
      </StudioProvider>
    </MantineProvider>,
  );

  return {
    dispatched,
    settled: async () => {
      // A dispatch may start another, so the list is read until it stops growing.
      for (let seen = 0; seen < answers.length;) {
        seen = answers.length;
        await Promise.all(answers);
      }
    },
    store,
  };
};

test.each([
  ["the page's body, as a browser delivers it", () => document.body],
  ["the window itself", () => window],
])(
  "Escape on an open popup during a geometry edit closes the popup and keeps the draft: pressed on %s",
  async (_where, target) => {
    const { dispatched, settled, store } = await arrangeEdit();
    expect(screen.getByText("Remove this point")).toBeTruthy();

    fireEvent.keyDown(target(), { key: "Escape" });
    await settled();

    // The prompt took the key: it is closed, and the edit's keymap was told nothing, so the
    // session stands with its draft and its history.
    expect(selectSegmentViaPrompt(store.getState())).toBeNull();
    expect(dispatched).toEqual(["studio.itinerary.segment.via.promptClose"]);
    expect(store.getState().segmentEditSession?.segmentId).toBe("seg-1");
  },
);

test("Escape cancels the edit once no popup is open to take it", async () => {
  const { dispatched, settled, store } = await arrangeEdit();

  fireEvent.keyDown(document.body, { key: "Escape" });
  await settled();
  expect(store.getState().segmentEditSession).not.toBeNull();

  // The same key again, with the prompt gone, is the keymap's.
  fireEvent.keyDown(document.body, { key: "Escape" });
  await settled();

  expect(dispatched).toContain("studio.itinerary.segment.editCancel");
  expect(store.getState().segmentEditSession).toBeNull();
});

test("a key that is not Escape passes through an open popup", () => {
  const heard: string[] = [];
  const onKeyDown = (event: KeyboardEvent): void => {
    heard.push(event.key);
  };
  window.addEventListener("keydown", onKeyDown);
  const onClose = vi.fn();

  try {
    render(
      <MantineProvider>
        <MapAnchoredPopup client={null} onClose={onClose} point={ANCHOR} width={232}>
          readout
        </MapAnchoredPopup>
      </MantineProvider>,
    );

    fireEvent.keyDown(document.body, { key: "Enter" });
    fireEvent.keyDown(document.body, { key: "Escape" });
  } finally {
    window.removeEventListener("keydown", onKeyDown);
  }

  // Enter reaches the page's own bindings and Escape stops at the popup.
  expect(heard).toEqual(["Enter"]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

/** The width every placement case gives its popup, the right-click menu's. */
const WIDTH = 288;

/** placed renders a popup anchored at `point` and answers its box and its arrow. */
const placed = (point: [number, number]): { arrow: HTMLElement; popup: HTMLElement } => {
  render(
    <MantineProvider>
      <MapAnchoredPopup client={null} onClose={() => undefined} point={point} width={WIDTH}>
        readout
      </MapAnchoredPopup>
    </MantineProvider>,
  );

  const popup = document.querySelector<HTMLElement>("[data-map-popup]");
  const arrow = popup?.lastElementChild;
  if (!popup || !(arrow instanceof HTMLElement)) {
    throw new Error("the popup did not render");
  }

  return { arrow, popup };
};

/** The pixel a popup's left edge sits at: its `left` is its centre. */
const leftEdge = (popup: HTMLElement): number => Number.parseFloat(popup.style.left) - WIDTH / 2;

test("a popup anchored near the left edge stays inside the root, its arrow on the anchor", () => {
  const { arrow, popup } = placed([40, 480]);

  expect(leftEdge(popup)).toBeGreaterThanOrEqual(0);
  // The arrow marks the pixel the popup is about, wherever the box had to go.
  const shift = Number.parseFloat(popup.style.left) - 40;
  expect(shift).toBeGreaterThan(0);
  expect(arrow.style.left).toBe(`calc(50% - ${shift}px)`);
});

test("a popup anchored near the right edge stays inside the root it measured", () => {
  // The root the popup is positioned in, six hundred pixels wide.
  // The document under test lays nothing out, so the root's width is stated for it.
  Object.defineProperty(HTMLElement.prototype, "offsetParent", {
    configurable: true,
    get: () => ({ clientWidth: 600 }),
  });

  try {
    const { arrow, popup } = placed([580, 480]);

    expect(leftEdge(popup) + WIDTH).toBeLessThanOrEqual(600);
    const shift = 580 - Number.parseFloat(popup.style.left);
    expect(shift).toBeGreaterThan(0);
    expect(arrow.style.left).toBe(`calc(50% + ${shift}px)`);
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, "offsetParent");
  }
});

test("an anchor at the very edge of the root keeps its arrow on the popup", () => {
  const { arrow, popup } = placed([2, 480]);

  expect(leftEdge(popup)).toBeGreaterThanOrEqual(0);
  // As near the anchor as the popup's side allows, and never past it.
  const shift = Number.parseFloat(/- (\d+(?:\.\d+)?)px/.exec(arrow.style.left)?.[1] ?? "NaN");
  expect(shift).toBeGreaterThan(0);
  expect(shift).toBeLessThan(WIDTH / 2);
});

test("a popup anchored well inside the root is centred on its anchor", () => {
  const { arrow, popup } = placed([320, 480]);

  expect(popup.style.left).toBe("320px");
  expect(arrow.style.left).toBe("50%");
});

/** ancestorsOf answers the elements above `node` up to its shadow root, nearest first. */
const ancestorsOf = (node: Element): Element[] => {
  const above: Element[] = [];
  for (let parent = node.parentElement; parent !== null; parent = parent.parentElement) {
    above.push(parent);
  }

  return above;
};

test("a press inside a popup drawn in a shadow root leaves it open, and one outside closes it", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const container = document.createElement("div");
  shadow.append(container);
  const onClose = vi.fn();

  render(
    <MantineProvider>
      <MapAnchoredPopup client={null} onClose={onClose} point={ANCHOR} width={232}>
        <button type="button">Copy</button>
      </MapAnchoredPopup>
    </MantineProvider>,
    { container },
  );

  const button = shadow.querySelector("button");
  if (button === null) {
    throw new Error("the popup did not render in the shadow root");
  }
  // A browser hands a listener on the document a press made inside the root with its target
  // retargeted to the root's host; the press's composed path still holds the button. The test
  // document does not retarget, so the press is delivered as a browser delivers it.
  const press = new PointerEvent("pointerdown", { bubbles: true, composed: true });
  const path = [button, ...ancestorsOf(button), shadow, host, document.body, document, window];
  Object.defineProperty(press, "composedPath", { value: () => path });
  host.dispatchEvent(press);
  expect(onClose).not.toHaveBeenCalled();

  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
