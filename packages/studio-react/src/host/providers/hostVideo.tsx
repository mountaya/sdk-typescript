import { createContext, type ReactNode, use } from "react";

import { useStableMembers } from "../../headless/hooks/useStableMembers.js";
import type { StudioHostBehaviorConfig, StudioVideoConfig } from "../../rules/studioConfig.js";

/**
 * StudioHostVideoBindings are the answers the export-as-video wizard a studio mounts takes from
 * the host above it: the host's `behavior.video`, member by member, and the
 * `behavior.invalidateAiConfig` the wizard's director shares with the co-pilot.
 */
interface StudioHostVideoBindings {
  readonly invalidateAiConfig: StudioHostBehaviorConfig["invalidateAiConfig"];
  readonly recoveryAddendum: StudioVideoConfig["recoveryAddendum"];
  readonly transformRequest: StudioVideoConfig["transformRequest"];
}

/** A host that binds nothing, and what a studio beneath no host reads. */
const unbound: StudioHostVideoBindings = {
  invalidateAiConfig: undefined,
  recoveryAddendum: undefined,
  transformRequest: undefined,
};

/**
 * StudioHostVideoContext carries the host's video bindings down to the wizard mount in
 * `MountayaStudio`.
 *
 * Its default binds nothing, which is a defined answer rather than a missing host: the wizard
 * then derives its preview's transform from the studio's map client, and its director reads the
 * playbook's recovery alone.
 */
const StudioHostVideoContext = createContext<StudioHostVideoBindings>(unbound);

/** StudioHostVideoProviderProps are the two host answers the bindings are built from. */
interface StudioHostVideoProviderProps {
  /** The surfaces beneath the host. */
  readonly children: ReactNode;
  /** The host's `behavior.invalidateAiConfig`. */
  readonly invalidateAiConfig: StudioHostBehaviorConfig["invalidateAiConfig"];
  /** The host's `behavior.video`. */
  readonly video: StudioHostBehaviorConfig["video"];
}

/**
 * StudioHostVideoProvider publishes a host's video bindings to everything beneath it.
 *
 * `MountayaStudioHost` mounts one whatever it states, with its own answer, so a host nested in
 * another and stating nothing binds nothing rather than inheriting the enclosing host's: a
 * transform carries a credential, and a nested host draws through a client of its own.
 *
 * The bindings are one object for as long as their members are the ones the render before
 * stated, so a `behavior.video` written inline renders nothing beneath again. A member's own
 * identity is the host's, as its docblock states.
 */
export const StudioHostVideoProvider = ({
  children,
  invalidateAiConfig,
  video,
}: StudioHostVideoProviderProps) => {
  const bindings = useStableMembers<StudioHostVideoBindings>({
    invalidateAiConfig,
    recoveryAddendum: video?.recoveryAddendum,
    transformRequest: video?.transformRequest,
  });

  return <StudioHostVideoContext value={bindings}>{children}</StudioHostVideoContext>;
};

/**
 * useStudioHostVideo answers the video bindings of the nearest studio host, or none beneath no
 * host.
 */
export const useStudioHostVideo = (): StudioHostVideoBindings => use(StudioHostVideoContext);
