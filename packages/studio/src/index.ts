/**
 * `@mountaya/studio`: the map studio's logic, with no renderer and no framework attached.
 *
 * This is the half of a studio that is not a component: the rules a segment chain obeys,
 * the names and colours it assigns itself, the metrics it reports. `@mountaya/studio-react`
 * renders it. Neither knows about the other: the React package binds to what is exported
 * here, and everything here is callable from a worker, a server render, a Node script, or a
 * React Native runtime that has no DOM at all.
 *
 * **Why the split is the product.** An outdoor platform's customers do not want a studio
 * shaped like ours; they want the pieces in their own stack. That is only possible if the
 * rules live somewhere a renderer cannot reach. Otherwise "use our infrastructure" means
 * "adopt our component tree", and the first consumer who needs a different list layout has to
 * reimplement contiguity, renumbering and palette assignment from scratch, incorrectly. So
 * the logic ships here, once, and every rendering surface is a consumer of it: ours, theirs,
 * and whatever the next runtime turns out to be.
 *
 * **Renderer-free, and gated.** Nothing under this entry imports `maplibre-gl`, and
 * `boundary.test.ts` walks the built chunk graph to keep it that way: the same rule
 * `@mountaya/elements`' own `./geo`, `./icons`, `./profile`, `./search` and `./style` entries
 * are held to. A studio drives a map, but it does so by handing a caller decisions, not by
 * owning a canvas: the map facade is the consumer's, and the surfaces that need one take it as
 * an argument. That is what makes this entry reachable from a package whose barrel is on
 * many files that never draw a map, and what leaves an Expo or React Native elements
 * package a rendering job rather than a second implementation of the rules.
 *
 * **Everything below is the studio's own.** This barrel republishes no slice of
 * `@mountaya/elements` (not the camera and video planning API, not the profile maths, not the
 * waypoint glyph tables, not the REST aliases), even though doing so would let a
 * rendering-family package reach them without naming the root entry that brings MapLibre. The
 * reason is what a facade costs rather than what it saves: a name with two addresses is a name
 * whose home a reader has to guess, and a port author reading this file to find out what a
 * studio DECIDES would be reading an elements inventory instead. Those entries are
 * renderer-free in their own right, so the import a consumer writes is the one that says where
 * the thing lives: `@mountaya/elements/camera` for a flight plan, `@mountaya/elements/profile`
 * for an elevation series, `@mountaya/elements/data` for a REST alias. One declaration, one
 * address.
 */

export { toolNoDataSchema } from "./bus/contracts/noData.js";
export {
  type StudioToolInputs,
  type StudioToolName,
  type StudioToolOutputs,
  studioToolContracts,
} from "./bus/contracts/studioTools.js";
export {
  ToolBus,
  type ToolBusObserve,
  type ToolBusObserveOverrides,
  type ToolBusOptions,
  type ToolDispatchEvent,
  type ToolDispatchObserver,
} from "./bus/rules/bus.js";
export { isConfirmationWithheld } from "./bus/rules/confirmation.js";
export { defineRegistry } from "./bus/rules/defineRegistry.js";
export {
  codeForThrown,
  failureFromThrown,
  restStatusCodes,
  type ThrownRecognizer,
} from "./bus/rules/errors.js";
export { describeInvalidInput } from "./bus/rules/invalidInput.js";
export { lateBoundTools } from "./bus/rules/lateBoundTools.js";
export {
  registerStudioTools,
  type StudioHandlers,
  type StudioRegistry,
  type StudioToolHandler,
  type StudioToolSink,
  studioRegistry,
} from "./bus/rules/studioRegistry.js";
export {
  type ConfirmationRequest,
  type ConfirmationTone,
  type ConfirmationValues,
  confirmationToneSchema,
  type JsonSchema,
  type KnownToolInput,
  type KnownToolOutput,
  type StudioToolManifestEntry,
  type TabSurface,
  type Tool,
  type ToolBusContext,
  type ToolBusDispatch,
  type ToolCapability,
  type ToolConfirmation,
  type ToolDispatchRegistry,
  type ToolErrorCode,
  type ToolFailure,
  type ToolOutputRegistry,
  type ToolResult,
  type ToolResultOf,
  toolCapabilitySchema,
  toolConfirmationSchema,
  toolErrorCodeSchema,
  type ViewerPreferences,
  type ViewerSeam,
} from "./bus/rules/types.js";
export {
  type ActiveEditEngine,
  type AgentHandoffTarget,
  agentHandoffTarget,
  selectActiveEditEngine,
  selectSuggestionSession,
} from "./chrome/rules/agentSelectors.js";
export type { ActiveDraftSliceActions } from "./chrome/stores/activeDraftSession.js";
export {
  type AgentHandoff,
  type ChromeSliceActions,
  type ChromeSliceState,
  type ContextMenu,
  contextMenuSchema,
  contextMenuZoneSchema,
  type MapAlert,
  mapAlertSchema,
  type ProfilePaceOverride,
  type ProfileSheetSnap,
  profileSheetSnapSchema,
  type StreetviewPosition,
  type StudioAlertCode,
  type StudioContent,
  type StudioModal,
  type StudioPanel,
  selectAgentEntityLocked,
  streetviewPositionSchema,
  studioAlertCodeSchema,
  studioContentSchema,
  studioModalSchema,
  studioPanelSchema,
} from "./chrome/stores/chrome.js";
export {
  createUiStore,
  embedUiBaseline,
  selectActiveDraft,
  selectActiveDraftSession,
  selectAgentHandoffArmed,
  selectBaseMapLocked,
  selectEditDirtyTick,
  selectImportSession,
  selectProfilePaceKmh,
  selectProfileSheetSnap,
  selectSegmentViaPrompt,
  selectSelectedSuggestionCandidate,
  selectVideoExport,
  selectVideoExportPlan,
  selectVideoExportRoute,
  selectVideoExportStatus,
  selectZoneCreateSetup,
  selectZoneEditDirty,
  type UiActions,
  type UiState,
  type UiStore,
  type UiStoreApi,
} from "./chrome/stores/uiStore.js";
export { studioCollabTools } from "./collab/rules/toolNames.js";
export {
  COLLAB_PEER_COLORS,
  type CollabLockEntry,
  type CollabLockKind,
  type CollabPeer,
  type CollabPeerDraft,
  type CollabPeerSegmentDraft,
  type CollabPeerZoneDraft,
  type CollabPresencePeer,
  type CollabResource,
  type CollabResourceKind,
  type CollabResourceState,
  type CollabSliceActions,
  type CollabSliceState,
  collabLockEntrySchema,
  collabLockKey,
  collabLockKindSchema,
  collabPeerColor,
  collabPeerColorIndex,
  collabPresencePeerSchema,
  collabResourceKey,
  collabResourceKindSchema,
  collabResourceSchema,
  peerSegmentDraftsOf,
  selectCollabLockHolder,
  selectCollabLockHolderIds,
  selectCollabPeerDrafts,
  selectCollabPeers,
} from "./collab/stores/collab.js";
export {
  type CollectionFormValues,
  canDeleteCollection,
  canEditCollection,
  canEditCollectionMetadata,
  collectionCreateScope,
  collectionFormSchema,
} from "./collections/rules/collections.js";
export {
  type EntityCollection,
  projectEntityCollections,
} from "./collections/rules/entityCollections.js";
export {
  type CollectionsSliceActions,
  type CollectionsSliceState,
  type CollectionsTarget,
  collectionsTargetSchema,
  type EditingCollection,
  type ExportTarget,
  editingCollectionSchema,
  exportTargetSchema,
} from "./collections/stores/collections.js";
/**
 * The cache seam a studio reads its server state through.
 *
 * Three methods and a key vocabulary, and the studio's: a cache KEY names an itinerary, a zone,
 * a collection, which is this package's vocabulary rather than HTTP's, and the client that
 * fetches them has no opinion about what a consumer holds afterwards. A host caching some other
 * way implements the three methods, which is why the seam is functions rather than a key
 * convention.
 */
export type { StudioCache, StudioCacheRef, StudioCacheValues } from "./data/rules/cache.js";
export {
  type PublishableKeySeam,
  type StudioPublishableKey,
  truncateKey,
} from "./data/rules/keys.js";
export {
  type LocalPersistenceOptions,
  localStudioPersistence,
  memoryStudioPersistence,
  restStudioPersistence,
  type StudioPersistence,
  StudioPersistenceRefusedError,
} from "./data/rules/persistence.js";
/**
 * Which session token a studio takes: one minted for `studio-embedded`, read off the token's own
 * payload, since a studio host is the one place an SDK reads a token.
 */
export { isStudioSessionToken, sessionTokenSurface } from "./data/rules/sessionSurface.js";
export {
  DESCRIPTION_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  descriptionSchema,
  displayNameSchema,
  draftActivityInput,
  draftCollectionsInput,
  draftNameInput,
  draftOrganizationInput,
  draftPrivateInput,
  fitDisplayName,
} from "./edit/rules/draftMetadata.js";
export {
  type EditFamily,
  type EditKeyIntent,
  type EditKeyIntentOptions,
  type EditKeyStroke,
  editHijacksNativeShortcut,
  editKeyIntent,
  editToolName,
} from "./edit/rules/editKeyboard.js";
export { type EditorTakenBy, selectEditorTakenBy } from "./edit/rules/editorTaken.js";
export {
  type EditShortcut,
  type EditShortcutAction,
  type EditShortcutKey,
  type EditShortcutsInput,
  editShortcuts,
} from "./edit/rules/editShortcuts.js";
export {
  type EditTooltipTone,
  type SegmentEditTooltipContent,
  type SegmentEditTooltipTexts,
  segmentEditTooltipContent,
  type WaypointEditTooltipTexts,
  waypointEditTooltipText,
  type ZoneEditTooltipTexts,
  zoneEditTooltipText,
} from "./edit/rules/editTooltip.js";
export {
  isZoneWorkUnsaved,
  selectUnsavedWork,
  type UnsavedWorkState,
} from "./edit/rules/unsavedWork.js";
export type {
  EditorReservation,
  EditorReservationSliceActions,
  EditorReservationSliceState,
} from "./edit/stores/editorReservation.js";
export { isLoopbackDomain } from "./embed/rules/allowedDomains.js";
export {
  CAMERA_MESSAGE,
  type CameraMessage,
  cameraMessageSchema,
  type InboundBridgeMessage,
  inboundBridgeMessageSchema,
  mapBoundsSchema,
  READY_MESSAGE,
  REQUEST_CAMERA_MESSAGE,
  REQUEST_SESSION_TOKEN_MESSAGE,
  type ReadyMessage,
  type RequestCameraMessage,
  type RequestSessionTokenMessage,
  readyErrorSchema,
  readyMessageSchema,
  requestCameraMessageSchema,
  requestSessionTokenMessageSchema,
  SET_ITINERARY_MESSAGE,
  SET_SESSION_TOKEN_MESSAGE,
  type SetSessionTokenMessage,
  type SwitchOverrides,
  setSessionTokenMessageSchema,
  switchOverridesSchema,
} from "./embed/rules/bridgeMessages.js";
export {
  normalizeDefaultProps,
  resolveOrgEmbedDefaults,
  type StoredEmbedDefaults,
} from "./embed/rules/defaults.js";
export {
  type DisplaySeedDispatch,
  displaySeedDispatches,
  type EmbedDisplaySeed,
} from "./embed/rules/displaySeed.js";
export {
  clampConfigToAllowlists,
  layersControlOffered,
  overlaysOffered,
} from "./embed/rules/embedAllowlist.js";
export {
  type EmbedCanvasSize,
  type EmbedConstraintsInput,
  type EmbedZoomRange,
  embedConstraintsFor,
} from "./embed/rules/embedConstraints.js";
export {
  defaultEmbedTableOptions,
  EMBED_ELEMENTS,
  EMBED_SEGMENT_TABLE_COLUMNS,
  EMBED_WAYPOINT_TABLE_COLUMNS,
  type EmbedElement,
  type EmbedElementSection,
  type EmbedTableElement,
  type EmbedTableOptions,
  embedElementSectionFields,
  embedElementSections,
  embedElementSupportsField,
  embedSectionChanges,
  embedTableChanges,
  embedTableColumns,
  isEmbedTableElement,
  toggleEmbedTableColumn,
} from "./embed/rules/embedElements.js";
export {
  EMBED_SECTION_ORDER,
  type EmbedSectionId,
  embedSectionFieldKeys,
  sectionDefaultPropsFields,
  sectionFields,
} from "./embed/rules/embedSectionFields.js";
export { applyEmbedOverrides, clampEmbedConfigToSecurity } from "./embed/rules/embedSecurity.js";
export {
  clampConfigToFieldDependencies,
  type DependentFieldKey,
  embedFieldDependencies,
  fieldDependenciesUnmet,
} from "./embed/rules/fieldDependencies.js";
export {
  type CatalogOption,
  enumFieldOptions,
  terrainVariantOptions,
} from "./embed/rules/fieldOptions.js";
export {
  type EmbedLayerOptions,
  type EmbedOptionGroup,
  embedLayerOptions,
} from "./embed/rules/layerOptions.js";
export {
  buildReadyPayload,
  EMBED_COVER_MAX_MS,
  resolveFramedError,
} from "./embed/rules/readyProtocol.js";
export {
  type AllowlistMode,
  type AllowlistVariant,
  allowlistForMode,
  allowlistMode,
  allowlistUnrestricted,
  clampConfigToSafetyRules,
  type EmbedSafetyRules,
  type GatedBooleanKey,
  isFieldRestricted,
} from "./embed/rules/safetyRules.js";
export {
  type BuildEmbedIframeInput,
  type BuildEmbedSearchInput,
  type BuildEmbedSessionScriptInput,
  buildEmbedIframe,
  buildEmbedSearch,
  buildEmbedSessionScript,
  buildEmbedSrc,
  buildEmbedViewHash,
  EMBED_CONFIG_FIELDS,
  EMBED_IFRAME_RADIUS_PX,
  EMBED_SESSION_ENDPOINT,
  type EmbedConfigField,
  type EmbedConfigFieldKey,
  type EmbedConfigFieldKind,
  type EmbedViewAnchor,
  resolveEmbedDefaults,
} from "./embed/rules/snippet.js";
export {
  type BuildEmbedTableCodeInput,
  buildEmbedTableCode,
  EMBED_TABLE_INSTALL_COMMAND,
} from "./embed/rules/tableCode.js";
export {
  type EmbedSliceActions,
  type EmbedSliceState,
  selectEmbed,
} from "./embed/stores/embed.js";
export {
  type EmbedContent,
  type EmbedContentSliceActions,
  type EmbedContentSliceState,
  selectEmbedContent,
} from "./embed/stores/embedContent.js";
export {
  DUPLICATE_SEGMENT_IDS_MAX,
  DUPLICATE_WAYPOINT_IDS_MAX,
} from "./itinerary/contracts/itinerary.js";
export { type RestActivitySlug, resolveActivity } from "./itinerary/rules/activity.js";
export { withItineraryAnalysis } from "./itinerary/rules/analysis.js";
export { type ItineraryCeiling, itineraryCeiling } from "./itinerary/rules/ceiling.js";
export {
  type CreateFormState,
  createFormChanged,
  firstSegmentEditInput,
} from "./itinerary/rules/createFlow.js";
export {
  type EditorItineraryViewSources,
  editorItineraryView,
} from "./itinerary/rules/editorView.js";
export {
  buildExportFilename,
  EXPORT_FORMATS,
  EXPORT_VARIANTS,
  exportExtension,
  exportFileStem,
  exportFormatVariants,
  type ItinerarySurface,
} from "./itinerary/rules/export.js";
export { type FriendlyNameCopy, generateFriendlyName } from "./itinerary/rules/friendlyName.js";
export {
  type ImportCandidate,
  type ImportProviderId,
  type ImportSession,
  type ImportSubmissionStatus,
  type ItineraryDraft,
  type ItineraryDraftSegment,
  type ItineraryDraftWaypoint,
  importReasonSentence,
  importWarningSentence,
} from "./itinerary/rules/import.js";
export {
  detectFileProvider,
  IMPORT_FILE_FORMATS,
  IMPORT_FILE_MAX_SIZE,
  importDropzoneAccept,
} from "./itinerary/rules/importFiles.js";
export {
  EMPTY_SEGMENTS,
  type ImportSegmentCounts,
  importSegmentCounts,
} from "./itinerary/rules/importTotals.js";
export {
  type LiveSegmentRoute,
  type LiveSegmentRouteAnalysis,
  type LiveSegmentRouteElevation,
  substituteLiveSegment,
} from "./itinerary/rules/liveSegment.js";
export {
  type ItinerarySpriteIcon,
  type ItinerarySpriteSource,
  itineraryEmphasisFor,
  itinerarySpriteIcons,
} from "./itinerary/rules/mapSync.js";
export { draftGeometries, type PreviewGlyphs } from "./itinerary/rules/previewRender.js";
export {
  type ProfileCursorBands,
  type ProfileCursorReadout,
  type ProfileMarkerBadge,
  profileCursorReadout,
  profileMarkerIcon,
} from "./itinerary/rules/profileReadout.js";
export type { RouteAdvisory, RouteHazardMemo } from "./itinerary/rules/routing.js";
export {
  type PickTarget,
  SUGGESTION_MAX_KEPT,
  SUGGESTION_TARGET_COUNT,
  type SuggestionCandidate,
  type SuggestionSession,
  type SuggestionStatus,
  type SuggestRouteType,
  selectedCandidate,
  suggestRouteTypeSchema,
} from "./itinerary/rules/suggest.js";
export type { SuggestionPreviewInputs } from "./itinerary/rules/suggestionPreview.js";
export {
  type ItineraryView,
  type ItineraryViewMode,
  type ItineraryViewSource,
  persistedItineraryView,
} from "./itinerary/rules/view.js";
export type {
  ImportSessionSliceActions,
  ImportSessionSliceState,
} from "./itinerary/stores/importSession.js";
export {
  type ItinerarySelection,
  type ItinerarySliceActions,
  type ItinerarySliceState,
  renumber,
  type WaypointDetailsPatch,
} from "./itinerary/stores/itinerary.js";
export type {
  ItineraryDuplicateSliceActions,
  ItineraryDuplicateSliceState,
  ItineraryDuplicateTarget,
} from "./itinerary/stores/itineraryDuplicate.js";
export type {
  SuggestSessionSliceActions,
  SuggestSessionSliceState,
} from "./itinerary/stores/suggestSession.js";
export {
  classicOverlays,
  collectAttributions,
  enrichmentOverlays,
  filterEnrichmentOverlays,
  filterOverlayCategories,
  filterTerrains,
  findHillshadeOverlay,
  HILLSHADE_OVERLAY_SLUG,
  POIS_OVERLAY_SLUG,
} from "./layers/rules/layers.js";
export { overlayInstant } from "./layers/rules/overlayInstant.js";
export { REACHABILITY_GLYPH } from "./layers/rules/reachabilityIcon.js";
export {
  extractOverlayBand,
  type OverlayReadout,
  overlayReadoutFor,
} from "./layers/rules/readout.js";
export type { LayersSliceActions, LayersSliceState } from "./layers/stores/layers.js";
export { resolveBaseTerrain } from "./map/rules/baseTerrain.js";
export {
  drawnByItinerary,
  type ItineraryClickTarget,
  type ItineraryTileFeature,
  itineraryClickTarget,
  itineraryLayerIdsOf,
  itineraryTileFeature,
  type MapInteractionScope,
  mapInteractionScope,
  type ZoneClickTarget,
  zoneClickTarget,
} from "./map/rules/clickTargets.js";
export type {
  StudioCameraConstraints,
  StudioConstraintResolver,
} from "./map/rules/constraints.js";
export {
  type ContextMenuReadoutKey,
  type ContextMenuReadoutRow,
  contextMenuReadout,
} from "./map/rules/contextMenuReadout.js";
export { ITINERARY_FIT_MAX_ZOOM } from "./map/rules/itineraryFit.js";
export { featureHitSchema, overlayFeatureSchema, poiInfoSchema } from "./map/rules/mapEvents.js";
export {
  activeSegmentLines,
  type PeerDraftGhost,
  type PeerDraftGhostsInput,
  type PoiLayerVisibility,
  type PreviewProjection,
  type PreviewProjectionInput,
  peerDraftGhosts,
  permittedClassicOverlay,
  permittedEnrichmentOverlays,
  poiLayerVisibility,
  previewProjection,
  resolveDemUrl,
  type TimestampedSource,
  timestampedSources,
  ZONE_TIME_REFERENCE_INTERVAL_MS,
  zoneTimeReferenceSeconds,
} from "./map/rules/mapProjection.js";
export {
  type OverlaySampleResult,
  overlaySampleResultSchema,
} from "./map/rules/terrainReading.js";
export type {
  Activity,
  ActivityCapabilities,
  CategoryActivities,
  CollabEntityKind,
  Collection,
  EmbeddedStudioDefaultProps,
  EmbeddedStudioSafetyRules,
  ExportFormat,
  ExportVariant,
  ImportRecommendationReason,
  ImportWarning,
  Itinerary,
  ItinerarySegmentGroup,
  Locales,
  ManeuverType,
  OrganizationRole,
  RestLanguage,
  SurfaceType,
  TrailDifficultyType,
  UnitPace,
  UnitTemperature,
  WaypointAmenity,
  WaypointIcon,
  WaypointPropertyFormat,
  WaypointTiming,
  WayType,
  Zone,
} from "./rules/types.js";
export {
  poiGroupIdSchema,
  type SetPoiDisplayInput,
  type SetPoiGroupInput,
} from "./search/contracts/overlay.js";
export {
  AGENT_PANEL_SEARCH_KEYS,
  DEFAULT_TERRAIN,
  type EmbedAuthSearch,
  type EmbedConfig,
  type EmbedConfigSearch,
  type EmbedSearch,
  type EmbedTheme,
  embedAuthSearchSchema,
  embedConfigSchema,
  embedConfigSearchSchema,
  embedSearchSchema,
  embedThemeSchema,
  languageSchema,
  MAP_STATE_SEARCH_KEYS,
  type MapStateSearchKey,
  mapStateShape,
  resolveEmbedConfig,
  type ShareSearch,
  type StudioMapStateSearch,
  segmentsColorSchema,
  shareSearchSchema,
  studioMapStateSearchSchema,
  type TerrainVariant,
  terrainVariantSchema,
  themeSchema,
  unitLengthSchema,
  unitPaceSchema,
  unitSlopeSchema,
  unitTemperatureSchema,
  urlBoolean,
} from "./search/rules/params.js";
export {
  DEFAULT_ENABLED_POI_GROUP_IDS,
  POI_GROUP_COUNT,
  POI_GROUP_IDS,
  POI_GROUPS,
  type PoiGroup,
  type PoiGroupId,
  poiGroupSchema,
} from "./search/rules/poiGroups.js";
export { createSearchFetch, type SearchDispatch } from "./search/rules/searchFetch.js";
export {
  TIME_OFFSET_MAX_MINUTES,
  TIME_OFFSET_MIN_MINUTES,
  TIME_WINDOW_FUTURE_HOURS,
  TIME_WINDOW_PAST_HOURS,
  type TimeSliderWindow,
  timeSliderWindow,
} from "./search/rules/timeWindow.js";
export type { SearchSliceActions, SearchSliceState } from "./search/stores/search.js";
export {
  type ChainRunBounds,
  type ChainSegment,
  contiguousRunBounds,
  isContiguousRun,
  toggleableSegmentIds,
} from "./segments/rules/chain.js";
export {
  buildSegmentChainMerges,
  buildSegmentGroupRuns,
  type SegmentChainEnds,
  type SegmentChainMerge,
  type SegmentChainMerges,
  type SegmentGroupRun,
  type SegmentMergeRefusal,
  segmentChainEnds,
  segmentGroupDissolvesOnLeave,
} from "./segments/rules/chainModel.js";
export { hexColorSchema } from "./segments/rules/colors.js";
export {
  type BuildSegmentEditCommitParams,
  buildSegmentEditCommitInput,
  type SegmentEditCommitInput,
} from "./segments/rules/commit.js";
export { draftPositionCount } from "./segments/rules/draft.js";
export {
  type DraftChangeDisposition,
  draftChangeDisposition,
} from "./segments/rules/draftDisposition.js";
export {
  beginDraftSegmentEdit,
  type DraftSegmentEditAnchor,
} from "./segments/rules/draftSegmentEdit.js";
export {
  activityForId,
  availableEnginesForActivity,
  clampSeedPoint,
  defaultEngineForActivity,
  defaultSpeedForActivity,
  firstActivityId,
  type SegmentEditSeed,
  seedFromCoordinates,
  seedFromPersistedSegment,
} from "./segments/rules/engine.js";
export {
  type SegmentGroupForm,
  type SegmentGroupOpened,
  type SegmentGroupRefusal,
  type SegmentGroupSavePlan,
  type SegmentGroupSaveStep,
  segmentGroupForm,
  segmentGroupSavePlan,
} from "./segments/rules/groupSave.js";
export { exceedsMergeViaCeiling, type MergeCandidate } from "./segments/rules/merge.js";
export {
  pointAtFraction,
  projectOnSegment,
  type SegmentPoint,
  type SegmentProjection,
  SPLIT_MIN_END_DISTANCE_METERS,
  SPLIT_PICK_TOLERANCE_PX,
  segmentLengthMeters,
} from "./segments/rules/metrics.js";
export {
  defaultSegmentGroupName,
  defaultSegmentName,
  isDefaultSegmentName,
  renumberDefaultSegments,
  type SegmentLike,
  splitSegmentNames,
} from "./segments/rules/naming.js";
export {
  buildSegmentEditOptions,
  type RouteHazardPromptTexts,
  routeHazardConfirmation,
  type SegmentArmingSeams,
} from "./segments/rules/segmentArming.js";
export { type SplitPickVerdict, splitPickVerdict } from "./segments/rules/splitPick.js";
export { simplifyToVias } from "./segments/rules/viaSimplify.js";
export {
  type DirectionsSliceActions,
  type DirectionsSliceState,
  type DirectionsTarget,
  directionsTargetSchema,
  selectDirections,
} from "./segments/stores/directions.js";
export type {
  RoadAccessDialogSliceActions,
  RoadAccessDialogSliceState,
  RoadAccessDialogTarget,
} from "./segments/stores/roadAccessDialog.js";
export {
  type DraftSegmentParams,
  type SegmentDraftSnapshot,
  type SegmentEditBegin,
  type SegmentEditSession,
  type SegmentEditSliceActions,
  type SegmentEditSliceState,
  type SegmentInsertAnchor,
  type SegmentViaPrompt,
  segmentEditModeSchema,
  segmentInsertAnchorSchema,
  synthesizeDraftSegment,
} from "./segments/stores/segmentEdit.js";
export {
  type SegmentGroupEditSliceActions,
  type SegmentGroupEditSliceState,
  type SegmentGroupEditTarget,
  segmentGroupEditTargetSchema,
  selectSegmentGroupEdit,
} from "./segments/stores/segmentGroupEdit.js";
export {
  type SegmentSplitPick,
  type SegmentSplitSliceActions,
  type SegmentSplitSliceState,
  segmentSplitPickSchema,
  selectSegmentSplitPick,
} from "./segments/stores/segmentSplit.js";
export {
  buildShareSearch,
  buildShareSrc,
  type ShareLinkInput,
  type ShareLinkTarget,
  shareLinkTargetSchema,
} from "./share/rules/link.js";
export {
  isRetryableShareLinkFailure,
  isShareLinkDisableSettled,
  type ShareLinkActionAvailability,
  type ShareLinkActions,
  type ShareLinkActionsInput,
  type ShareLinkScope,
  type ShareLinkScopeInput,
  shareLinkActions,
  shareLinkScope,
} from "./share/rules/shareLink.js";
export {
  buildShareText,
  SOCIAL_SHARE_TARGETS,
  type SocialShareTarget,
  type SocialShareTargetId,
} from "./share/rules/targets.js";
export { buildShareViewConfig } from "./share/rules/viewConfig.js";
export {
  type ShareSliceActions,
  type ShareSliceState,
  selectShare,
} from "./share/stores/share.js";
export {
  cameraBearingModeSchema,
  cameraFpsSchema,
  cameraModeSchema,
  cameraOutputBaseSchema,
  cameraOutputFormatSchema,
  cameraOutputSchema,
  cameraPlanSchema,
  cameraResolutionSchema,
  cameraShotBaseSchema,
  cameraShotSchema,
  profileDesignSchema,
  profileSourceSchema,
  qualitySchema,
  routeGeometrySchema,
  segmentSpanSchema,
  videoPresetSchema,
} from "./video/contracts/cameraSchemas.js";
export { climbCategorySchema, routeProfilePointSchema } from "./video/contracts/profileSchemas.js";
export type {
  StudioVideoDurationSetInput,
  StudioVideoModeSetInput,
  StudioVideoOpenInput,
  StudioVideoOrbitInput,
  StudioVideoOutputSetInput,
  StudioVideoPresetSetInput,
  StudioVideoPreviewSeekInput,
  StudioVideoProfileDesignSetInput,
  StudioVideoProfileLanguageSetInput,
  StudioVideoProfileToggleInput,
  StudioVideoProfileUnitsSetInput,
  StudioVideoRouteSetInput,
  StudioVideoShotAddHoldInput,
  StudioVideoShotAddInput,
  StudioVideoShotRemoveInput,
  StudioVideoShotSetInput,
  StudioVideoStepSetInput,
} from "./video/contracts/video.js";
export {
  type PreviewRefreshDisposition,
  previewRefreshDisposition,
} from "./video/rules/previewRefresh.js";
export { videoProfileSource } from "./video/rules/profileSource.js";
export { videoRouteSpans } from "./video/rules/routeSpans.js";
export {
  DEFAULT_HOLD_MS,
  DEFAULT_SHOT_PITCH_DEG,
  DEFAULT_SHOT_ZOOM,
  PREVIEW_PLAN_REFRESH_DEBOUNCE_MS,
} from "./video/rules/shotDefaults.js";
export { VIDEO_STEP_ORDER, type VideoStep } from "./video/rules/stepOrder.js";
// The point-in-time context a director run starts with, and the function that fills it from a
// tool context. Published because a host driving the director from their own wizard seeds the
// same run.
export {
  buildVideoSnapshot,
  type VideoSnapshot,
  videoSnapshotSchema,
} from "./video/rules/videoSnapshot.js";
// The in-wizard director's single conversation, on the same terms as the co-pilot's threads:
// a vanilla store over the transcript rules, with no React in it.
export {
  createVideoDirectorStore,
  selectDirecting,
  type VideoDirectorActions,
  type VideoDirectorState,
  type VideoDirectorStore,
  type VideoDirectorStoreApi,
} from "./video/stores/directorThreads.js";
export {
  defaultVideoExportProfile,
  type VideoExport,
  type VideoExportProfile,
  type VideoExportSliceActions,
  type VideoExportSliceState,
  type VideoExportStatus,
  videoExportProfileSchema,
  videoExportSchema,
  videoExportStatusSchema,
} from "./video/stores/videoExport.js";
export { type StudioCapability, studioCapabilitySchema } from "./viewer/rules/capabilities.js";
export {
  clampStudioConfigToSafetyRules,
  defaultStudioConfig,
  embedConfigToStudioConfig,
  type StudioConfig,
  studioConfigSchema,
} from "./viewer/rules/config.js";
export {
  type CollabEntityRef,
  type CollabSeam,
  layerToolContext,
  type StudioApi,
  type StudioTool,
  type StudioToolContext,
} from "./viewer/rules/context.js";
export { canEditItinerary, canEditOwnedResource } from "./viewer/rules/ownership.js";
export {
  createPlatformViewer,
  type PlatformAnswerReader,
  type PlatformMembership,
  type PlatformScopeAnswer,
  type PlatformViewerOptions,
} from "./viewer/rules/platformViewer.js";
export {
  activeStudioScope,
  defaultStudioScope,
  isPublishableScope,
  requireWritableScope,
  type StudioScopeSeam,
  type StudioWriteRefusal,
  type StudioWriteResource,
} from "./viewer/rules/scope.js";
export {
  inertStudioUrlSeam,
  type MirroredSearch,
  type StudioUrlSeam,
} from "./viewer/rules/url.js";
export {
  createMemoryViewer,
  createStaticViewer,
  type StudioEntitlement,
  type StudioViewer,
  studioEntitlementSchema,
} from "./viewer/rules/viewer.js";
export { inertViewer, sameViewerValues } from "./viewer/rules/viewerSeam.js";
export { resolveViewerUnits } from "./viewer/rules/viewerUnits.js";
export {
  waypointAmenitySchema,
  waypointPropertyFormatSchema,
} from "./waypoints/rules/amenities.js";
export { makeWaypointId } from "./waypoints/rules/defaults.js";
export {
  isWaypointEmail,
  isWaypointPhone,
  isWaypointPropertyKey,
  isWaypointWebUrl,
  waypointDetailLimits,
  waypointPropertyValueMatchesFormat,
} from "./waypoints/rules/details.js";
export {
  draftFromWaypoint,
  type LinkDraft,
  mintRowId,
  nextPropertyKey,
  type PhotoDraft,
  type PropertyDraft,
  patchFromDraft,
  type WaypointDetailsDraft,
} from "./waypoints/rules/detailsDraft.js";
export {
  previewWaypoint,
  type WaypointPreviewFields,
} from "./waypoints/rules/detailsPreview.js";
export {
  type WaypointDetailsForm,
  type WaypointDetailsRefusal,
  type WaypointSavePlan,
  type WaypointSaveStep,
  waypointDetailsForm,
  waypointSavePlan,
} from "./waypoints/rules/detailsSave.js";
export { userWaypointIconSchema, waypointIconSchema } from "./waypoints/rules/icons.js";
export { substituteLiveWaypoint } from "./waypoints/rules/liveWaypoint.js";
export {
  defaultWaypointName,
  nextWaypointDefaultName,
  resolveWaypointName,
  type WaypointIconLike,
  type WaypointIconNames,
  waypointDefaultName,
  waypointDefaultNames,
  waypointIconLabel,
  waypointIconOccurrence,
} from "./waypoints/rules/naming.js";
export {
  WAYPOINT_SECTIONS,
  type WaypointEditorSection,
  waypointSectionLabel,
} from "./waypoints/rules/sections.js";
export { recordWaypointDraftChange } from "./waypoints/rules/waypointDraft.js";
export {
  selectWaypointDetails,
  type WaypointDetailsSliceActions,
  type WaypointDetailsSliceState,
  type WaypointDetailsTarget,
} from "./waypoints/stores/waypointDetails.js";
export {
  type DraftWaypointParams,
  synthesizeDraftWaypoint,
  type WaypointDraft,
  type WaypointEditBegin,
  type WaypointEditIntent,
  type WaypointEditSession,
  type WaypointEditSliceActions,
  type WaypointEditSliceState,
  type WaypointPoiSeed,
  waypointDraftSchema,
  waypointEditIntentSchema,
  waypointEditModeSchema,
  waypointPoiSeedSchema,
} from "./waypoints/stores/waypointEdit.js";
// How a reachability zone's budget is measured, under the one name the zone tools, the zone form
// and a host's own measure picker share.
export type { ZoneRangeType } from "./zones/contracts/zone.js";
export {
  destinationPoint,
  wrapZoneGeometryPastRange,
  type ZoneCircleParams,
  type ZonePole,
  type ZoneSectorParams,
  type ZoneSensorParams,
  zoneCircleGeometry,
  zoneCircleParamsSchema,
  zoneReachPole,
  zoneSectorGeometry,
  zoneSectorParamsSchema,
  zoneSensorGeometry,
  zoneSensorParamsSchema,
} from "./zones/rules/geometry.js";
export { recordZoneDraftChange } from "./zones/rules/zoneDraft.js";
// The rules a zone form decides with, published because a host drawing its own zone form has to
// agree with the studio's: the bounds the bus holds a name and a description to, the name a
// create follows, what counts as unsaved, and the tool a Save runs. `ZoneFormEngine` on
// `@mountaya/studio/engines` applies them.
export {
  isZoneMetadataDirty,
  ZONE_PREVIEW_DEBOUNCE_MS,
  type ZoneAutoNameInput,
  type ZoneFormFields,
  type ZoneSaveInput,
  type ZoneSaveRequest,
  zoneAutoName,
  zoneDescriptionSchema,
  zoneNameSchema,
  zoneSaveRequest,
} from "./zones/rules/zoneForm.js";
export {
  DEFAULT_ZONE_CREATE_METHOD,
  DEFAULT_ZONE_LEVEL,
  DEFAULT_ZONE_MODE,
  type ZoneCreateMethod,
  type ZoneCreateSeed,
  type ZoneDraftSnapshot,
  type ZoneEditBegin,
  type ZoneEditLevel,
  type ZoneEditMode,
  type ZoneEditSession,
  type ZoneEditSliceActions,
  type ZoneEditSliceState,
  type ZonePreview,
  type ZonePreviewBand,
  zoneCreateMethodSchema,
  zoneEditBeginSchema,
  zoneEditLevelSchema,
  zoneEditModeSchema,
  zonePreviewQueryKey,
} from "./zones/stores/zoneEdit.js";
