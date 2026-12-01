// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  MountayaAuthenticationError,
  MountayaConfigurationError,
  MountayaConnectionError,
  MountayaForbiddenError,
  MountayaNotFoundError,
  MountayaServerError,
} from "@mountaya/client";
import { useCollection, useMountaya } from "@mountaya/client-react";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { createUiStore, type ToolCapability } from "@mountaya/studio";

import { elementTranslations } from "../../test/studioLanguages.js";
import { StudioProvider } from "../headless/providers/studio.js";
import { ZoneForm } from "../zone/components/ZoneForm.js";
import { makeItineraryFixture } from "./itinerary.js";
import { type MountayaClientAnswers, WithMountayaClient } from "./mountayaClient.js";

/**
 * The transport stand-in a consumer's suite mounts a surface with reads under: every request is
 * answered from the table the suite hands, anything else is refused as the API refuses an
 * unknown resource, and nothing reaches the network.
 */

afterEach(cleanup);

beforeEach(() => {
  // A request that left the machine would reach this, and none may.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("a request left the machine"))),
  );
  // The zone form's controls read matchMedia and ResizeObserver, and its autosized description
  // reads the document's fonts; happy-dom has none of them.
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
  Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** wrapperOver is the wrapper a hook is rendered in, over `answers`. */
const wrapperOver =
  (answers?: MountayaClientAnswers) =>
  ({ children }: { children: ReactNode }) => (
    <WithMountayaClient answers={answers}>{children}</WithMountayaClient>
  );

describe("WithMountayaClient", () => {
  it("answers a read from the table, by its method and its path", async () => {
    const { result } = renderHook(() => useCollection("col-1"), {
      wrapper: wrapperOver({
        "GET /v1/collections/col-1": {
          data: { id: "col-1", name: "Alps" },
        },
      }),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // A member the collection's type marks required and nullable, which the table leaves out,
    // reads null as the answer is decoded, so the record is matched by the members it states.
    expect(result.current.data).toMatchObject({ id: "col-1", name: "Alps" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a request the table does not hold as the client's own not-found error", async () => {
    const { result } = renderHook(() => useCollection("col-unknown"), {
      wrapper: wrapperOver({ "GET /v1/collections/col-1": { data: [] } }),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(MountayaNotFoundError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { error: MountayaAuthenticationError, status: 401 },
    { error: MountayaForbiddenError, status: 403 },
    { error: MountayaServerError, status: 503 },
  ])(
    "answers $status where the table states it, as the client's own error",
    async ({ error, status }) => {
      const { result } = renderHook(() => useCollection("col-1"), {
        wrapper: wrapperOver({
          "GET /v1/collections/col-1": { body: { message: "refused" }, status },
        }),
      });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.error).toBeInstanceOf(error);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("answers a refused request once: the client retries nothing, so a 503 settles at once", async () => {
    let asked = 0;
    const answers: MountayaClientAnswers = {};
    Object.defineProperty(answers, "GET /v1/collections/col-1", {
      enumerable: true,
      get: () => {
        asked += 1;
        // A status the client retries by default, so a retry would ask the table again.
        return { status: 503 };
      },
    });
    const { result } = renderHook(() => useCollection("col-1"), {
      wrapper: wrapperOver(answers),
    });

    await waitFor(() => expect(result.current.error).toBeInstanceOf(MountayaServerError));
    expect(asked).toBe(1);
  });

  it.each([99, 600, 4033])(
    "refuses a stated status of %s, which no response carries, by its key and its value",
    async (status) => {
      const { result } = renderHook(() => useCollection("col-1"), {
        wrapper: wrapperOver({ "GET /v1/collections/col-1": { status } }),
      });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.error).toBeInstanceOf(MountayaConnectionError);
      const cause = result.current.error?.cause;
      expect(cause).toBeInstanceOf(MountayaElementsError);
      expect(cause instanceof Error ? cause.message : "").toBe(
        `WithMountayaClient answers GET /v1/collections/col-1 with status ${status}, which no response carries: state one from 200 to 599.`,
      );
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("reads a body whose members are not a status and a body alone as the body itself", async () => {
    const { result } = renderHook(() => useCollection("col-1"), {
      wrapper: wrapperOver({
        "GET /v1/collections/col-1": {
          data: { id: "col-1", name: "Alps" },
          status: 200,
        },
      }),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toMatchObject({ id: "col-1", name: "Alps" });
  });

  it("keys an answer by a method in capitals and a path from the root, which the compiler holds", () => {
    const refuted = <T extends false>(_probe: T): false => false;
    const held = <T extends true>(_probe: T): true => true;

    expect(
      held<"GET /v1/collections/col-1" extends keyof MountayaClientAnswers ? true : false>(true),
    ).toBe(true);
    // A method in lower case, and a path written without its leading slash, are no key at all.
    expect(
      refuted<"get /v1/collections/col-1" extends keyof MountayaClientAnswers ? true : false>(
        false,
      ),
    ).toBe(false);
    expect(
      refuted<"GET v1/collections/col-1" extends keyof MountayaClientAnswers ? true : false>(false),
    ).toBe(false);
  });

  it("mints its session for the user it names, and the client acts as that user", () => {
    const named = renderHook(() => useMountaya(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithMountayaClient userId="user-1">{children}</WithMountayaClient>
      ),
    });

    expect(named.result.current.transport.actsAsMember).toBe(true);
  });

  it("refuses a write locally under a session minted without user_id", async () => {
    const nobody = renderHook(() => useMountaya(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithMountayaClient userId={null}>{children}</WithMountayaClient>
      ),
    });

    expect(nobody.result.current.transport.actsAsMember).toBe(false);
    await expect(
      nobody.result.current.studio.collections.patchCollection({
        body: { name: "Alps" },
        collection_id: "col-1",
      }),
    ).rejects.toBeInstanceOf(MountayaConfigurationError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("leaves the client untold whom the session names when no user is stated", () => {
    const untold = renderHook(() => useMountaya(), { wrapper: wrapperOver() });

    expect(untold.result.current.transport.actsAsMember).toBeUndefined();
  });

  it("keeps one client for the life of a mount, and builds another for the next mount", () => {
    const first = renderHook(() => useMountaya(), { wrapper: wrapperOver() });
    const held = first.result.current;
    first.rerender();
    expect(first.result.current).toBe(held);

    const second = renderHook(() => useMountaya(), { wrapper: wrapperOver() });
    expect(second.result.current).not.toBe(held);
  });

  it("stands up a zone form whose inherited collections are read through the transport", async () => {
    // A create begun inside an open itinerary states the collections the zone is filed into,
    // which the form reads over the transport: outside a client provider it throws at mount.
    const store = createUiStore();
    const itinerary = { ...makeItineraryFixture(), id: "itin-1", name: "Tour du Mont Blanc" };
    store.getState().setActiveItinerary(itinerary);
    store.getState().resetZoneCreate({
      inheritItinerary: true,
      method: "reachability",
      origin: [6.86, 45.83],
    });

    render(
      <WithMountayaClient
        answers={{
          // The collections holding the itinerary: the listing filtered by its id, keyed by the
          // path alone, as every answer of the table is.
          "GET /v1/collections": {
            data: [{ id: "col-chamonix", name: "Chamonix" }],
            extensions: { metadata: { pagination: { limit: 50, next_cursor: null } } },
          },
        }}
      >
        <MountayaElementsProvider language="en" translations={elementTranslations}>
          <MantineProvider>
            <StudioProvider
              data={{
                context: { capabilities: new Set<ToolCapability>(["authenticated", "editor"]) },
                store,
              }}
            >
              <ZoneForm />
            </StudioProvider>
          </MantineProvider>
        </MountayaElementsProvider>
      </WithMountayaClient>,
    );

    expect(await screen.findByText(/Chamonix/)).toBeTruthy();
    expect(screen.getByText(/Tour du Mont Blanc/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});
