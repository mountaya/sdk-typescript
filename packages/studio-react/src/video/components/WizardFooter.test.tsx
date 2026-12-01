// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { cameraPlanGenerators, type RouteGeometry } from "@mountaya/elements/camera";
import { createUiStore, type VideoExport, type VideoExportStatus } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine components read matchMedia; happy-dom omits it.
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

afterEach(() => vi.unstubAllGlobals());

// The footer's RecordProgressBar self-subscribes to the wizard status, so the footer is
// rendered against a real ui store rather than a stubbed selector.
const { WizardFooter } = await import("./WizardFooter.js");

const route: RouteGeometry = {
  line: [
    [6.86, 45.83],
    [6.9, 45.87],
  ],
};

/** videoWith seeds the wizard slice on the given status so the footer's bar reads it. */
const videoWith = (status: VideoExportStatus): VideoExport => ({
  itineraryId: "itin-1",
  plan: cameraPlanGenerators.smart(route, { targetDurationMs: 20_000 }),
  route,
  segmentId: null,
  status,
  step: "review",
});

const inert = () => {};

/** recording is a mid-capture status so the self-subscribing footer bar renders. */
const recording: VideoExportStatus = { fraction: 0.5, kind: "recording", phase: "recording" };

const renderFooter = (options: {
  activeIndex: number;
  recordDisabled?: boolean;
  recording?: boolean;
  status: VideoExportStatus;
  stepCount?: number;
}): void => {
  const store = createUiStore();
  store.getState().setVideoExport(videoWith(options.status));

  render(
    <StudioProvider data={{ store: store }}>
      <MantineProvider>
        <WizardFooter
          activeIndex={options.activeIndex}
          onBack={inert}
          onNext={inert}
          onRecord={inert}
          recordDisabled={options.recordDisabled}
          recording={options.recording ?? false}
          stepCount={options.stepCount ?? 4}
        />
      </MantineProvider>
    </StudioProvider>,
  );
};

test("on the review step while recording, the progress bar sits between Back and Record", () => {
  renderFooter({ activeIndex: 3, recording: true, status: recording });

  // The live bar is a status region with a determinate progressbar.
  const status = screen.getByRole("status");
  expect(screen.getByRole("progressbar")).toBeTruthy();

  // Back and Record are the only buttons (the bar has none); the
  // status region sits between them in document order.
  const buttons = screen.getAllByRole("button");
  expect(buttons).toHaveLength(2);
  const [back, record] = buttons;
  expect(back?.compareDocumentPosition(status) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(status.compareDocumentPosition(record as Element) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});

test("on the review step while idle, no bar is shown", () => {
  renderFooter({ activeIndex: 3, recording: false, status: { kind: "idle" } });

  // No record in flight: the self-subscribing bar renders nothing.
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("progressbar")).toBeNull();
});

test("the bar restates no place in the steps, on any step and at any width", () => {
  // Where the wizard stands is said by the list of its steps, which every width of the studio
  // draws. A counter here would say it a second time, and fight the progress bar for the
  // bar's narrow middle while a recording runs.
  for (const activeIndex of [0, 1, 2, 3]) {
    renderFooter({ activeIndex, status: { kind: "idle" } });

    expect(document.body.textContent).not.toMatch(/\d\s*(?:of|\/)\s*\d/);
    expect(document.body.textContent).not.toContain("Step");
    cleanup();
  }
});

test("Record stands down with nothing published, and Back still works", () => {
  renderFooter({
    activeIndex: 3,
    recordDisabled: true,
    recording: false,
    status: { kind: "idle" },
  });

  // A recording captures the published snapshot, so with no publication the run would
  // encode an empty flight. The button refuses; the stage's panel carries the reason.
  expect((screen.getByRole("button", { name: "Record" }) as HTMLButtonElement).disabled).toBe(true);

  // Nothing else locks: the publisher can still walk back through the wizard and tune
  // the plan they will record once they publish.
  expect((screen.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(false);
});

test("Record is live once there is a publication to capture", () => {
  renderFooter({ activeIndex: 3, recording: false, status: { kind: "idle" } });

  expect((screen.getByRole("button", { name: "Record" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("the progress bar is absent on a step other than review", () => {
  renderFooter({ activeIndex: 1, recording: true, status: recording });

  // onReview is false off the last step, so the bar is never mounted there and the
  // primary action is Next rather than Record.
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.getByRole("button", { name: "Next" })).toBeTruthy();
});
