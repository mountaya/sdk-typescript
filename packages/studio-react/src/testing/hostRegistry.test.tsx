// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { useStudioHostRegistry } from "../host/providers/hostRegistry.js";
import { fakeStudioHostRegistry, WithStudioHostRegistry } from "./hostRegistry.js";

/**
 * The host registry double a consumer's suite mounts a studio surface under: every member
 * answers, each records what it was called with, and an override is the last word.
 */

afterEach(cleanup);

/** The capabilities a manifest is asked under: all of them, so a registered tool would show. */
const everyCapability: ReadonlySet<string> = new Set(["authenticated", "editor"]);

describe("fakeStudioHostRegistry", () => {
  it("holds no map client, and a bus with no tool registered", () => {
    const registry = fakeStudioHostRegistry();

    expect(registry.client).toBeNull();
    expect(registry.bus.manifest(everyCapability)).toEqual([]);
  });

  it("hands each registry a bus of its own", () => {
    expect(fakeStudioHostRegistry().bus).not.toBe(fakeStudioHostRegistry().bus);
  });

  it("answers every member a surface calls, with nothing thrown", () => {
    const registry = fakeStudioHostRegistry();
    const client: MapClient = createMapClientSpy(vi.fn);

    expect(() => {
      registry.onClientReady(client);
      registry.onClientDestroy();
      registry.registerVideoMap(client);
      registry.unregisterVideoMap();
      registry.unregisterCollab();
      registry.unregisterTabs();
    }).not.toThrow();
  });

  it("records each member's calls under the spy factory a suite hands it", () => {
    const registry = fakeStudioHostRegistry({}, vi.fn);
    const client: MapClient = createMapClientSpy(vi.fn);

    registry.onClientReady(client);
    registry.registerVideoMap(client);
    registry.unregisterVideoMap();

    expect(registry.onClientReady).toHaveBeenCalledExactlyOnceWith(client);
    expect(registry.registerVideoMap).toHaveBeenCalledExactlyOnceWith(client);
    expect(registry.unregisterVideoMap).toHaveBeenCalledTimes(1);
    expect(registry.onClientDestroy).not.toHaveBeenCalled();
  });

  it("merges an override last, over the member it names and over no other", () => {
    const client: MapClient = createMapClientSpy(vi.fn);
    const onClientDestroy = vi.fn();

    const registry = fakeStudioHostRegistry({ client, onClientDestroy }, vi.fn);
    registry.onClientDestroy();

    expect(registry.client).toBe(client);
    expect(registry.onClientDestroy).toBe(onClientDestroy);
    expect(onClientDestroy).toHaveBeenCalledTimes(1);
    expect(registry.onClientReady).not.toBe(onClientDestroy);
  });
});

describe("WithStudioHostRegistry", () => {
  it("lets useStudioHostRegistry answer with no host mounted", () => {
    const hook = renderHook(() => useStudioHostRegistry(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithStudioHostRegistry>{children}</WithStudioHostRegistry>
      ),
    });

    expect(hook.result.current.client).toBeNull();
    expect(hook.result.current.bus.manifest(everyCapability)).toEqual([]);
  });

  it("hands down the registry it is given, by identity", () => {
    const registry = fakeStudioHostRegistry();

    const hook = renderHook(() => useStudioHostRegistry(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithStudioHostRegistry registry={registry}>{children}</WithStudioHostRegistry>
      ),
    });

    expect(hook.result.current).toBe(registry);
  });

  it("keeps the registry of its own, and its bus, across its renders", () => {
    const hook = renderHook(() => useStudioHostRegistry(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithStudioHostRegistry>{children}</WithStudioHostRegistry>
      ),
    });
    const first = hook.result.current;

    hook.rerender();

    expect(hook.result.current).toBe(first);
    expect(hook.result.current.bus).toBe(first.bus);
  });
});
