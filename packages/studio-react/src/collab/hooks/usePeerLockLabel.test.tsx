// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import type { PeerNameResolver } from "@mountaya/elements/collab";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { usePeerLockLabel, usePeerLockLabels } from "./usePeerLockLabel.js";

/**
 * The lock copy a peer-locked row shows, resolved through the peer-name seam a host supplies.
 *
 * The seam is a factory over the organization, as the published shape has it, and a studio whose
 * directory cannot name the holder still draws the lock: it says so in the name-less sentence.
 */

// The copy keeps its line break. The tooltip flattens it for an accessible name, the hook does
// not, so what a surface receives is the sentence as the bundle writes it.
const NAMED = "Ben Carter is editing this.\nTry again when they're done.";
const NAMELESS = "A collaborator is editing this.\nTry again when they're done.";

const members = new Map([["u2", "Ben Carter"]]);
const resolvePeerName = (): PeerNameResolver => (userId) => members.get(userId) ?? null;
const store = createUiStore();

/** Providers mounts the studio context the hooks read the seam and the words through. */
const Providers = ({ children }: { children: ReactNode }): ReactElement => (
  <StudioProvider behavior={{ resolvePeerName }} data={{ store }}>
    {children}
  </StudioProvider>
);

afterEach(cleanup);

test("a held row names its holder from the member list", () => {
  const { result } = renderHook(() => usePeerLockLabel("u2"), { wrapper: Providers });

  expect(result.current).toBe(NAMED);
});

test("a holder the directory cannot name reads the name-less sentence", () => {
  const { result } = renderHook(() => usePeerLockLabel("ghost"), { wrapper: Providers });

  expect(result.current).toBe(NAMELESS);
});

test("the resolver answers each row in the words the single-row hook uses", () => {
  const { result } = renderHook(
    () => ({ resolve: usePeerLockLabels(), single: usePeerLockLabel("u2") }),
    { wrapper: Providers },
  );

  expect(result.current.resolve("u2")).toBe(result.current.single);
  expect(result.current.resolve("ghost")).toBe(NAMELESS);
});
