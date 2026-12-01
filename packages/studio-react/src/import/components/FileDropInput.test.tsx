// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import type { FileWithPath } from "@mantine/dropzone";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { convertDataSize } from "@mountaya/elements/units";
import {
  createUiStore,
  IMPORT_FILE_MAX_SIZE,
  importDropzoneAccept,
  type StudioToolContext,
  type ToolBus,
  type UiStoreApi,
} from "@mountaya/studio";

import { importAfresh } from "../../../test/freshModules.js";
import { StudioProvider } from "../../headless/providers/studio.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// The component reads the bus + tool context through useStudio; a hoisted holder
// backs the mock so it renders without a full StudioProvider.
const studio = vi.hoisted(() => ({
  value: undefined as { bus: ToolBus<StudioToolContext>; ctx: StudioToolContext } | undefined,
}));

// Stub Mantine's Dropzone so the test drives the component's own onDrop/onReject
// directly rather than simulating a browser drag (react-dropzone's accept
// validation + async file handling is its own concern, covered upstream). The stub
// renders the prompt children, plus a "drop" button that fires onDrop with the
// queued files and a "reject" button that fires onReject, so the suite asserts the
// detection → dispatch path and the rejected-drop Alert, the logic this component
// owns. Its root states whether the target shows its wait.
const dropped = vi.hoisted(() => ({ files: [] as FileWithPath[] }));

vi.mock("@mantine/dropzone", () => ({
  Dropzone: Object.assign(
    ({
      children,
      loading,
      onDrop,
      onReject,
    }: {
      children: ReactNode;
      loading?: boolean;
      onDrop: (files: FileWithPath[]) => void;
      onReject: () => void;
    }) => (
      <div data-dropzone-loading={loading === true}>
        {children}
        <button onClick={() => onDrop(dropped.files)} type="button">
          drop
        </button>
        <button onClick={() => onReject()} type="button">
          reject
        </button>
      </div>
    ),
    {
      Accept: ({ children }: { children: ReactNode }) => <>{children}</>,
      Idle: ({ children }: { children: ReactNode }) => <>{children}</>,
      Reject: ({ children }: { children: ReactNode }) => <>{children}</>,
    },
  ),
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));
const { FileDropInput } = await import("./FileDropInput.js");

const dispatch = vi.fn(async () => ({ ok: true as const, summary: "" }));
const bus = { dispatch } as unknown as ToolBus<StudioToolContext>;
const ctx = {} as StudioToolContext;

// `relativePath` is what a directory drop carries (the path WITHIN the dropped folder), and a
// single file's is its own name. Every case here drops one file, so the two agree.
const fileNamed = (name: string): FileWithPath =>
  Object.assign(new File(["<gpx />"], name, { type: "" }), {
    path: name,
    relativePath: name,
  });

/**
 * The modules a render crosses a context of: the control and the two providers above it. A case
 * that imports the control over a new registry hands its own three, since each registry creates
 * its own contexts.
 */
const mountedModules = { FileDropInput, MountayaElementsProvider, StudioProvider };

const renderWith = (
  ui: UiStoreApi,
  activityChosen = true,
  disabled = false,
  maxSize = IMPORT_FILE_MAX_SIZE,
  modules: typeof mountedModules = mountedModules,
) => {
  studio.value = { bus, ctx };

  return render(
    <modules.StudioProvider data={{ store: ui }}>
      <MantineProvider>
        <modules.MountayaElementsProvider>
          <modules.FileDropInput
            accept={importDropzoneAccept}
            activityChosen={activityChosen}
            disabled={disabled}
            maxSize={maxSize}
          />
        </modules.MountayaElementsProvider>
      </MantineProvider>
    </modules.StudioProvider>,
  );
};

/**
 * dropButton resolves the stub's "drop" button, which exists once the drop target's chunk has
 * loaded and the target has replaced its stand-in.
 */
const dropButton = (): Promise<HTMLElement> => screen.findByRole("button", { name: "drop" });

/** rejectButton resolves the stub's "reject" button, on the same terms as {@link dropButton}. */
const rejectButton = (): Promise<HTMLElement> => screen.findByRole("button", { name: "reject" });

// An open import session carrying an activity + granularity, the state a real drop
// reads to build the preview request.
const seed = (): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().openImport("gpx");
  ui.getState().setImportActivity("activity-hike");

  return ui;
};

beforeEach(() => {
  dispatch.mockClear();
  dropped.files = [];
});

test("dropping a .gpx file dispatches submitPreview with the gpx provider", async () => {
  dropped.files = [fileNamed("route.gpx")];
  renderWith(seed());

  fireEvent.click(await dropButton());

  expect(dispatch).toHaveBeenCalledWith("studio.itinerary.import.submitPreview", {
    activityId: "activity-hike",
    file: dropped.files[0],
    // The session's own granularity rides along, and a fresh session opens on "auto":
    // the segmentation follows the recording's stops, gaps and turnarounds, which is
    // the only answer the pipeline can actually keep.
    granularity: "auto",
    provider: "gpx",
  });
});

test("dropping a .geojson file dispatches submitPreview with the geojson provider", async () => {
  dropped.files = [fileNamed("track.geojson")];
  renderWith(seed());

  fireEvent.click(await dropButton());

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.import.submitPreview",
    expect.objectContaining({ provider: "geojson" }),
  );
});

test("dropping a .fit file dispatches submitPreview with the fit provider", async () => {
  dropped.files = [fileNamed("activity.fit")];
  renderWith(seed());

  fireEvent.click(await dropButton());

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.import.submitPreview",
    expect.objectContaining({ provider: "fit" }),
  );
});

test("dropping a .kml file dispatches submitPreview with the kml provider", async () => {
  dropped.files = [fileNamed("earth.kml")];
  renderWith(seed());

  fireEvent.click(await dropButton());

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.import.submitPreview",
    expect.objectContaining({ provider: "kml" }),
  );
});

test("dropping a .kmz file dispatches submitPreview with the kmz provider", async () => {
  dropped.files = [fileNamed("earth.kmz")];
  renderWith(seed());

  fireEvent.click(await dropButton());

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.import.submitPreview",
    expect.objectContaining({ provider: "kmz" }),
  );
});

test("dropping a .tcx file dispatches submitPreview with the tcx provider", async () => {
  dropped.files = [fileNamed("course.tcx")];
  renderWith(seed());

  fireEvent.click(await dropButton());

  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.import.submitPreview",
    expect.objectContaining({ provider: "tcx" }),
  );
});

test("the hint names the accepted formats and the size cap from the enforced constants", async () => {
  renderWith(seed());

  // The copy interpolates both, so a format added to the table shows up here without a
  // locale edit, and can never disagree with what the dropzone actually accepts.
  await dropButton();
  expect(screen.getByText("GPX, GeoJSON, KML, KMZ, FIT, TCX · up to 20 MB")).not.toBeNull();
});

test("the hint states the cap in megabytes of a million bytes, the unit it names", async () => {
  // A megabyte is 1,000,000 bytes wherever the word is read, so a 15,000,000-byte cap is 15 MB.
  // Divided by 1,024 twice it reads 14, a megabyte short of the file the target takes.
  renderWith(seed(), true, false, 15_000_000);

  await dropButton();
  expect(screen.getByText("GPX, GeoJSON, KML, KMZ, FIT, TCX · up to 15 MB")).not.toBeNull();
});

test("a cap that is not a whole number of megabytes is stated rounded down", async () => {
  // The sentence never promises a file the target refuses: 15,999,999 bytes is under 16 MB.
  renderWith(seed(), true, false, 15_999_999);

  await dropButton();
  expect(screen.getByText("GPX, GeoJSON, KML, KMZ, FIT, TCX · up to 15 MB")).not.toBeNull();
});

test("the cap the panel enforces is the cap the hint states", () => {
  // The default cap, read the way the hint reads it, is the whole number the copy prints.
  expect(convertDataSize(IMPORT_FILE_MAX_SIZE, "byte", "megabyte")).toBe(20);
});

test("dropping a file with an unknown extension sets the rejected Alert and dispatches nothing", async () => {
  dropped.files = [fileNamed("photo.png")];
  renderWith(seed());

  // No file provider matches the extension, so the drop is rejected: the local
  // Alert appears and no preview is submitted.
  expect(screen.queryByText(/can't be imported/i)).toBeNull();

  fireEvent.click(await dropButton());

  expect(screen.getByText(/can't be imported/i)).toBeTruthy();
  expect(dispatch).not.toHaveBeenCalled();
});

test("a Dropzone reject (too large / multiple files) surfaces the rejected Alert", async () => {
  renderWith(seed());

  fireEvent.click(await rejectButton());

  expect(screen.getByText(/can't be imported/i)).toBeTruthy();
  expect(dispatch).not.toHaveBeenCalled();
});

test("an open dropzone invites the drop", () => {
  renderWith(seed());

  expect(screen.getByText("Drop a track or click to browse")).toBeTruthy();
});

test("a dropzone gated on the activity says so instead of inviting a drop", () => {
  renderWith(seed(), false);

  // The gate is inert either way; what changes is whether the user can tell. An
  // unchanged invitation on a dead dropzone is the drop being swallowed in silence.
  expect(screen.getByText("Choose an activity first")).toBeTruthy();
  expect(screen.queryByText("Drop a track or click to browse")).toBeNull();
});

test("a dropzone held at the itinerary limit names the limit, not the missing activity", () => {
  renderWith(seed(), true, true);

  // Two gates, two different problems: one is a step not yet taken, the other is the
  // agreement's limit, which nothing in the panel moves. Reporting the wrong one sends the
  // user nowhere.
  expect(screen.getByText("You've reached the itinerary limit")).toBeTruthy();
  expect(screen.queryByText("Choose an activity first")).toBeNull();
});

test("a refused preview is reported at the input step", () => {
  const ui = seed();
  ui.getState().setImportStatus({
    kind: "error",
    message: "Segment limit reached.",
  });

  renderWith(ui);

  // A refused preview creates no draft, so the staging form that renders this
  // message never mounts. Without it the dropzone's spinner would stop and the
  // failure would show only in the network tab.
  expect(screen.getByText("Segment limit reached.")).toBeTruthy();
});

test.each([
  ["settling", "true"],
  ["previewing", "true"],
  ["idle", "false"],
] as const)("with the import %s, the drop target's wait shows: %s", async (kind, shown) => {
  // A change of activity at the file step previews the held file again, and the target shows the
  // wait from the change, before the preview it settles into is sent.
  const ui = seed();
  ui.getState().setImportStatus({ kind });

  renderWith(ui);
  await dropButton();

  expect(
    document.querySelector("[data-dropzone-loading]")?.getAttribute("data-dropzone-loading"),
  ).toBe(shown);
});

test("a stand-in holds the drop target's place until its chunk loads", async () => {
  // Last in the file on purpose, after every case that loaded the drop target's chunk. `lazy`
  // suspends once per module registry, so the control and the providers it reads are imported
  // over a new one: the stand-in shows again, whatever ran before.
  const fresh = await importAfresh(async () => ({
    FileDropInput: (await import("./FileDropInput.js")).FileDropInput,
    MountayaElementsProvider: (await import("@mountaya/elements-react")).MountayaElementsProvider,
    StudioProvider: (await import("../../headless/providers/studio.js")).StudioProvider,
  }));
  dropped.files = [fileNamed("route.gpx")];
  const { container } = renderWith(seed(), true, false, IMPORT_FILE_MAX_SIZE, fresh);

  // The stand-in is marked busy and states what the target will take, so the panel keeps its
  // layout and its reader the limits. The target itself is not there to drop on.
  const pending = container.querySelector<HTMLElement>("[aria-busy='true']");
  expect(pending).not.toBeNull();
  expect(pending?.textContent).toContain("GPX, GeoJSON, KML, KMZ, FIT, TCX · up to 20 MB");
  expect(screen.queryByRole("button", { name: "drop" })).toBeNull();

  // A file dropped on a page nothing handles replaces the page, which would end the studio
  // session a moment before the target existed. The stand-in takes the drop and does nothing.
  if (pending === null) {
    throw new Error("the stand-in is not rendered");
  }
  const over = createEvent.dragOver(pending);
  fireEvent(pending, over);
  const drop = createEvent.drop(pending);
  fireEvent(pending, drop);
  expect(over.defaultPrevented).toBe(true);
  expect(drop.defaultPrevented).toBe(true);
  expect(dispatch).not.toHaveBeenCalled();

  // Then the target, and a drop on it runs the preview.
  fireEvent.click(await dropButton());
  expect(container.querySelector("[aria-busy='true']")).toBeNull();
  expect(dispatch).toHaveBeenCalledWith(
    "studio.itinerary.import.submitPreview",
    expect.objectContaining({ provider: "gpx" }),
  );
});
