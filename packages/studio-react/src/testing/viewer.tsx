/**
 * The fixtures a consumer's suite gates a surface with: a viewer stated by what they hold and
 * what they are capped at, and the provider that stands a surface up over one.
 *
 * Published from `@mountaya/studio-react/testing`. The viewers are static: what a suite varies is
 * the ANSWER the viewer seam gives, so each fixture states that answer and implies nothing else.
 * Every fixture satisfies `StudioViewer` in full, so a member added to the seam fails to compile
 * here as it does in a host's own implementation.
 */

import { type ReactNode, useMemo, useState } from "react";

import {
  createStaticViewer,
  createUiStore,
  type StudioCapability,
  type StudioEntitlement,
  type StudioToolContext,
  type StudioViewer,
  ToolBus,
  type ToolBusDispatch,
  type ToolBusObserveOverrides,
  type UiStoreApi,
} from "@mountaya/studio";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import { StudioProvider } from "../headless/providers/studio.js";

/**
 * UNLIMITED is the seam's own spelling of "no ceiling", and the default here.
 *
 * Settled, and that distinction is load-bearing for anything gating on a resource ceiling: the
 * seam answers `null` for a cap until a host has one, and every proactive gate reads null as
 * "no ceiling", since refusing work a viewer may be entitled to for the length of a bootstrap is
 * the wrong direction to be wrong in. A harness that wants a cap to BITE has to state it.
 */
const UNLIMITED = -1;

/** The capabilities the wrapper grants: the whole editor studio, as a host that states none. */
const EDITOR_STUDIO_CAPABILITIES: readonly StudioCapability[] = [
  "authenticated",
  "editor",
  "embedding",
  "share",
];

/** What a harness varies about a viewer: what they hold, and what ceilings apply to them. */
export interface ViewerFixture {
  /** The features this viewer holds. Anything unnamed is withheld. */
  readonly entitlements?: readonly StudioEntitlement[] | undefined;
  /** The ceilings, each defaulting to none. A number a gate should reach has to be stated. */
  readonly limits?:
    | {
        /**
         * How many itineraries the viewer may own, in every scope a gate asks about. Omitted, no
         * ceiling applies.
         */
        readonly itineraries?: number | undefined;
      }
    | undefined;
}

/**
 * viewerWith is a settled viewer holding exactly the features named, under exactly the ceilings
 * named.
 *
 * One fixture, which follows the seam: an entitlement names a feature, so a feature implies no
 * ceiling and a ceiling implies no feature, and a suite states both halves of what it varies.
 * The ceiling defaults to none, so a suite whose gate turns on a cap states the number it turns
 * on.
 *
 * @example
 * ```tsx
 * const viewer = viewerWith({ entitlements: ["embed"], limits: { itineraries: 3 } });
 * ```
 */
export const viewerWith = ({ entitlements = [], limits = {} }: ViewerFixture = {}): StudioViewer =>
  createStaticViewer({
    getItineraryLimit: () => limits.itineraries ?? UNLIMITED,
    getUserId: () => "00000000-0000-0000-0000-000000000001",
    hasEntitlement: (entitlement) => entitlements.includes(entitlement),
  });

/**
 * unsettledViewer is a viewer that has answered nothing yet: the state a studio mounts in,
 * before its host's bootstrap lands.
 *
 * Named rather than spelled `createStaticViewer()` at a call site, so a harness exercising the
 * unsettled case says so and a harness that merely forgot to settle one is visible as the
 * difference.
 */
export const unsettledViewer = (): StudioViewer => createStaticViewer();

/** The props of {@link WithViewer}. */
export interface WithViewerProps {
  /**
   * The tool bus a surface beneath dispatches through, where a suite reads what a verb does:
   * `studioToolBus()` from `@mountaya/studio/testing` registers every verb of the studio. A verb
   * runs over the wrapper's store and viewer, with no map and no API, so a verb that reads either
   * answers its absence.
   *
   * Omitted, the wrapper holds an empty bus of its own, which answers every verb `unknown-tool`.
   */
  readonly bus?: (ToolBusDispatch<StudioToolContext> & ToolBusObserveOverrides) | undefined;
  /** The surface under test. */
  readonly children: ReactNode;
  /**
   * The UI store the test is already driving, where it has one.
   *
   * A provider nested inside another REPLACES the context rather than merging into it, so a
   * harness that mounted its own store under this one would lose the viewer again. Passing the
   * store in is what keeps the two facts a harness varies (who is reading, what the studio is
   * showing) on one provider. Omitted, the wrapper holds a store of its own for the life of the
   * mount.
   */
  readonly store?: UiStoreApi | undefined;
  /** The viewer the surface reads, from {@link viewerWith} or {@link unsettledViewer}. */
  readonly viewer: StudioViewer;
}

/**
 * WithViewer mounts the studio provider a surface needs to read an entitlement.
 *
 * The surfaces gated on an entitlement or a ceiling read the viewer seam, the same one the tool
 * handlers gate on, and the seam arrives on the studio's tool context. A harness that mounts a
 * store and no context renders a component that throws rather than one that renders refused, so
 * this wraps both, granting every capability of the editor studio (`authenticated`, `editor`,
 * `embedding` and `share`), as a host that states none does.
 *
 * What the wrapper holds of its own (a store, a bus) it holds for the life of the mount, so what
 * a surface wrote to it is still there after the wrapper renders again.
 *
 * @example
 * ```tsx
 * import { render } from "@testing-library/react";
 *
 * declare const surface: React.ReactNode;
 *
 * render(<WithViewer viewer={viewerWith({ entitlements: ["embed"] })}>{surface}</WithViewer>);
 * ```
 */
export const WithViewer = ({ bus, children, store, viewer }: WithViewerProps) => {
  // Built once, in the state's initializer: a store or a bus built in the render body is another
  // one at every render of the wrapper, and what a surface wrote to the last one is gone.
  const [ownStore] = useState(createUiStore);
  const [ownBus] = useState(() => new ToolBus<StudioToolContext>());
  const ui = store ?? ownStore;
  const context = useMemo<StudioToolContext>(
    () => ({
      capabilities: new Set(EDITOR_STUDIO_CAPABILITIES),
      map: null,
      saveFile: inertStudioSaveFile,
      ui,
      viewer,
    }),
    [ui, viewer],
  );

  return (
    <StudioProvider
      data={{
        bus: bus ?? ownBus,
        capabilities: EDITOR_STUDIO_CAPABILITIES,
        context,
        store: ui,
      }}
    >
      {children}
    </StudioProvider>
  );
};
