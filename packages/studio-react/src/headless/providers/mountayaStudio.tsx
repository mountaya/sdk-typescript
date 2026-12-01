import type { ReactNode } from "react";

import {
  MountayaElementsProvider,
  type MountayaElementsProviderProps,
} from "@mountaya/elements-react/headless";
import type { ToolBusContext } from "@mountaya/studio";

import { StudioProvider, type StudioProviderProps } from "./studio.js";

/**
 * MountayaStudioProviderProps is what {@link MountayaStudioProvider} takes: the groups
 * `StudioProvider` takes, and the map and the client the elements read.
 */
export interface MountayaStudioProviderProps<
  TCtx extends ToolBusContext = ToolBusContext,
> extends StudioProviderProps<TCtx> {
  /**
   * The client an element resolves an id through, when it is handed one instead of geometry.
   *
   * Top-level rather than in `data`, matching `MountayaStudioHost`: it is the one thing a
   * surface reading Mountaya data cannot be mounted without.
   */
  readonly client?: MountayaElementsProviderProps["client"];
  /**
   * The map the controls drive, when there is one.
   *
   * Top-level because it is the seam this component exists to add: the studio half has no map
   * and the elements half is nothing without one, so burying it in a group would hide the
   * difference between the two providers this composes.
   */
  readonly map?: MountayaElementsProviderProps["map"];
}

/**
 * MountayaStudioProvider is both providers, mounted once.
 *
 * A studio needs seams from two places: those an ELEMENT needs (a map, a glyph set, copy) and
 * those a studio adds on top (a bus, the capabilities the surface holds, and the store the bus
 * writes). Those are genuinely two concerns, which is why they are two contexts and stay two
 * contexts: a page that renders a zoom control and no studio mounts one of them. Composing a
 * studio always means both, so this is one component, the union of both prop sets, and no
 * chance of mounting the outer one and forgetting the inner.
 *
 * Both halves stay exported. A surface that wants the elements without the studio (a report, a
 * print view, a dashboard card with an elevation profile) mounts {@link MountayaElementsProvider}
 * alone, and a surface embedding a studio inside a tree that already has the elements mounts
 * {@link StudioProvider} alone.
 *
 * The studio nests INSIDE the elements, and the nesting is not arbitrary even though the two
 * contexts never read each other: a studio surface is always drawn with elements around it,
 * never the reverse, and a consumer stays free to mount a second `StudioProvider` deeper down (a
 * modal editing a different resource with narrower capabilities) over the same element seams.
 *
 * @example
 * ```tsx
 * import type { Mountaya } from "@mountaya/client";
 * import type { MountayaMap } from "@mountaya/elements";
 * import type { StudioToolContext, ToolBus, UiStoreApi } from "@mountaya/studio";
 * import type { ReactNode } from "react";
 *
 * declare const bus: ToolBus<StudioToolContext>;
 * declare const client: Mountaya;
 * declare const map: MountayaMap;
 * declare const store: UiStoreApi;
 * declare const surface: ReactNode;
 * declare const toolContext: StudioToolContext;
 *
 * <MountayaStudioProvider
 *   client={client}
 *   data={{ bus, capabilities: ["authenticated", "editor"], context: toolContext, store }}
 *   map={map}
 * >
 *   {surface}
 * </MountayaStudioProvider>;
 * ```
 */
export const MountayaStudioProvider = <TCtx extends ToolBusContext = ToolBusContext>({
  appearance,
  assets,
  behavior,
  children,
  client,
  i18n,
  map,
  ...studio
}: MountayaStudioProviderProps<TCtx>): ReactNode => (
  // EVERY member of both halves is forwarded. The props type is the union of both prop sets, so
  // a member that exists on the type and not in the body below type-checks at every call site
  // and is then dropped on the floor: a studio asking for French renders in English, and a seam
  // reads downstream as one that was never configured.
  //
  // That is the whole failure mode of this component: it exists to spare a consumer from knowing
  // there are two providers, which also means nothing downstream can tell a member that was
  // never passed from one that was passed and lost. So the test beside this file derives the
  // expected list from the two prop TYPES rather than restating it: a list written here, or
  // there, is the same bug one level up.
  //
  // The groups the elements read (`appearance`, `assets`, `behavior`, `i18n`) are forwarded whole
  // to `StudioProvider` and unpacked by hand into the elements provider, whose own props are flat;
  // the others reach `StudioProvider` through the rest spread. That asymmetry is one mapping in
  // one place rather than a second grouped interface nobody asked for.
  <MountayaElementsProvider
    client={client}
    clock={behavior?.seams?.clock}
    controlIcons={assets?.controlIcons}
    language={i18n?.language}
    locale={i18n?.locale}
    map={map}
    markerIcons={assets?.markerIcons}
    paint={appearance?.paint}
    strings={i18n?.strings}
    tokens={appearance?.tokens}
    translations={i18n?.translations}
    uiIcons={assets?.uiIcons}
  >
    <StudioProvider<TCtx>
      appearance={appearance}
      assets={assets}
      behavior={behavior}
      i18n={i18n}
      {...studio}
    >
      {children}
    </StudioProvider>
  </MountayaElementsProvider>
);
