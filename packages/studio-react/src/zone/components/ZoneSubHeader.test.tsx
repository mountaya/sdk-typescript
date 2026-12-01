// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { Polygon } from "geojson";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Zone } from "@mountaya/client";
import {
  collabResourceKey,
  createStaticViewer,
  createUiStore,
  registerStudioTools,
  type StudioToolContext,
  type StudioToolInputs,
  type StudioToolOutputs,
  ToolBus,
} from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { StudioHostRegistryProvider } from "../../host/providers/hostRegistry.js";
import { fakeStudioHostRegistry } from "../../testing/hostRegistry.js";
import { ZoneSubHeader } from "./ZoneSubHeader.js";

// The band states how old the live version is, a reading of the clock, so the clock is pinned
// three days past the fixture's publication. Only Date is faked.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-02-04T10:00:00Z"));
});

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

const polygon: Polygon = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

/** zone builds the bound zone the band reads: its id, its owner and its publication fields. */
const zone = (fields: Partial<Zone>): Zone =>
  ({
    created_by: { id: "user-1" },
    has_unpublished_changes: false,
    id: "zone-1",
    organization_id: "org-1",
    published_at: new Date("2026-02-01T10:00:00Z"),
    status: "published",
    ...fields,
  }) as Zone;

/**
 * mount renders the band over a real bus and a real ui store, so the publish it offers is
 * dispatched through the seam every studio action uses and its blockers are read from the store
 * the editor writes. The publish verb is intercepted, since this harness wires no persistence.
 */
const mount = (options: {
  agentDriving?: boolean;
  /** Arm a reshape of the bound zone, with its shape changed and not saved when `dirty`. */
  reshape?: "clean" | "dirty";
  peerLock?: boolean;
  /** Mount a roster that calls the zone's organization PERSONAL. */
  personalScope?: boolean;
  /** Mount a viewer whose organization's agreement does not include Map Publishing. */
  withoutPublish?: boolean;
  /** The organizations the reader holds a write role in; left out, no roster is stated. */
  writableOrgIds?: readonly string[];
  zone: Zone | null;
}) => {
  const bus = new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>();
  registerStudioTools(bus, createStudioHandlers());

  const ui = createUiStore();
  ui.setState((state) => ({
    ...state,
    activeZone: options.zone,
    agentDriving: options.agentDriving ?? false,
    collabByResource:
      options.peerLock && options.zone
        ? {
            [collabResourceKey({ id: options.zone.id, kind: "zones" })]: {
              locks: { [`zone:${options.zone.id}`]: "peer-9" },
              peerDrafts: {},
              peers: {},
            },
          }
        : {},
  }));
  if (options.reshape !== undefined && options.zone) {
    ui.getState().beginZoneEdit({
      intent: "edit",
      level: "warning",
      mode: "polygon",
      seedGeometry: polygon,
      zoneId: options.zone.id,
    });
    if (options.reshape === "dirty") {
      ui.getState().pushZoneDraft({
        coordinates: [
          [
            [6, 45],
            [6.2, 45],
            [6.2, 45.2],
            [6, 45],
          ],
        ],
        type: "Polygon",
      });
    }
  }

  const ctx: StudioToolContext = {
    bus,
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui,
    viewer: createStaticViewer({
      hasEntitlement: (entitlement) => entitlement === "publish" && !options.withoutPublish,
    }),
  };

  const real = bus.dispatch.bind(bus);
  const dispatch = vi
    .spyOn(bus, "dispatch")
    .mockImplementation((dispatchCtx, name, input) =>
      name === "studio.zone.publish"
        ? Promise.resolve({ ok: true, summary: "Done." })
        : real(dispatchCtx, name as never, input as never),
    );

  const organizations = {
    isPersonalScope: (id: string | null | undefined) =>
      id === null || id === undefined || (options.personalScope === true && id === "org-1"),
    readable: { isPending: false, options: [] },
    writable: {
      defaultOrganizationId: null,
      options: [],
      writableOrgIds: new Set<string>(options.writableOrgIds ?? []),
    },
  } as StudioOrganizations;

  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: bus, context: ctx, store: ui }}>
      <MantineProvider>
        <StudioHostRegistryProvider registry={fakeStudioHostRegistry({ bus })}>
          {options.personalScope || options.writableOrgIds !== undefined ? (
            <StudioOrganizationsProvider organizations={organizations}>
              {children}
            </StudioOrganizationsProvider>
          ) : (
            children
          )}
        </StudioHostRegistryProvider>
      </MantineProvider>
    </StudioProvider>
  );

  const view = render(<ZoneSubHeader />, { wrapper });

  return { container: view.container, ctx, dispatch, ui };
};

test("names a draft zone's state and offers the act that changes it", () => {
  mount({ zone: zone({ published_at: null, status: "draft" }) });

  expect(screen.getByText("Draft")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
  // There is no live version to be old.
  expect(screen.queryByText(/ago/)).toBeNull();
});

test("names unpublished edits beside how old the live version is", () => {
  mount({ zone: zone({ has_unpublished_changes: true }) });

  expect(screen.getByText("Modified")).not.toBeNull();
  expect(screen.getByText(/3 days ago/)).not.toBeNull();
  expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
});

test("a settled zone swaps the verb for the positive status, which answers nothing", () => {
  mount({ zone: zone({}) });

  expect(screen.getByText("Published")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  expect(screen.getByText("Up to date")).not.toBeNull();
});

test("publishes the bound zone through the bus", async () => {
  const { ctx, dispatch } = mount({ zone: zone({ has_unpublished_changes: true }) });

  await act(async () => {
    screen.getByRole("button", { name: "Publish" }).click();
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.zone.publish", { zoneId: "zone-1" });
});

test("stands the action down while the co-pilot is driving", () => {
  mount({ agentDriving: true, zone: zone({ has_unpublished_changes: true }) });

  expect(screen.getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(true);
});

test("stands the action down while a collaborator holds the zone", () => {
  mount({ peerLock: true, zone: zone({ has_unpublished_changes: true }) });

  expect(screen.getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(true);
});

test("a reshape of the zone that holds what was saved leaves the act offered", () => {
  // A hand-drawn zone opens with its reshape armed: that is the panel at rest, not an edit.
  mount({ reshape: "clean", zone: zone({ has_unpublished_changes: true }) });

  expect(screen.getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(false);
});

test("a reshape of the zone with a shape not saved stands the act down", () => {
  mount({ reshape: "dirty", zone: zone({ has_unpublished_changes: true }) });

  expect(screen.getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(true);
});

test("a zone form holding fields not saved stands the act down, with why", () => {
  // A name typed and not saved: publishing would freeze the zone without it. The form states it
  // on the store, since only the form holds what its reader typed.
  const { ui } = mount({ reshape: "clean", zone: zone({ has_unpublished_changes: true }) });

  act(() => {
    ui.getState().setZoneFormUnsaved(true);
  });

  const publish = screen.getByRole("button", { name: "Publish" });
  expect(publish.hasAttribute("disabled")).toBe(true);
  // The disabled button's shim carries the reason to the pointer.
  expect(publish.parentElement?.tagName).toBe("SPAN");

  // Saved, or put back: the act is offered again.
  act(() => {
    ui.getState().setZoneFormUnsaved(false);
  });

  expect(screen.getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(false);
});

test("a zone form holding fields not saved stands the act down with no reshape armed", () => {
  // A computed zone opens with no reshape armed, and its parameters live in the form alone.
  const { ui } = mount({ zone: zone({ has_unpublished_changes: true }) });

  act(() => {
    ui.getState().setZoneFormUnsaved(true);
  });

  expect(screen.getByRole("button", { name: "Publish" }).hasAttribute("disabled")).toBe(true);
});

test("a personal zone shows a state pill where the act would be, and nothing to press", () => {
  mount({ personalScope: true, zone: zone({ published_at: null, status: "draft" }) });

  expect(screen.getByText("Personal")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
});

test("a viewer without the publish entitlement is told the state and offered no act", () => {
  mount({ withoutPublish: true, zone: zone({ has_unpublished_changes: true }) });

  expect(screen.getByText("Modified")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
});

test("a member whose role reads only is told the state and offered no act", () => {
  mount({ writableOrgIds: [], zone: zone({ has_unpublished_changes: true }) });

  expect(screen.getByText("Modified")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
});

test("a member who holds a write role in the zone's organization is offered the act", () => {
  mount({ writableOrgIds: ["org-1"], zone: zone({ has_unpublished_changes: true }) });

  expect(screen.getByRole("button", { name: "Publish" })).not.toBeNull();
});

test("renders nothing while no saved zone is bound", () => {
  const { container } = mount({ zone: null });

  expect(container.querySelector("button")).toBeNull();
  expect(screen.queryByText("Draft")).toBeNull();
});
