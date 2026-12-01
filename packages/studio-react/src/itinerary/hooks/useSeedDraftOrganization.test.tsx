// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import {
  createStaticViewer,
  createUiStore,
  type StudioToolContext,
  type StudioToolInputs,
  type StudioToolOutputs,
  ToolBus,
} from "@mountaya/studio";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { useSeedDraftOrganization } from "./useSeedDraftOrganization.js";

/** The hook's own argument, restated so a case can change one field between renders. */
type SeedProps = Parameters<typeof useSeedDraftOrganization>[0];

const seed: SeedProps = {
  active: true,
  organizationId: null,
  setOrganization: "studio.itinerary.import.setOrganization",
};

/** A roster whose default organization is `defaultOrganizationId`. */
const rosterWith = (defaultOrganizationId: string | null): StudioOrganizations => ({
  isPersonalScope: (id) => id === null || id === undefined,
  readable: { isPending: false, options: [] },
  writable: {
    defaultOrganizationId,
    options: [],
    writableOrgIds: new Set(defaultOrganizationId === null ? [] : [defaultOrganizationId]),
  },
});

/**
 * setup mounts the hook under a real bus with a dispatch spy and the given roster, starting from
 * `initialProps`, so a case can re-render it with a later session state.
 */
const setup = (initialProps: SeedProps, defaultOrganizationId: string | null = "org-1") => {
  const bus = new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>();
  const dispatch = vi.spyOn(bus, "dispatch");
  const store = createUiStore();
  const ctx: StudioToolContext = {
    capabilities: new Set(["authenticated", "editor"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: store,
    viewer: createStaticViewer({ getUserId: () => "user-1" }),
  };

  const { rerender } = renderHook((props: SeedProps) => useSeedDraftOrganization(props), {
    initialProps,
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
        <StudioOrganizationsProvider organizations={rosterWith(defaultOrganizationId)}>
          {children}
        </StudioOrganizationsProvider>
      </StudioProvider>
    ),
  });

  return { ctx, dispatch, rerender, store };
};

test("an open, unowned draft is seeded to the viewer's default organization", () => {
  const { ctx, dispatch } = setup(seed);

  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.import.setOrganization", {
    organizationId: "org-1",
  });
});

test("the seed fires once, even while the session still reads unowned", () => {
  const { dispatch, rerender } = setup(seed);

  // The session answers the seed asynchronously, so the next render can still read null. A
  // second seed there would race a pick the reader makes in between.
  rerender(seed);
  rerender({ ...seed, organizationId: "org-2" });
  rerender(seed);

  expect(dispatch).toHaveBeenCalledTimes(1);
});

test("a draft that already has an owner is never overwritten", () => {
  const { dispatch } = setup({ ...seed, organizationId: "org-2" });

  expect(dispatch).not.toHaveBeenCalled();
});

test("the seed waits for its flow's gate, then fires", () => {
  const { ctx, dispatch, rerender } = setup({
    ...seed,
    active: false,
    setOrganization: "studio.itinerary.suggest.setOrganization",
  });

  expect(dispatch).not.toHaveBeenCalled();

  rerender({ ...seed, setOrganization: "studio.itinerary.suggest.setOrganization" });

  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.setOrganization", {
    organizationId: "org-1",
  });
});

test("a viewer with no default organization leaves the draft unowned", () => {
  // The commit then omits the id, which is how an organization-less viewer creates at all.
  const { dispatch } = setup(seed, null);

  expect(dispatch).not.toHaveBeenCalled();
});

test("a second session met by the same mounted surface is seeded too", () => {
  // The import surface stays mounted between two imports, and an open over an open import
  // replaces the session with one that has no owner. Once per draft session, not once per mount.
  const { dispatch, rerender, store } = setup({ ...seed, active: false });
  act(() => {
    store.getState().openImport("gpx");
  });
  rerender(seed);
  expect(dispatch).toHaveBeenCalledTimes(1);

  // The first session takes its owner, then another import replaces it.
  rerender({ ...seed, organizationId: "org-1" });
  act(() => {
    store.getState().openImport("gpx");
  });
  rerender(seed);

  expect(dispatch).toHaveBeenCalledTimes(2);
});

test("a draft that goes and comes back is seeded again", () => {
  const { dispatch, rerender } = setup(seed);
  expect(dispatch).toHaveBeenCalledTimes(1);

  rerender({ ...seed, active: false });
  rerender(seed);

  expect(dispatch).toHaveBeenCalledTimes(2);
});

test("an owner the reader cleared is left cleared for as long as the session stands", () => {
  const { dispatch, rerender, store } = setup({ ...seed, active: false });
  act(() => {
    store.getState().openImport("gpx");
  });
  rerender(seed);
  rerender({ ...seed, organizationId: "org-1" });

  // The reader clears the picker: the same session reads unowned again.
  rerender(seed);

  expect(dispatch).toHaveBeenCalledTimes(1);
});
