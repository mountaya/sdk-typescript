// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { MountayaMap } from "@mountaya/elements";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createUiStore } from "@mountaya/studio";
import { type FakeStudioUrlSeam, fakeStudioUrlSeam } from "@mountaya/studio/testing";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { useStudioLayersScope } from "./useStudioLayersScope.js";

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

const ROOT = "root-org";

/** A host's roster whose personal space is the absent id and the shared root organization. */
const roster: StudioOrganizations = {
  isPersonalScope: (organizationId) =>
    organizationId === null || organizationId === undefined || organizationId === ROOT,
  readable: { isPending: false, options: [] },
  writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set<string>() },
};

/** A map double that records the scopes it is told to read its manifest for. */
const scopedMap = () => {
  const setLayersOrganization = vi.fn<(organizationId: string | null) => void>();

  return {
    map: { setLayersOrganization } as unknown as MountayaMap,
    setLayersOrganization,
  };
};

/** mount runs the hook over `map` and the studio's URL seam `url`. */
const mount = (map: MountayaMap | null, url: FakeStudioUrlSeam) =>
  renderHook(() => useStudioLayersScope(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MountayaElementsProvider map={map}>
        <StudioOrganizationsProvider organizations={roster}>
          <StudioProvider
            data={{ context: { capabilities: new Set<string>(), url }, store: createUiStore() }}
          >
            {children}
          </StudioProvider>
        </StudioOrganizationsProvider>
      </MountayaElementsProvider>
    ),
  });

test("reads the manifest for the organization whose collections the studio shows", () => {
  const { map, setLayersOrganization } = scopedMap();

  mount(map, fakeStudioUrlSeam({ organization_id: "org-1" }));

  expect(setLayersOrganization).toHaveBeenCalledExactlyOnceWith("org-1");
});

test("reads the manifest of the personal space, in every spelling of it, as naming none", () => {
  // The API answers the personal space for a read that names no organization, and refuses the
  // shared root's own id: so an absent key and the root id alike reach the map as null.
  for (const url of [fakeStudioUrlSeam(), fakeStudioUrlSeam({ organization_id: ROOT })]) {
    const { map, setLayersOrganization } = scopedMap();

    mount(map, url);

    expect(setLayersOrganization).toHaveBeenCalledExactlyOnceWith(null);
    cleanup();
  }
});

test("follows the scope as the reader moves to another", () => {
  const { map, setLayersOrganization } = scopedMap();
  const url = fakeStudioUrlSeam({ organization_id: "org-1" });
  mount(map, url);

  act(() => {
    void url.write({ organization_id: undefined });
  });

  expect(setLayersOrganization.mock.calls).toEqual([["org-1"], [null]]);
});

test("does nothing while no map is in context", () => {
  // Inert rather than an error: the map mounts a beat after the studio does.
  expect(() => mount(null, fakeStudioUrlSeam({ organization_id: "org-1" }))).not.toThrow();
});
