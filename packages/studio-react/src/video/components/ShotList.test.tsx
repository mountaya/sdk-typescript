// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { CameraPlan } from "@mountaya/elements/camera";
import { DEGREES_PER_TURN } from "@mountaya/elements/units";
import {
  cameraPlanSchema,
  cameraShotBaseSchema,
  cameraShotSchema,
  createStaticViewer,
  createUiStore,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
  type VideoExport,
} from "@mountaya/studio";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import { StudioProvider } from "../../headless/providers/studio.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's Menu/Popover read matchMedia; happy-dom omits it.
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

// One test plants a turn in the units home and imports the list again under it; every other test
// reads the list imported below, which no plant reaches.
afterEach(() => {
  vi.doUnmock("@mountaya/elements/units");
  vi.doUnmock("@mountaya/studio");
  vi.resetModules();
});

// A spy captures the shot verbs the list dispatches; the "Add at playhead" affordance also
// reads the live preview fraction off the studio's store at click time, so the provider below
// carries the test's UI store.
const dispatch = vi.fn(async () => ({ ok: true as const, summary: "" }));
const bus = { dispatch } as unknown as ToolBus<StudioToolContext>;
const ctx: StudioToolContext = {
  capabilities: new Set(["authenticated", "editor"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: createStaticViewer(),
};

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));
const { ShotList } = await import("./ShotList.js");

/** directorPlan parses a director plan carrying one authored keyframe at 0.5. */
const directorPlan = (): CameraPlan =>
  cameraPlanSchema.parse({
    mode: "director",
    shots: [{ at: 0.5, holdMs: 2_000, id: "s1", pitchDeg: 62, zoom: 14 }],
    targetDurationMs: 20_000,
  });

/** videoWith seeds the wizard slice so the playhead read has a status to consult. */
const videoWith = (plan: CameraPlan, fraction: number | null): VideoExport => ({
  itineraryId: "itin-1",
  plan,
  route: null,
  segmentId: null,
  status: fraction === null ? { kind: "idle" } : { fraction, kind: "previewing" },
  step: "camera",
});

const renderList = (
  plan: CameraPlan = directorPlan(),
  fraction: number | null = null,
  directing = false,
): UiStoreApi => {
  const uiStore = createUiStore();
  uiStore.getState().setVideoExport(videoWith(plan, fraction));

  // env="test" disables Mantine transitions so Menu/Popover mount synchronously.
  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: uiStore }}>
        <ShotList directing={directing} plan={plan} />
      </StudioProvider>
    </MantineProvider>,
  );

  return uiStore;
};

beforeEach(() => {
  dispatch.mockClear();
});

test("adds a shot at the live playhead through studio.video.shot.add", () => {
  renderList(directorPlan(), 0.25);

  fireEvent.click(screen.getByRole("button", { name: "Add shot at playhead" }));

  // The fraction is read at click time off the store; the framing seeds mid-range
  // so the author refines from somewhere sensible.
  expect(dispatch).toHaveBeenCalledWith("studio.video.shot.add", {
    at: 0.25,
    pitchDeg: 60,
    zoom: 13,
  });
});

test("an idle transport adds at the route start", () => {
  renderList(directorPlan(), null);

  fireEvent.click(screen.getByRole("button", { name: "Add shot at playhead" }));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.video.shot.add",
    expect.objectContaining({ at: 0 }),
  );
});

test("the menu adds a hold and an orbit at the playhead", () => {
  renderList(directorPlan(), 0.6);

  fireEvent.click(screen.getByRole("button", { name: "More shot actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Add hold" }));

  expect(dispatch).toHaveBeenCalledWith("studio.video.shot.addHold", {
    at: 0.6,
    holdMs: 2_000,
    pitchDeg: 60,
    zoom: 13,
  });

  fireEvent.click(screen.getByRole("button", { name: "More shot actions" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Add orbit" }));

  // turns/clockwise/dwellMs ride the orbit schema's defaults, so the dispatch
  // carries only the point and the framing.
  expect(dispatch).toHaveBeenCalledWith("studio.video.orbit", {
    at: 0.6,
    pitchDeg: 60,
    zoom: 13,
  });
});

test("clicking a row seeks the preview to that shot's framing", () => {
  renderList();

  fireEvent.click(screen.getByRole("button", { name: "Preview shot 1" }));

  expect(dispatch).toHaveBeenCalledWith("studio.video.preview.seek", { fraction: 0.5 });
});

test("editing one field dispatches studio.video.shot.set with only that field", () => {
  renderList();

  fireEvent.click(screen.getByRole("button", { name: "Edit shot 1" }));
  const zoom = screen.getByLabelText("Zoom");
  fireEvent.change(zoom, { target: { value: "16" } });

  // The partial-edit contract: {id} plus the one changed field, so a nudge never
  // restates (and never resets) the shot's siblings.
  expect(dispatch).toHaveBeenCalledWith("studio.video.shot.set", { id: "s1", zoom: 16 });
});

test("a hold reads in seconds on its row and in its field, and goes out in milliseconds", () => {
  renderList();

  // The plan stores the hold as 2,000 ms, and a reader sees two seconds in both places.
  expect(screen.getByRole("button", { name: "Preview shot 1" }).textContent).toContain("2s hold");

  fireEvent.click(screen.getByRole("button", { name: "Edit shot 1" }));
  const hold = screen.getByLabelText("Hold") as HTMLInputElement;
  expect(hold.value).toBe("2 s");

  fireEvent.change(hold, { target: { value: "3.5" } });
  expect(dispatch).toHaveBeenCalledWith("studio.video.shot.set", { holdMs: 3_500, id: "s1" });
});

/** shotPlan parses a director plan carrying one keyframe with the given fields over a default. */
const shotPlan = (shot: { at?: number; bearingDeg?: number; bearingMode?: "value" }): CameraPlan =>
  cameraPlanSchema.parse({
    mode: "director",
    shots: [{ at: 0.5, id: "s1", pitchDeg: 62, zoom: 14, ...shot }],
    targetDurationMs: 20_000,
  });

/** openShot renders a plan, opens its one shot's editor and returns the named field. */
const openShot = (plan: CameraPlan, label: string): HTMLInputElement => {
  cleanup();
  dispatch.mockClear();
  renderList(plan);
  fireEvent.click(screen.getByRole("button", { name: "Edit shot 1" }));

  return screen.getByLabelText(label) as HTMLInputElement;
};

test("the position reads a shot's fraction in whole percent and writes back the fraction", () => {
  // The plan holds where a shot sits as a fraction of the flight, and a reader reads and types
  // it in percent, rounded to a whole one.
  for (const [at, shown] of [
    [0, "0%"],
    [0.5, "50%"],
    [1, "100%"],
    [0.585, "59%"],
  ] as const) {
    expect(openShot(shotPlan({ at }), "Position").value, String(at)).toBe(shown);
  }

  const position = openShot(shotPlan({ at: 0.5 }), "Position");
  for (const [typed, at] of [
    ["0", 0],
    ["100", 1],
    ["7", 0.07],
    ["58.5", 0.585],
  ] as const) {
    fireEvent.change(position, { target: { value: typed } });
    expect(dispatch, typed).toHaveBeenLastCalledWith("studio.video.shot.set", { at, id: "s1" });
  }
});

test("the heading refuses a bearing past a full turn, the bound the schema holds a shot to", () => {
  // One bound serves both: the schema refuses a planted 361, and the field refuses it too rather
  // than sending the tool a value it would refuse.
  const past = DEGREES_PER_TURN + 1;
  expect(cameraShotSchema.shape.bearingDeg.safeParse(past).success).toBe(false);
  expect(cameraShotSchema.shape.bearingDeg.safeParse(DEGREES_PER_TURN).success).toBe(true);

  const heading = openShot(shotPlan({ bearingDeg: 90, bearingMode: "value" }), "Heading");
  fireEvent.change(heading, { target: { value: String(past) } });

  expect(dispatch).not.toHaveBeenCalled();

  fireEvent.change(heading, { target: { value: String(DEGREES_PER_TURN) } });

  expect(dispatch).toHaveBeenCalledWith("studio.video.shot.set", {
    bearingDeg: DEGREES_PER_TURN,
    id: "s1",
  });
});

test("the heading's bound is the units home's full turn, not a figure of its own", async () => {
  // A turn planted in the units home moves the field's bound with it, which a restated 360 would
  // not: the field and the schema hold one declaration rather than two that agree. The provider is
  // imported again beside the list, because a fresh module registry carries fresh contexts.
  vi.resetModules();
  vi.doMock("@mountaya/elements/units", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@mountaya/elements/units")>()),
    DEGREES_PER_TURN: 180,
  }));
  const planted = await import("./ShotList.js");
  const plantedStudio = await import("../../headless/providers/studio.js");

  cleanup();
  const plan = shotPlan({ bearingDeg: 90, bearingMode: "value" });
  const uiStore = createUiStore();
  uiStore.getState().setVideoExport(videoWith(plan, null));
  render(
    <MantineProvider env="test">
      <plantedStudio.StudioProvider data={{ bus: bus, context: ctx, store: uiStore }}>
        <planted.ShotList directing={false} plan={plan} />
      </plantedStudio.StudioProvider>
    </MantineProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit shot 1" }));
  const heading = screen.getByLabelText("Heading") as HTMLInputElement;

  fireEvent.change(heading, { target: { value: "181" } });

  expect(dispatch).not.toHaveBeenCalled();

  fireEvent.change(heading, { target: { value: "180" } });

  expect(dispatch).toHaveBeenCalledWith("studio.video.shot.set", { bearingDeg: 180, id: "s1" });
});

test("every field refuses a value past its bound, where the shot schema would refuse it too", () => {
  // The bounds are the schema's. A value past one is refused in the field, so the tool is never
  // sent a value it would refuse: a typed 150 percent is no position at 1.5.
  const cases = [
    { field: "at", label: "Position", past: ["101", "150"], within: ["100", { at: 1 }] },
    { field: "zoom", label: "Zoom", past: ["22.5", "30"], within: ["22", { zoom: 22 }] },
    { field: "pitchDeg", label: "Pitch", past: ["86", "90"], within: ["85", { pitchDeg: 85 }] },
    { field: "holdMs", label: "Hold", past: ["10.5", "60"], within: ["10", { holdMs: 10_000 }] },
    {
      field: "speedScale",
      label: "Approach speed",
      past: ["10.1", "0.05", "0"],
      within: ["0.1", { speedScale: 0.1 }],
    },
  ] as const;

  for (const { field, label, past, within } of cases) {
    // Each field's stated bound is one the schema accepts, and the next value is one it refuses.
    const [typed, sent] = within;
    expect(
      cameraShotBaseSchema.shape[field].safeParse(sent[field as keyof typeof sent]).success,
    ).toBe(true);

    for (const value of past) {
      const input = openShot(shotPlan({}), label);
      fireEvent.change(input, { target: { value } });

      expect(dispatch, `${label} ${value}`).not.toHaveBeenCalled();
    }

    const input = openShot(shotPlan({}), label);
    fireEvent.change(input, { target: { value: typed } });

    expect(dispatch, `${label} ${typed}`).toHaveBeenCalledWith("studio.video.shot.set", {
      id: "s1",
      ...sent,
    });
  }
});

test("every field's bounds are the shot schema's, not figures of its own", async () => {
  // A schema planted with tighter bounds moves each field's bound with it, which restated
  // literals would not: the field and the tool it writes through hold one declaration. The
  // provider is imported again beside the list, because a fresh module registry carries fresh
  // contexts.
  vi.resetModules();
  vi.doMock("@mountaya/studio", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@mountaya/studio")>();
    const { at, holdMs, pitchDeg, speedScale, zoom } = actual.cameraShotBaseSchema.shape;

    return {
      ...actual,
      cameraShotBaseSchema: actual.cameraShotBaseSchema.extend({
        at: at.max(0.5),
        holdMs: holdMs.max(4_000),
        pitchDeg: pitchDeg.max(70),
        speedScale: speedScale.min(0.5).max(2),
        zoom: zoom.min(3).max(18),
      }),
    };
  });
  const planted = await import("./ShotList.js");
  const plantedStudio = await import("../../headless/providers/studio.js");

  const open = (label: string): HTMLInputElement => {
    cleanup();
    dispatch.mockClear();
    // A shot that sits on none of the planted bounds, so typing a bound is a change.
    const plan = shotPlan({ at: 0.2 });
    const uiStore = createUiStore();
    uiStore.getState().setVideoExport(videoWith(plan, null));
    render(
      <MantineProvider env="test">
        <plantedStudio.StudioProvider data={{ bus: bus, context: ctx, store: uiStore }}>
          <planted.ShotList directing={false} plan={plan} />
        </plantedStudio.StudioProvider>
      </MantineProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit shot 1" }));

    return screen.getByLabelText(label) as HTMLInputElement;
  };

  for (const [label, past, within, sent] of [
    ["Position", "51", "50", { at: 0.5 }],
    ["Zoom", "19", "18", { zoom: 18 }],
    ["Zoom", "2", "3", { zoom: 3 }],
    ["Pitch", "71", "70", { pitchDeg: 70 }],
    ["Hold", "4.5", "4", { holdMs: 4_000 }],
    ["Approach speed", "2.1", "2", { speedScale: 2 }],
    ["Approach speed", "0.4", "0.5", { speedScale: 0.5 }],
  ] as const) {
    fireEvent.change(open(label), { target: { value: past } });
    expect(dispatch, `${label} ${past}`).not.toHaveBeenCalled();

    fireEvent.change(open(label), { target: { value: within } });
    expect(dispatch, `${label} ${within}`).toHaveBeenCalledWith("studio.video.shot.set", {
      id: "s1",
      ...sent,
    });
  }
});

test("removing a row dispatches studio.video.shot.remove", () => {
  renderList();

  fireEvent.click(screen.getByRole("button", { name: "Remove shot 1" }));

  expect(dispatch).toHaveBeenCalledWith("studio.video.shot.remove", { id: "s1" });
});

test("an empty plan shows the empty hint", () => {
  const empty = cameraPlanSchema.parse({ mode: "director", shots: [], targetDurationMs: 20_000 });
  renderList(empty);

  expect(
    screen.getByText("No shots yet. Describe them to the assistant, or add one at the playhead."),
  ).toBeTruthy();
});

test("every control is disabled while the director drives", () => {
  renderList(directorPlan(), null, true);

  for (const name of ["Add shot at playhead", "More shot actions", "Remove shot 1"]) {
    expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
  }

  fireEvent.click(screen.getByRole("button", { name: "Preview shot 1" }));
  expect(dispatch).not.toHaveBeenCalled();
});

test("a value a field holds back does not outlast the field: leaving it shows the shot's own", () => {
  // A speed under its floor is held back while it is typed, since a reader reaches 0.5 through
  // 0. Once they leave the field it shows the speed the shot has, and nothing was sent.
  const speed = openShot(shotPlan({}), "Approach speed");
  fireEvent.change(speed, { target: { value: "0" } });
  expect(speed.value).toBe("0×");

  fireEvent.blur(speed);

  expect(speed.value).toBe("1×");
  expect(dispatch).not.toHaveBeenCalled();

  // A cleared field is held back the same way, and reads the shot's zoom again once left.
  const zoom = openShot(shotPlan({}), "Zoom");
  fireEvent.change(zoom, { target: { value: "" } });
  expect(zoom.value).toBe("");

  fireEvent.blur(zoom);

  expect(zoom.value).toBe("14");
  expect(dispatch).not.toHaveBeenCalled();
});

test("a speed typed through its floor is sent once it is one the schema accepts", () => {
  const speed = openShot(shotPlan({}), "Approach speed");

  fireEvent.change(speed, { target: { value: "0" } });
  fireEvent.change(speed, { target: { value: "0." } });
  expect(dispatch).not.toHaveBeenCalled();
  fireEvent.change(speed, { target: { value: "0.5" } });

  expect(speed.value).toBe("0.5×");
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith("studio.video.shot.set", { id: "s1", speedScale: 0.5 });

  // Leaving the field sends nothing more.
  fireEvent.blur(speed);
  expect(dispatch).toHaveBeenCalledTimes(1);
});

test("a shot the plan moves while its field is open reads the plan's value", () => {
  // The director, or an undo, writes the shot while the editor is open: the field follows the
  // plan, whatever its reader had typed and the field held back.
  cleanup();
  dispatch.mockClear();
  const view = render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: createUiStore() }}>
        <ShotList plan={shotPlan({})} />
      </StudioProvider>
    </MantineProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit shot 1" }));
  const zoom = screen.getByLabelText("Zoom") as HTMLInputElement;
  fireEvent.change(zoom, { target: { value: "" } });

  view.rerender(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: createUiStore() }}>
        <ShotList
          plan={cameraPlanSchema.parse({
            mode: "director",
            shots: [{ at: 0.5, id: "s1", pitchDeg: 62, zoom: 16 }],
            targetDurationMs: 20_000,
          })}
        />
      </StudioProvider>
    </MantineProvider>,
  );

  expect((screen.getByLabelText("Zoom") as HTMLInputElement).value).toBe("16");
});

test("a row's clock is the transport's for the same fraction, holds included", () => {
  // The transport reads a fraction of the plan's whole length, its holds included, and a row
  // seeks to its shot's fraction. Twenty seconds of travel and a two-second hold: half is 0:11.
  renderList(directorPlan());

  expect(screen.getByRole("button", { name: "Preview shot 1" }).textContent).toContain("1 · 0:11");
});
