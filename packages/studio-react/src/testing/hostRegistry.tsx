import { type ReactNode, useState } from "react";

import {
  type StudioToolContext,
  type StudioToolInputs,
  type StudioToolOutputs,
  ToolBus,
} from "@mountaya/studio";

import {
  type StudioHostRegistry,
  StudioHostRegistryProvider,
} from "../host/providers/hostRegistry.js";

/**
 * The fixtures a consumer's suite stands a map-publishing surface up with: a host registry that
 * records every call, and the provider that mounts one.
 *
 * Published from `@mountaya/studio-react/testing`. The registry is a FULL object literal over
 * {@link StudioHostRegistry}, so a member added to the interface fails to compile here as it does
 * in a host's own registry, and the fixture cannot drift from the seam it stands in for.
 */

/**
 * SpyFactory is `vi.fn` without naming it.
 *
 * This is a plain module rather than a `.test` file, so importing `vitest` here would put the
 * runner in the package's own graph. Taking the factory as a parameter is the same answer
 * `createMapClientSpy` reached for the published map double.
 */
type SpyFactory = <TArgs extends unknown[]>(
  implementation?: (...args: TArgs) => void,
) => ((...args: TArgs) => void) & { mock: { calls: TArgs[] } };

/** A recording function that satisfies every registry member, without a runner. */
const recorder = () => {
  const calls: unknown[][] = [];
  const fn = (...args: unknown[]) => {
    calls.push(args);
  };
  fn.calls = calls;

  return fn;
};

/**
 * fakeStudioHostRegistry builds the map-lifecycle registry a surface reads through
 * `useStudioHostRegistry`, so a suite can drive ONE surface without assembling a studio around
 * it.
 *
 * Every member records its calls, which is what makes the registry assertable as well as
 * satisfiable: a test that cares whether a surface published its map reads `onClientReady`
 * directly rather than inferring it from something downstream. Pass `vi.fn` as `spy` where a
 * suite wants matcher support on those calls. Overrides are merged last, so a harness names
 * only the members its subject touches.
 *
 * `bus` is a real, EMPTY bus rather than a double. A surface that reaches for it is one wiring
 * an agent run, and what it does with it (reading the manifest for a capability set) needs a
 * bus that answers rather than a spy that records; an empty one answers an empty manifest,
 * which is the right thing for a harness that registered no tools.
 */
export const fakeStudioHostRegistry = (
  overrides: Partial<StudioHostRegistry> = {},
  spy: SpyFactory | typeof recorder = recorder,
): StudioHostRegistry => ({
  bus: new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>(),
  client: null,
  onClientDestroy: spy(),
  onClientReady: spy(),
  registerCollab: spy(),
  registerTabs: spy(),
  registerVideoMap: spy(),
  unregisterCollab: spy(),
  unregisterTabs: spy(),
  unregisterVideoMap: spy(),
  ...overrides,
});

/** The props of {@link WithStudioHostRegistry}. */
export interface WithStudioHostRegistryProps {
  /** The surface under test. */
  readonly children: ReactNode;
  /**
   * The registry the surface reads, where a suite asserts on its calls: one from
   * {@link fakeStudioHostRegistry}, with `vi.fn` as its spy. Omitted, the wrapper holds one of its
   * own for the life of the mount.
   */
  readonly registry?: StudioHostRegistry | undefined;
}

/**
 * WithStudioHostRegistry mounts one, for the common case where a harness needs the seam to
 * exist and does not assert on it: a surface that publishes its map on mount, say, whose test
 * is about what it renders.
 *
 * Where a suite passes no registry, the wrapper holds one of its own for the life of the mount:
 * one registry and one bus, whatever number of times the wrapper renders.
 */
export const WithStudioHostRegistry = ({ children, registry }: WithStudioHostRegistryProps) => {
  // Built once, in the state's initializer: a registry built in the render body is another
  // registry, with another bus, at every render of the wrapper.
  const [ownRegistry] = useState(() => fakeStudioHostRegistry());

  return (
    <StudioHostRegistryProvider registry={registry ?? ownRegistry}>
      {children}
    </StudioHostRegistryProvider>
  );
};
