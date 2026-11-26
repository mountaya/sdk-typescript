/**
 * @mountaya/studio-react: Mountaya's map studio, as components.
 *
 * The other end of the split `@mountaya/studio-react/headless` opens. A customer whose design
 * system has its own lists and menus wires those hooks to their markup; a customer who wants a
 * working studio installs this and mounts these. Both are the same logic, which is the only
 * version of that promise worth making: a drop-in built on a different implementation than the
 * hooks it advertises would diverge on its first bug fix.
 *
 * ```tsx
 * import { MountayaStudioProvider, SegmentList } from "@mountaya/studio-react";
 * import "@mountaya/studio-react/styles.css";
 * ```
 *
 * **Mantine is a dependency here, not a peer.** `npm install @mantine/core` is not a step a
 * consumer of an assembled studio takes, so this package brings its own, and
 * `@mountaya/elements-react` carries no design system at all. That is the whole reason these
 * components live in a package rather than behind a subpath: `exports` draws a bundling
 * boundary, and only a package draws an install one.
 *
 * `maplibre-gl` is the opposite call: a peer, so that peer resolution keeps one copy of the
 * renderer on the page. A design system tolerates two copies; a WebGL map does not.
 *
 * **No licensed glyph data, and no i18n runtime.** Glyphs arrive through `useMountayaUiIcons` of
 * `@mountaya/elements-react` and the icon hooks beside it, so a licensee with a Nucleo licence
 * passes their own table and gets pixel parity with Mountaya's studio, and everyone else gets the
 * bundled Lucide set. The studio's copy arrives through its own bundle (`useStudioStrings`) and the
 * map chrome's through `useMountayaStrings` of the same package, each in the language the provider
 * selected. Neither rule is one this package was granted an exception from: the Nucleo licence
 * forbids redistribution outright, and a second translation engine is a cost no rendering choice
 * justifies.
 */

// The prop types these components take that are declared in `@mountaya/elements-react` and
// `@mountaya/elements`, re-exported so a consumer typing a `style` or a `units` prop on a
// component they imported from here names it from here. One declaration, two spellings, never
// two declarations.
export type { UnitFormatOptions } from "@mountaya/elements/profile";
export type { ElementStyle } from "@mountaya/elements-react";
// The threads store `AgentThreadsProviderProps` and `AgentThreadsValue` name, declared in
// `@mountaya/studio/agent` and re-exported for the same reason: a host that builds the store it
// hands the provider types it from here.
export type { AgentThreadsStore, AgentThreadsStoreApi } from "@mountaya/studio/agent";

export {
  AgentEntityIndicator,
  type AgentEntityIndicatorProps,
} from "./agent/components/AgentEntityIndicator.js";
export { CopilotNoAccessCard } from "./agent/components/CopilotStates.js";
export type { MessageRating } from "./agent/components/MessageFeedback.js";
export {
  AgentThreadsProvider,
  type AgentThreadsProviderProps,
  type AgentThreadsValue,
  useAgentThreads,
} from "./agent/providers/AgentThreadsProvider.js";
export {
  PeerEntityIndicator,
  type PeerEntityIndicatorProps,
} from "./collab/components/PeerEntityIndicator.js";
export {
  PresenceRoster,
  type PresenceRosterProps,
  type PresenceRosterStrings,
} from "./collab/components/PresenceRoster.js";
export {
  LockedActionsButton,
  type LockedActionsButtonProps,
  PeerLockTooltip,
  type PeerLockTooltipProps,
} from "./collab/components/peerLock.js";
export { usePeerLockLabels } from "./collab/hooks/usePeerLockLabel.js";
// The one control stack that is a STUDIO's rather than a map's: it reads the open panel and the
// active itinerary off the studio store, so it is published with the hooks it is built on and
// not beside the zoom and compass controls a map has whether or not anyone is editing.
export {
  StudioControls,
  type StudioControlsProps,
} from "./controls/components/StudioControls.js";
export {
  FullscreenHeader,
  type FullscreenHeaderProps,
} from "./fullscreen/components/FullscreenHeader.js";
export {
  FullscreenModal,
  type FullscreenModalProps,
} from "./fullscreen/components/FullscreenModal.js";
// ── `./headless`, mirrored ──────────────────────────────────────────────────────────────
// Every name `@mountaya/studio-react/headless` publishes, republished here.
//
// The subpath exists so a consumer can take the studio's logic WITHOUT the design system that
// renders it; it does not exist to make a consumer who wants both import from two places. So
// the root is the whole surface and the subpath is the renderer-free half of it, which is a
// bundling decision rather than an API one, and `barrelParity.test.ts` holds the mirror exact
// in both directions.
export {
  type BeginSegmentEdit,
  type BeginWaypointEdit,
  type CopilotAvailability,
  createStudioCache,
  type DeferredClick,
  type EditActionsModel,
  type InlineRename,
  isStudioHeaderBrand,
  type MapHoveredRow,
  MountayaStudioProvider,
  type MountayaStudioProviderProps,
  type NavigationSeam,
  type OrganizationScopeOption,
  type PlatformViewerState,
  type ReadableStore,
  type ScopedStudioStrings,
  type SegmentDraftSource,
  type SegmentListActions,
  type SegmentListModel,
  type SegmentRow,
  type SegmentRowActions,
  type SegmentRowFailure,
  type SegmentRowPostureState,
  type SegmentRowVerb,
  type SegmentSeamModel,
  STREETVIEW_CORRIDOR_METERS,
  type StreetViewCorridor,
  type StudioBillingGate,
  StudioBillingGateProvider,
  type StudioBillingGateProviderProps,
  type StudioBillingGateSeam,
  type StudioBillingSubject,
  type StudioContextValue,
  type StudioControlAnchors,
  type StudioControlKind,
  StudioCopilotProvider,
  type StudioCopilotProviderProps,
  type StudioCopilotSeam,
  type StudioDispatchFn,
  type StudioDispatchOverrides,
  type StudioDispatchUnsafeFn,
  type StudioFailureReporter,
  type StudioHeaderBrand,
  type StudioHeaderOverride,
  type StudioLayerKind,
  StudioNavigationBlockerProvider,
  type StudioNavigationBlockerProviderProps,
  StudioNotifyProvider,
  type StudioNotifyProviderProps,
  type StudioOrganizations,
  StudioOrganizationsProvider,
  type StudioOrganizationsProviderProps,
  type StudioPeerNameSeam,
  type StudioPluginErrorReporter,
  type StudioPluginFailure,
  type StudioPluginItem,
  type StudioPluginsBinding,
  StudioPluginsProvider,
  type StudioPluginsProviderProps,
  StudioProvider,
  type StudioProviderDataConfig,
  type StudioProviderProps,
  type StudioReactPlugin,
  type StudioReactPluginContribution,
  type StudioReactPluginEntry,
  type StudioReactPluginSubject,
  type StudioSeamOverrides,
  StudioStringsScope,
  type StudioStringsScopeProps,
  type StudioWritableOrganizations,
  type UseEditActionsOptions,
  type UseInlineRenameOptions,
  type UsePlatformViewerOptions,
  type UseSegmentListOptions,
  type UseSegmentRowActionsOptions,
  type UseSegmentRowOptions,
  type UseStudioDispatch,
  type UseStudioDispatchUnsafe,
  type UseWaypointListOptions,
  type UseWaypointRowActionsOptions,
  type UseWaypointRowOptions,
  useActiveCollabResources,
  useActiveItineraryResource,
  useActiveZoneResource,
  useAgentDriving,
  useBeginSegmentEdit,
  useBeginWaypointEdit,
  useCapability,
  useCollectionScope,
  useCopilotAvailability,
  useCopilotModelLine,
  useCopilotSetupAction,
  useCopilotWithheldNotice,
  useDeferredClick,
  useEditActions,
  useEscapeKey,
  useInlineRename,
  useLiveAwareSegments,
  useMapHoveredRow,
  usePeerLockHolderId,
  usePlatformViewer,
  usePluginSlot,
  useSegmentList,
  useSegmentRow,
  useSegmentRowActions,
  useShallowSelector,
  useStoreSlice,
  useStreetViewCorridor,
  useStudioActivities,
  useStudioActivityIconUrl,
  useStudioApi,
  useStudioAppOrigin,
  useStudioBillingGate,
  useStudioCache,
  useStudioClock,
  useStudioContext,
  useStudioControlAnchors,
  useStudioDemUrl,
  useStudioDensity,
  useStudioDispatch,
  useStudioDispatchUnsafe,
  useStudioEntitlement,
  useStudioFailureAlert,
  useStudioFormatters,
  useStudioGeolocation,
  useStudioHeader,
  useStudioLanguageMark,
  useStudioLanguages,
  useStudioLayerThumbnail,
  useStudioLinks,
  useStudioMapSeams,
  useStudioNavigationBlock,
  useStudioNotify,
  useStudioObserve,
  useStudioOrganizations,
  useStudioPeerName,
  useStudioPlugins,
  useStudioPreferences,
  useStudioResourceKey,
  useStudioScopedStrings,
  useStudioSignedIn,
  useStudioStorage,
  useStudioStore,
  useStudioStrings,
  useStudioTokens,
  useStudioToolContext,
  useStudioUnits,
  useStudioUrl,
  useStudioUserId,
  useStudioViewer,
  useStudioViewerEntitlement,
  useStudioViewerItineraryLimit,
  useStudioViewerPreferences,
  useStudioViewerUnits,
  useStudioViewerUserId,
  useStudioWritableOrganizations,
  useUiStore,
  useUiStoreApi,
  useUiStoreShallow,
  useWaypointList,
  useWaypointRow,
  useWaypointRowActions,
  type WaypointListModel,
  type WaypointRowActions,
  type WaypointRowFailure,
  type WaypointRowModel,
  type WaypointRowVerb,
  type WritableOrganizationOption,
} from "./headless/index.js";
export {
  type AgreementLimits,
  type ItineraryUsage,
  useItineraryUsage,
} from "./hooks/useAgreementLimits.js";
export {
  type CatalogOption,
  type CatalogOptionGroup,
  type LayerCatalogOptions,
  useLayerCatalogOptions,
} from "./hooks/useLayerCatalogOptions.js";
export {
  MountayaStudioHost,
  type MountayaStudioHostProps,
} from "./host/components/MountayaStudioHost.js";
export {
  type StudioHostRegistry,
  StudioHostRegistryProvider,
  type StudioHostRegistryProviderProps,
  useStudioHostRegistry,
} from "./host/providers/hostRegistry.js";
export type { ImportRoutingGuidePictures } from "./import/rules/routingGuidePictures.js";
export {
  DraftProvenanceBanner,
  type DraftProvenanceBannerProps,
  type DraftProvenanceBannerStrings,
} from "./itinerary/components/DraftProvenanceBanner.js";
export {
  EditorSaveFooter,
  type EditorSaveFooterProps,
  type EditorSaveFooterStrings,
} from "./itinerary/components/EditorSaveFooter.js";
export {
  ItineraryActionsMenu,
  type ItineraryActionsMenuProps,
  type ItineraryActionsMenuStrings,
} from "./itinerary/components/ItineraryActionsMenu.js";
export {
  ItineraryForm,
  type ItineraryFormProps,
  type ItineraryFormStrings,
} from "./itinerary/components/ItineraryForm.js";
export { ItineraryHeaderIdentity } from "./itinerary/components/ItineraryHeaderIdentity.js";
export { ItineraryHeaderMeta } from "./itinerary/components/ItineraryHeaderMeta.js";
export {
  ItineraryHeaderTitle,
  type ItineraryHeaderTitleProps,
  type ItineraryHeaderTitleStrings,
} from "./itinerary/components/ItineraryHeaderTitle.js";
export {
  ItineraryProfilePanel,
  type ItineraryProfilePanelProps,
} from "./itinerary/components/ItineraryProfilePanel.js";
export { ItinerarySubHeader } from "./itinerary/components/ItinerarySubHeader.js";
export { SegmentGroupModal } from "./itinerary/components/SegmentGroupModal.js";
export {
  StagingCreateFooter,
  type StagingCreateFooterProps,
  type StagingCreateFooterStrings,
} from "./itinerary/components/StagingCreateFooter.js";
export { SuggestForm } from "./itinerary/components/SuggestForm.js";
export {
  WaypointIconCircle,
  type WaypointIconCircleProps,
} from "./itinerary/components/WaypointIconCircle.js";
export {
  type ItinerarySubject,
  scopeSubjectToSegment,
  useItinerarySubject,
} from "./itinerary/hooks/useItinerarySubject.js";
export { useStudioItinerary } from "./itinerary/hooks/useStudioItinerary.js";
export {
  ItineraryViewProvider,
  type ItineraryViewProviderPersistedProps,
  type ItineraryViewProviderPreviewProps,
} from "./itinerary/providers/ItineraryViewProvider.js";
export { WAYPOINT_FALLBACK_ICON } from "./itinerary/rules/waypointGlyphs.js";
// The props of `SegmentList.AddButton`, the compound's append part: the list's own type names
// them, so the root publishes them.
export type { AddSegmentButtonProps } from "./lists/components/AddSegmentButton.js";
export {
  EditorListSection,
  type EditorListSectionProps,
} from "./lists/components/EditorListSection.js";
export {
  DraftSegmentRow,
  type DraftSegmentRowProps,
  PersistedSegmentRow,
  type PersistedSegmentRowProps,
} from "./lists/components/EditorSegmentRow.js";
export { ItinerarySegmentList } from "./lists/components/ItinerarySegmentList.js";
export { ItineraryWaypointList } from "./lists/components/ItineraryWaypointList.js";
export {
  ReadOnlySegmentList,
  type ReadOnlySegmentListProps,
  SegmentList,
  type SegmentListProps,
  type SegmentListRow,
} from "./lists/components/SegmentList.js";
export {
  SegmentSeam,
  type SegmentSeamGroup,
  type SegmentSeamProps,
} from "./lists/components/SegmentSeam.js";
export {
  WaypointList,
  type WaypointListProps,
  type WaypointListRow,
} from "./lists/components/WaypointList.js";
// ── `./map`, mirrored ───────────────────────────────────────────────────────────────────
// The same arrangement for the hooks that bind a studio to the map it draws on.
export {
  LIVE_SEGMENT_THROTTLE_MS,
  type PeerDraftSink,
  type StudioMapContext,
  type StudioMapSeams,
  type UseStudioItinerarySelectionOptions,
  type UseStudioMapBindingsOptions,
  type UseStudioSplitPickingOptions,
  type UseStudioZoneSelectionOptions,
  useStudioConstraints,
  useStudioContextMenu,
  useStudioEnrichment,
  useStudioItinerarySelection,
  useStudioLayersScope,
  useStudioMapBindings,
  useStudioMapSync,
  useStudioOverlay,
  useStudioOverlayWithdrawal,
  useStudioPeerDrafts,
  useStudioPoiLayers,
  useStudioPreviewSync,
  useStudioSegmentEditing,
  useStudioSegmentViaPrompt,
  useStudioSplitPicking,
  useStudioSuggestionPicking,
  useStudioTimestamp,
  useStudioUrlState,
  useStudioWaypointEditing,
  useStudioZoneEditing,
  useStudioZoneOriginPicking,
  useStudioZoneSelection,
} from "./map/index.js";
export { resolvePoiGlyph } from "./map/rules/poiGlyphs.js";
export {
  AppModal,
  type AppModalProps,
} from "./modals/components/AppModal.js";
export {
  ConfirmModal,
  type ConfirmModalProps,
} from "./modals/components/ConfirmModal.js";
export {
  ModalFooter,
  type ModalFooterProps,
} from "./modals/components/ModalFooter.js";
export {
  type DiscardGuard,
  type DiscardGuardCopy,
  type DiscardGuardOptions,
  useDiscardGuard,
} from "./modals/hooks/useDiscardGuard.js";
export {
  RadioOptionCard,
  type RadioOptionCardProps,
} from "./panels/components/RadioOptionCard.js";
export {
  SidenavContentBody,
  type SidenavContentBodyProps,
} from "./panels/components/SidenavContentBody.js";
export {
  SidenavContentHeader,
  type SidenavContentHeaderProps,
} from "./panels/components/SidenavContentHeader.js";
export {
  SidenavFormActions,
  type SidenavFormActionsProps,
} from "./panels/components/SidenavFormActions.js";
export { StudioHeader } from "./panels/components/StudioHeader.js";
export { ActivityIcon, type ActivityIconProps } from "./primitives/components/ActivityIcon.js";
export {
  AllowlistField,
  type AllowlistFieldProps,
  type AllowlistVariant,
} from "./primitives/components/AllowlistField.js";
export {
  DescriptiveMenuItem,
  type DescriptiveMenuItemProps,
} from "./primitives/components/DescriptiveMenuItem.js";
export {
  DialogSubject,
  type DialogSubjectProps,
} from "./primitives/components/DialogSubject.js";
export {
  EmptyState,
  type EmptyStateProps,
  type EmptyStateSize,
} from "./primitives/components/EmptyState.js";
export {
  ErrorAlert,
  type ErrorAlertProps,
} from "./primitives/components/ErrorAlert.js";
export {
  FormErrorAlert,
  type FormErrorAlertProps,
} from "./primitives/components/FormErrorAlert.js";
export {
  LanguageSelect,
  type LanguageSelectProps,
} from "./primitives/components/LanguageSelect.js";
export {
  ListSkeleton,
  type ListSkeletonProps,
} from "./primitives/components/ListSkeleton.js";
export {
  OrganizationScopeIcon,
  type OrganizationScopeIconProps,
  OrganizationScopeItem,
  type OrganizationScopeItemProps,
  type OrganizationScopeItemStrings,
  OrganizationScopeOptionRow,
  type OrganizationScopeOptionRowProps,
} from "./primitives/components/OrganizationScopeItem.js";
export {
  PrivacyControl,
  type PrivacyControlProps,
} from "./primitives/components/PrivacyControl.js";
export {
  RenameInput,
  type RenameInputProps,
} from "./primitives/components/RenameInput.js";
export {
  StudioSectionBoundary,
  type StudioSectionBoundaryProps,
} from "./primitives/components/StudioSectionBoundary.js";
export {
  UnitPickerField,
  type UnitPickerFieldProps,
} from "./primitives/components/UnitPickerField.js";
export {
  WarningAlert,
  type WarningAlertProps,
} from "./primitives/components/WarningAlert.js";
export {
  ACTIVITY_BADGE_BACKGROUND,
  ACTIVITY_GLYPH_COLOR,
} from "./primitives/rules/activityBadge.js";
export {
  PublicationNotice,
  type PublicationNoticeProps,
} from "./publication/components/PublicationNotice.js";
export {
  UnpublishedPanel,
  type UnpublishedPanelProps,
} from "./publication/components/UnpublishedPanel.js";
export { usePublishableScope } from "./publication/hooks/usePublishableScope.js";
export {
  type PublishedItinerary,
  usePublishedItinerary,
} from "./publication/hooks/usePublishedItinerary.js";
export {
  DisabledActionsButton,
  type DisabledActionsButtonProps,
} from "./rows/components/lockChrome.js";
export {
  METADATA_SEPARATOR,
  RowMetadata,
  type RowMetadataProps,
} from "./rows/components/RowMetadata.js";
export type {
  SegmentRowChainOptions,
  SegmentRowGroupRail,
  SegmentRowProps,
} from "./rows/components/SegmentRow.js";
export {
  StudioToggleRow,
  type StudioToggleRowProps,
} from "./rows/components/StudioToggleRow.js";
export {
  WaypointRow,
  type WaypointRowProps,
} from "./rows/components/WaypointRow.js";
export { type MenuAction, menuActionIcons } from "./rules/menuActions.js";
export {
  INPUT_LABEL_MARGIN_BOTTOM,
  iconSizes,
  STUDIO_NAVBAR_WIDTH,
  type StudioSize,
  type StudioSpace,
  SWATCH_SECTION_WIDTH,
  SWATCH_SIZE,
} from "./rules/sizing.js";
export type {
  StudioAppearanceConfig,
  StudioAssetsConfig,
  StudioBehaviorConfig,
  StudioDataConfig,
  StudioHostAppearanceConfig,
  StudioHostBehaviorConfig,
  StudioHostDataConfig,
  StudioI18nConfig,
  StudioPluginsConfig,
  StudioVideoConfig,
} from "./rules/studioConfig.js";
export type {
  SegmentRowChainActions,
  SegmentRowGroupActions,
} from "./segments/components/SegmentRowMenu.js";
export {
  type SegmentOption,
  SegmentSelect,
  type SegmentSelectProps,
} from "./segments/components/SegmentSelect.js";
export {
  ShareViewModal,
  type ShareViewModalProps,
  type ShareViewModalStrings,
} from "./share/components/ShareViewModal.js";
export {
  MountayaStudio,
  type MountayaStudioProps,
} from "./studio/components/MountayaStudio.js";
export {
  type EmbedZoomRange,
  MountayaStudioViewer,
  type MountayaStudioViewerProps,
  type ViewerProfileOptions,
} from "./studio/components/MountayaStudioViewer.js";
// The studio's look, as two seams a consumer states separately.
//
// The Mantine THEME is how a brand reaches the components this package draws with, and
// `mountayaStudioTheme` is the published base a consumer's override folds over.
//
// The TOKENS are how the studio's own surfaces are drawn, and they exist because a theme cannot
// reach them: a map control is a `<button>` on a canvas and an elevation curve is an `<svg>`,
// neither of which is a Mantine component.
//
// Named per module rather than through one `theme/index.ts`. There is no entry point publishing
// that barrel, and a barrel nobody publishes is a second place a symbol appears to live;
// `lint-file-structure.mjs` refuses one for that reason.
export {
  StudioPortalScope,
  type StudioPortalScopeProps,
} from "./theme/components/StudioPortalScope.js";
export type { StudioDensity } from "./theme/rules/density.js";
export { mountayaStudioTheme } from "./theme/rules/mountayaStudioTheme.js";
export type { StudioTokenName, StudioTokens } from "./theme/rules/tokens.js";
export type { StudioTone } from "./theme/rules/tone.js";
export {
  ZoneActionsMenu,
  type ZoneActionsMenuProps,
  type ZoneActionsMenuStrings,
} from "./zone/components/ZoneActionsMenu.js";
export { ZoneForm } from "./zone/components/ZoneForm.js";
export { ZoneSubHeader } from "./zone/components/ZoneSubHeader.js";

// ── The opt-in surfaces are NOT here, and that is the whole of what they are ────────────────
//
// `@mountaya/studio-react/video`, `/embed` and `/import` publish the video and embed wizards
// and the import flow. Each is mounted by a HOST rather than by the assembled studio (a host
// puts each in a modal it owns), and each is heavy in a different way: the video wizard reaches
// a recorder and a muxer, the embed wizard a syntax highlighter, the import flow a dropzone.
// Reaching one from this barrel would put them all in the graph of a consumer who mounts a
// segment list.
//
// `./headless` and `./map` are mirrored above for the opposite reason: they are renderer-free,
// they are what the components here are built on, and a consumer who wants both should not have
// to import from two places.
