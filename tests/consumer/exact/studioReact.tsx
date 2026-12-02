/**
 * What a consumer compiling with `exactOptionalPropertyTypes` writes against
 * `@mountaya/studio-react`.
 *
 * Nothing here runs. `scripts/check/source/optional-members.test.mjs` compiles this module with the
 * flag on, against source, and it must report nothing. Each `undefined` below stands for a value a
 * caller forwards without knowing whether it holds one: a client built once a session exists, a
 * theme the host may leave to the studio.
 *
 * `oxc.config.mjs` excuses it from the undeclared-dependency rule, as a consumer's module with no
 * manifest of its own. The workspace links every `@mountaya/*` package at the root, as it does
 * for the suites beside this directory, which the rule's override for tests covers by name.
 */

import type { ReactNode } from "react";

import type { ToolBusContext, ToolBusDispatch } from "@mountaya/studio";
import {
  MountayaStudioHost,
  type MountayaStudioHostProps,
  type StudioDispatchFn,
  StudioProvider,
} from "@mountaya/studio-react";

/** The host's grouped configuration, each group stated and each member forwarded. */
export const configuration: Omit<MountayaStudioHostProps, "children"> = {
  appearance: {
    className: undefined,
    colorScheme: undefined,
    density: undefined,
    mantine: undefined,
    paint: undefined,
    style: undefined,
    theme: undefined,
    tokens: undefined,
  },
  assets: { activityIconUrl: undefined, demUrl: undefined, layerThumbnail: undefined },
  behavior: {
    billing: undefined,
    copilot: undefined,
    handlers: undefined,
    invalidateAiConfig: undefined,
    navigationBlocker: undefined,
    notify: undefined,
    onDispatch: undefined,
    recognizers: undefined,
    seams: { clock: undefined, storage: undefined },
    threadsUrl: undefined,
    url: undefined,
  },
  data: {
    organizations: undefined,
    persistence: undefined,
    queryClient: undefined,
    viewer: undefined,
  },
  i18n: { languageMark: undefined, languages: undefined, studioStrings: undefined },
  plugins: { engine: undefined, install: undefined, onError: undefined },
};

/** A verb dispatched with a layered context forwarded from a surface that may hold none. */
export const renamed = (dispatch: StudioDispatchFn) =>
  dispatch(
    "studio.itinerary.rename",
    { itineraryId: "itinerary", name: "Tour du Mont Blanc" },
    { context: undefined },
  );

/** The host mounted with every group forwarded from a place that may hold none. */
export const hosted = (children: ReactNode): ReactNode => (
  <MountayaStudioHost
    appearance={undefined}
    assets={undefined}
    behavior={undefined}
    client={undefined}
    data={undefined}
    i18n={undefined}
    itineraryId={undefined}
    plugins={undefined}
  >
    {children}
  </MountayaStudioHost>
);

/**
 * The headless provider over a dispatch slice a host wrote by hand, with the observation half
 * forwarded from a bridge that may hold none, and a seam forwarded the same way.
 */
export const provided = (
  slice: ToolBusDispatch<ToolBusContext>,
  children: ReactNode,
): ReactNode => (
  <StudioProvider
    behavior={{ seams: { clock: undefined, storage: undefined } }}
    data={{ bus: { ...slice, observe: undefined } }}
  >
    {children}
  </StudioProvider>
);
