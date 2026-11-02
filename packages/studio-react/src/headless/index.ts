/**
 * `@mountaya/studio-react/headless`: the studio's state, lifecycle and actions, with no markup
 * of any kind.
 *
 * Between `@mountaya/studio`, which holds the rules and renders nothing because it knows
 * nothing about React, and this package's root, which renders Mountaya's own controls, there
 * is a third thing: the React-shaped part of a studio that is still not a component. A
 * subscription to a store. A capability check. A bundle of dispatch callbacks. Those are
 * genuinely React (they use hooks, they participate in a render) and they are genuinely not
 * rendering.
 *
 * **Why the split is the product.** A customer who wants Mountaya's segment list mounts the
 * component. A customer whose design system has its own list, its own menus and its own
 * spacing scale wants the same verbs, the same refusal handling and the same capability gate,
 * wired to their own markup, without reimplementing them against an API surface that was never
 * meant to be reimplemented against. These hooks are that customer's answer, and they are the
 * same hooks Mountaya's own UI is built on, which is the only version of this promise worth
 * making.
 *
 * **Nothing here returns an element.** No DOM tag, no `className`, no `style`, as asserted by
 * `boundary.test.ts`, which scans this directory's source and fails on any of them. React
 * composition IS allowed: the provider returns a context provider, which paints nothing. A
 * hook that returned even one `<div>` would decide a layout for a consumer whose entire
 * reason for being here is that they have their own.
 *
 * **What every hook here does with no provider above it is ONE rule.** A hook answers with the
 * defined absence of the thing it returns. `useStudioViewer` returns a viewer, so it answers the
 * inert one: no user, no entitlement, no ceiling. `useStudioUnits` returns units, so it answers
 * that viewer's, which is metric and degrees. `useStudioDispatch` returns a dispatch, so it
 * answers one that refuses, in the same shape a real refusal has.
 *
 * The hooks that throw are the rule's own consequence: what they return has no defined
 * absence. `useStudioEntitlement` returns a BOOLEAN, where `false` would gate a surface on a
 * guess and `true` would open one. `useUiStore` and `useUiStoreApi` return the studio's state,
 * where an empty store would claim an empty itinerary. `useStudioToolContext` and
 * `useStudioPlugins` return wiring a caller hands on, where a null has no symptom. Each throws
 * and names both remedies. The test for any hook added here is the same question (what is the
 * defined absence of what this returns?), and a type with no answer to it is a hook that has to
 * refuse loudly. A port reimplements one absence rule, not one per hook.
 *
 * **`useEscapeKey` is a lifecycle primitive rather than a studio verb.** It is published for the
 * same reason as the rest: `@mountaya/studio-react` is built on it, a consumer wiring their own
 * markup needs the same behaviour, and it encodes a decision that a short reimplementation gets
 * wrong. Escape is a GLOBAL dismiss that a typing context never swallows, which is why it is not
 * Mantine's `useHotkeys`, and an Escape inside an input method's composition dismisses nothing.
 *
 * **The element seams are not here.** The glyph tables, the elements' copy and the language a
 * studio surface reads are `@mountaya/elements-react`'s, provided by its
 * `MountayaElementsProvider` and read by its `useMountayaUiIcons`, `useMountayaStrings` and their
 * siblings, which `@mountaya/elements-react/headless` publishes with no renderer beneath them.
 * One name has one home: a consumer imports each from the package that declares it.
 */

// The TanStack Query binding of the studio's cache seam, published here as well as on the root.
// A headless host persists through the same seam as the assembled one, and its tool context
// takes `api.cache` from here: they reach the query library and the client's React binding,
// both required peers of this package, and no design system.
export { useStudioCache, useStudioResourceKey } from "../cache/hooks/useStudioCache.js";
export { createStudioCache } from "../cache/rules/studioCache.js";
// The types `StudioProvider`'s props name, so a consumer of this entry names each of them from
// the entry that publishes the provider. Type-only: nothing of their modules reaches this
// entry's graph.
export type { ImportRoutingGuidePictures } from "../import/rules/routingGuidePictures.js";
// The header seam's vocabulary, published here as well as on the root because a headless
// consumer draws their own lockup and still has to read what the host configured, and a
// `ReactNode | StudioHeaderBrand` cannot be rendered without the narrowing guard. The COMPONENT
// stays off this entry: it is Mantine, which is the one thing `./headless` promises not to be.
export {
  isStudioHeaderBrand,
  type StudioHeaderBrand,
  type StudioHeaderOverride,
} from "../panels/rules/studioHeader.js";
export type {
  StudioAppearanceConfig,
  StudioAssetsConfig,
  StudioBehaviorConfig,
  StudioDataConfig,
  StudioI18nConfig,
} from "../rules/studioConfig.js";
export type { StudioDensity } from "../theme/rules/density.js";
export type { StudioTokenName, StudioTokens } from "../theme/rules/tokens.js";
export { useAgentDriving } from "./hooks/useAgentDriving.js";
export { type BeginSegmentEdit, useBeginSegmentEdit } from "./hooks/useBeginSegmentEdit.js";
export { type BeginWaypointEdit, useBeginWaypointEdit } from "./hooks/useBeginWaypointEdit.js";
export {
  useActiveCollabResources,
  useActiveItineraryResource,
  useActiveZoneResource,
  usePeerLockHolderId,
} from "./hooks/useCollabResources.js";
export { useCollectionScope } from "./hooks/useCollectionScope.js";
export {
  type EditActionsModel,
  type SegmentDraftSource,
  type UseEditActionsOptions,
  useEditActions,
} from "./hooks/useEditActions.js";
export { useEscapeKey } from "./hooks/useEscapeKey.js";
export {
  type DeferredClick,
  type InlineRename,
  type UseInlineRenameOptions,
  useDeferredClick,
  useInlineRename,
} from "./hooks/useInlineRename.js";
export { useLiveAwareSegments } from "./hooks/useLiveAwareSegments.js";
export { type MapHoveredRow, useMapHoveredRow } from "./hooks/useMapHoveredRow.js";
export {
  type PlatformViewerState,
  type UsePlatformViewerOptions,
  usePlatformViewer,
} from "./hooks/usePlatformViewer.js";
export { type StudioPluginItem, usePluginSlot } from "./hooks/usePluginSlot.js";
export {
  type SegmentListActions,
  type SegmentListModel,
  type SegmentSeamModel,
  type UseSegmentListOptions,
  useSegmentList,
} from "./hooks/useSegmentList.js";
export {
  type SegmentRow,
  type SegmentRowPostureState,
  type UseSegmentRowOptions,
  useSegmentRow,
} from "./hooks/useSegmentRow.js";
export {
  type SegmentRowActions,
  type SegmentRowFailure,
  type SegmentRowVerb,
  type UseSegmentRowActionsOptions,
  useSegmentRowActions,
} from "./hooks/useSegmentRowActions.js";
export { useShallowSelector } from "./hooks/useShallowSelector.js";
export { useStoreSlice } from "./hooks/useStoreSlice.js";
export {
  STREETVIEW_CORRIDOR_METERS,
  type StreetViewCorridor,
  useStreetViewCorridor,
} from "./hooks/useStreetViewCorridor.js";
export { useStudioApi } from "./hooks/useStudioApi.js";
export {
  type StudioDispatchFn,
  type StudioDispatchOverrides,
  type UseStudioDispatch,
  useStudioDispatch,
} from "./hooks/useStudioDispatch.js";
export {
  type StudioDispatchUnsafeFn,
  type UseStudioDispatchUnsafe,
  useStudioDispatchUnsafe,
} from "./hooks/useStudioDispatchUnsafe.js";
export { useStudioEntitlement } from "./hooks/useStudioEntitlement.js";
export {
  type StudioFailureReporter,
  useStudioFailureAlert,
} from "./hooks/useStudioFailureAlert.js";
export { useStudioObserve } from "./hooks/useStudioObserve.js";
export { useStudioPreferences } from "./hooks/useStudioPreferences.js";
export { useStudioSignedIn } from "./hooks/useStudioSignedIn.js";
export { type ReadableStore, useStudioStore } from "./hooks/useStudioStore.js";
export { useStudioUnits } from "./hooks/useStudioUnits.js";
export { useStudioUrl } from "./hooks/useStudioUrl.js";
export { useStudioUserId } from "./hooks/useStudioUserId.js";
export { useStudioViewer } from "./hooks/useStudioViewer.js";
export { useStudioViewerEntitlement } from "./hooks/useStudioViewerEntitlement.js";
export { useStudioViewerItineraryLimit } from "./hooks/useStudioViewerItineraryLimit.js";
export { useStudioViewerPreferences } from "./hooks/useStudioViewerPreferences.js";
export { useStudioViewerUnits } from "./hooks/useStudioViewerUnits.js";
export { useStudioViewerUserId } from "./hooks/useStudioViewerUserId.js";
export { useUiStore, useUiStoreApi } from "./hooks/useUiStore.js";
export { useUiStoreShallow } from "./hooks/useUiStoreShallow.js";
export {
  type UseWaypointListOptions,
  useWaypointList,
  type WaypointListModel,
} from "./hooks/useWaypointList.js";
export {
  type UseWaypointRowOptions,
  useWaypointRow,
  type WaypointRowModel,
} from "./hooks/useWaypointRow.js";
export {
  type UseWaypointRowActionsOptions,
  useWaypointRowActions,
  type WaypointRowActions,
  type WaypointRowFailure,
  type WaypointRowVerb,
} from "./hooks/useWaypointRowActions.js";
export {
  type StudioBillingGate,
  StudioBillingGateProvider,
  type StudioBillingGateProviderProps,
  type StudioBillingGateSeam,
  type StudioBillingSubject,
  useStudioBillingGate,
} from "./providers/billingGate.js";
export {
  type CopilotAvailability,
  StudioCopilotProvider,
  type StudioCopilotProviderProps,
  type StudioCopilotSeam,
  useCopilotAvailability,
  useCopilotModelLine,
  useCopilotSetupAction,
  useCopilotWithheldNotice,
} from "./providers/copilot.js";
export {
  MountayaStudioProvider,
  type MountayaStudioProviderProps,
} from "./providers/mountayaStudio.js";
export {
  StudioNavigationBlockerProvider,
  type StudioNavigationBlockerProviderProps,
  useStudioNavigationBlock,
} from "./providers/navigationBlocker.js";
export {
  StudioNotifyProvider,
  type StudioNotifyProviderProps,
  useStudioNotify,
} from "./providers/notify.js";
export {
  type OrganizationScopeOption,
  type StudioOrganizations,
  StudioOrganizationsProvider,
  type StudioOrganizationsProviderProps,
  type StudioWritableOrganizations,
  useStudioOrganizations,
  useStudioWritableOrganizations,
  type WritableOrganizationOption,
} from "./providers/organizations.js";
export {
  type StudioPluginErrorReporter,
  type StudioPluginFailure,
  type StudioPluginsBinding,
  StudioPluginsProvider,
  type StudioPluginsProviderProps,
  type StudioReactPlugin,
  type StudioReactPluginContribution,
  type StudioReactPluginEntry,
  type StudioReactPluginSubject,
  useStudioPlugins,
} from "./providers/plugins.js";
export {
  type NavigationSeam,
  type StudioContextValue,
  type StudioControlAnchors,
  type StudioControlKind,
  type StudioLayerKind,
  type StudioPeerNameSeam,
  StudioProvider,
  type StudioProviderDataConfig,
  type StudioProviderProps,
  type StudioSeamOverrides,
  useCapability,
  useStudioActivities,
  useStudioActivityIconUrl,
  useStudioAppOrigin,
  useStudioClock,
  useStudioContext,
  useStudioControlAnchors,
  useStudioDemUrl,
  useStudioDensity,
  useStudioFormatters,
  useStudioGeolocation,
  useStudioHeader,
  useStudioLanguageMark,
  useStudioLanguages,
  useStudioLayerThumbnail,
  useStudioLinks,
  useStudioMapSeams,
  useStudioPeerName,
  useStudioStorage,
  useStudioStrings,
  useStudioTokens,
  useStudioToolContext,
} from "./providers/studio.js";
// The per-surface override seam. A surface a host mounts takes a `strings` prop of its own; the
// scope is how that override reaches the rows and pickers it draws with, and the hook is how any
// of them reads its words. Published because a host composing their own surface out of these
// parts needs the same three names the package is written with.
export {
  type ScopedStudioStrings,
  StudioStringsScope,
  type StudioStringsScopeProps,
  useStudioScopedStrings,
} from "./providers/studioStrings.js";
