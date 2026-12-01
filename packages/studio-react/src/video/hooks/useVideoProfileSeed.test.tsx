// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { createMemoryViewer, type StudioViewer } from "@mountaya/studio";

import { WithViewer } from "../../testing/viewer.js";

/**
 * The seed the export's profile overlay opens on.
 *
 * What it promises is WHEN as much as what: the viewer's preferences at open time, narrowed onto
 * the overlay's own vocabulary, and never again while the wizard stays open, because from then on
 * a units or language change in the step belongs to the export alone.
 */

const dispatch = vi.hoisted(() =>
  vi.fn(async (_name: string, _input: unknown) => ({ ok: true as const, summary: "" })),
);

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

const { useVideoProfileSeed } = await import("./useVideoProfileSeed.js");

/** seedFor opens the seed under a viewer, as the wizard does when it mounts. */
const seedFor = (viewer: StudioViewer): void => {
  renderHook(() => useVideoProfileSeed(), {
    wrapper: ({ children }: { children: ReactNode }): ReactElement => (
      <WithViewer viewer={viewer}>{children}</WithViewer>
    ),
  });
};

afterEach(() => {
  cleanup();
  dispatch.mockClear();
});

test("the export opens in the units and the language the viewer reads the studio in", () => {
  seedFor(
    createMemoryViewer({
      language: "fr",
      length: "imperial",
      pace: "per-distance",
      slope: "percentage",
    }),
  );

  expect(dispatch.mock.calls).toEqual([
    [
      "studio.video.profile.units.set",
      { length: "imperial", pace: "per-distance", slope: "percentage" },
    ],
    ["studio.video.profile.language.set", { language: "fr" }],
  ]);
});

test("a preference the viewer has not stated, or one the overlay cannot speak, opens on the default", () => {
  seedFor(createMemoryViewer({ language: "pt-BR" }));

  expect(dispatch.mock.calls).toEqual([
    ["studio.video.profile.units.set", { length: "metric", pace: "per-time", slope: "degrees" }],
    ["studio.video.profile.language.set", { language: "en" }],
  ]);
});

test("a preference changed while the wizard is open leaves the export's own choice alone", () => {
  const viewer = createMemoryViewer({ length: "metric" });
  seedFor(viewer);
  dispatch.mockClear();

  act(() => {
    viewer.setPreferences({ length: "imperial" });
  });

  expect(dispatch).not.toHaveBeenCalled();
});
