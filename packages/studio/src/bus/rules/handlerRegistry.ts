/**
 * The studio's own handlers, and the policy that ships with them.
 *
 * A tool is a contract and a handler. {@link studioToolContracts} answers the contract (the
 * name, the input and output schemas, the capability) for everyone who mounts this studio, so
 * what a consumer needs from this package is the handler, keyed by the name their components
 * already dispatch. That is what this returns.
 *
 * It takes NO arguments, and that is the shape rather than an omission. Every dependency a
 * handler has (the map, the stores, the persistence seam, the viewer, the confirm gate) is
 * late-bound on the {@link StudioToolContext} it is invoked with, so there is nothing to
 * configure at construction and nothing a caller could pass that would not be the wrong answer
 * by the time a dispatch arrives. A surface mounts, and the context it hands each dispatch is
 * the live one.
 *
 * A FUNCTION rather than a frozen constant, because a caller who spreads it is entitled to
 * mutate their copy, and one shared object would let the first consumer's edit reach the
 * second's bus. Building the map per call costs one object literal.
 */

import { dismissMapAlert, showMapAlert } from "../../chrome/handlers/alert.js";
import {
  getActiveItinerary,
  getActiveOverlay,
  getSelection,
  getView,
  listAvailable as listAvailableOverlays,
  stateGet,
} from "../../chrome/handlers/introspection.js";
import { closePanel, togglePanel } from "../../chrome/handlers/panels.js";
import { questionAsk } from "../../chrome/handlers/question.js";
import { sidenavBack } from "../../chrome/handlers/sidenav.js";
import { closeTab, createTab, openTab, switchTab } from "../../chrome/handlers/tabs.js";
import { setOverlayTimestamp } from "../../chrome/handlers/timestamp.js";
import {
  changeApply as collabChangeApply,
  listApply as collabListApply,
  lockClear as collabLockClear,
  lockSet as collabLockSet,
  lockSnapshot as collabLockSnapshot,
  peerDraftClear as collabPeerDraftClear,
  peerDraftSet as collabPeerDraftSet,
  peerSelectionSet as collabPeerSelectionSet,
  presenceClear as collabPresenceClear,
  presenceSet as collabPresenceSet,
  presenceSnapshot as collabPresenceSnapshot,
  reset as collabReset,
} from "../../collab/handlers/collab.js";
import {
  addItinerary,
  closeManageCollections,
  createCollection,
  createClose as createCollectionClose,
  createOpen as createCollectionOpen,
  deleteCollection,
  editClose as editCollectionClose,
  editOpen as editCollectionOpen,
  openForEdit as openCollectionForEdit,
  openManageCollections,
  removeItinerary,
  reorderItinerary,
  updateCollection,
} from "../../collections/handlers/collections.js";
import { dataGeocode, dataPois, dataReverseGeocode, dataSearch } from "../../data/handlers/data.js";
import { setProfileMarker, setProfilePace, setProfileSheet } from "../../data/handlers/profile.js";
import { discardActive as editDiscardActive } from "../../edit/handlers/editDiscard.js";
import { createItinerary } from "../../edit/handlers/editor.js";
import { setFormUnsaved } from "../../edit/handlers/formUnsaved.js";
import {
  close as embedClose,
  open as embedOpen,
  setContent as embedSetContent,
} from "../../embed/handlers/embed.js";
import {
  confirm as importConfirm,
  setActivity as importSetActivity,
  setCollections as importSetCollections,
  setName as importSetName,
  setOrganization as importSetOrganization,
  setPrivate as importSetPrivate,
} from "../../itinerary/handlers/importStaging.js";
import {
  activate as activateItinerary,
  createOpen as createItineraryOpen,
  deleteItinerary,
  openForEdit as openItineraryForEdit,
  renameItinerary,
  setEmphasis,
  setExclusions,
  updateItinerary,
} from "../../itinerary/handlers/itinerary.js";
import {
  closeDuplicate,
  duplicateItinerary,
  openDuplicate,
} from "../../itinerary/handlers/itineraryDuplicate.js";
import {
  closeExport,
  exportItinerary,
  openExport,
} from "../../itinerary/handlers/itineraryExport.js";
import {
  clearDraft as importClearDraft,
  discard as importDiscard,
  open as importOpen,
  setGranularity as importSetGranularity,
  setProvider as importSetProvider,
  setSegmentModes as importSetSegmentModes,
  submitPreview as importSubmitPreview,
  toggleMode as importToggleMode,
} from "../../itinerary/handlers/itineraryImport.js";
import { publishItinerary } from "../../itinerary/handlers/itineraryPublish.js";
import {
  removeSegment,
  removeWaypoint,
  renameSegment,
  renameWaypoint,
  selectSegment,
  selectWaypoint,
  setHover,
} from "../../itinerary/handlers/itinerarySelection.js";
import {
  applyCandidate as suggestApplyCandidate,
  generate as suggestGenerate,
  select as suggestSelect,
  startFrom as suggestStartFrom,
  toggleKeep as suggestToggleKeep,
} from "../../itinerary/handlers/itinerarySuggest.js";
import { unpublishItinerary } from "../../itinerary/handlers/itineraryUnpublish.js";
import {
  beginPick as suggestBeginPick,
  cancelPick as suggestCancelPick,
  suggestOpen as suggestItineraryOpen,
  setActivity as suggestSetActivity,
  setAscent as suggestSetAscent,
  setDistance as suggestSetDistance,
  setEnd as suggestSetEnd,
  setRouteType as suggestSetRouteType,
  setSpeed as suggestSetSpeed,
  setStart as suggestSetStart,
} from "../../itinerary/handlers/suggestParams.js";
import {
  clearDraft as suggestClearDraft,
  commit as suggestCommit,
  discard as suggestDiscard,
  setCollections as suggestSetCollections,
  setName as suggestSetName,
  setOrganization as suggestSetOrganization,
  setPrivate as suggestSetPrivate,
} from "../../itinerary/handlers/suggestStaging.js";
import { setEnrichment } from "../../layers/handlers/enrichment.js";
import {
  sampleAlongSegment,
  sampleAt,
  setOverlay,
  setOverlayCategory,
} from "../../layers/handlers/overlay.js";
import { refreshItineraryTiles } from "../../layers/handlers/tiles.js";
import { closeContextMenu, openContextMenu } from "../../map/handlers/contextMenu.js";
import {
  closeGeolocatePrompt,
  confirmGeolocate,
  openGeolocatePrompt,
} from "../../map/handlers/geolocate.js";
import {
  applyCamera,
  fitBounds,
  fitBoundsOrFly,
  fitBoundsToSegment,
  locate,
  resetNorth,
  zoomIn,
  zoomOut,
} from "../../map/handlers/map.js";
import {
  closeStreetview,
  moveStreetview,
  openStreetview,
  setStreetviewCorridor,
  setStreetviewCoverage,
} from "../../map/handlers/streetview.js";
import {
  setTerrain,
  terrainSampleAlongSegment,
  terrainSampleArea,
  terrainSampleAt,
} from "../../map/handlers/terrain.js";
import { setPoiDisplay, setPoiGroup } from "../../search/handlers/pois.js";
import {
  clearHighlight,
  highlight,
  runTarget,
  querySet as searchQuerySet,
  viewportScopeSet as searchViewportScopeSet,
  selectResult,
} from "../../search/handlers/search.js";
import { closeDirections, openDirections } from "../../segments/handlers/directions.js";
import { roadAccessClose, roadAccessOpen } from "../../segments/handlers/roadAccessDialog.js";
import { segmentLength, segmentPointAtFraction } from "../../segments/handlers/segment.js";
import {
  closeSegmentViaPrompt,
  createSegment,
  openSegmentViaPrompt,
  recolorSegment,
  removeSegmentVia,
  repeatSegmentVia,
  segmentEditBegin,
  segmentEditCancel,
  segmentEditCommit,
  segmentEditPropose,
  segmentEditRedo,
  segmentEditUndo,
  setSegmentSpeed,
  updateSegmentGeometry,
} from "../../segments/handlers/segmentEdit.js";
import {
  closeGroupModal,
  createGroup,
  deleteGroup,
  openGroupModal,
  setGroupRange,
  updateGroup,
} from "../../segments/handlers/segmentGroups.js";
import {
  insertSegment,
  mergeSegment,
  insertBegin as segmentInsertBegin,
  splitPickBegin as segmentSplitPickBegin,
  splitPickCancel as segmentSplitPickCancel,
  splitPickSet as segmentSplitPickSet,
  setSegmentMode,
  splitSegment,
} from "../../segments/handlers/segmentStructure.js";
import { close as shareClose, open as shareOpen } from "../../share/handlers/share.js";
import {
  disableShareLink,
  mintShareLink,
  rotateShareLink,
} from "../../share/handlers/shareLink.js";
import {
  addHold as videoAddHold,
  addShot as videoAddShot,
  cancel as videoCancel,
  close as videoClose,
  download as videoDownload,
  getPlan as videoGetPlan,
  open as videoOpen,
  orbit as videoOrbit,
  previewPause as videoPreviewPause,
  previewPlay as videoPreviewPlay,
  previewSeek as videoPreviewSeek,
  previewStart as videoPreviewStart,
  previewStop as videoPreviewStop,
  record as videoRecord,
  removeShot as videoRemoveShot,
  setDuration as videoSetDuration,
  setMode as videoSetMode,
  setOutput as videoSetOutput,
  setPreset as videoSetPreset,
  setProfileDesign as videoSetProfileDesign,
  setProfileLanguage as videoSetProfileLanguage,
  setProfileToggle as videoSetProfileToggle,
  setProfileUnits as videoSetProfileUnits,
  setRoute as videoSetRoute,
  setShot as videoSetShot,
  setStep as videoSetStep,
} from "../../video/handlers/video.js";
import { setPreferences } from "../../viewer/handlers/preferences.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import {
  detailsClose as waypointDetailsClose,
  detailsOpen as waypointDetailsOpen,
} from "../../waypoints/handlers/waypointDetailsDialog.js";
import {
  recolorWaypoint,
  setWaypointDetails,
  setWaypointIcon,
  waypointCreate,
  waypointEditBegin,
  waypointEditCancel,
  waypointEditCommit,
  waypointEditPropose,
  waypointEditRedo,
  waypointEditSetColor,
  waypointEditSetIcon,
  waypointEditSetName,
  waypointEditSetPosition,
  waypointEditUndo,
} from "../../waypoints/handlers/waypointEdit.js";
import { publishZone } from "../../zones/handlers/zonePublish.js";
import {
  addZone as addZoneToCollectionTool,
  createZone,
  deleteZone,
  open as openZone,
  openForEdit as openZoneForEdit,
  openForView as openZoneForView,
  recomputeZone,
  removeZone as removeZoneFromCollectionTool,
  updateZone,
  beginOriginPick as zoneBeginOriginPick,
  cancelOriginPick as zoneCancelOriginPick,
  createBegin as zoneCreateBegin,
  zoneEditBegin,
  zoneEditCancel,
  zoneEditCommit,
  zoneEditPropose,
  zoneEditRedo,
  zoneEditUndo,
  reachabilityPreview as zoneReachabilityPreview,
  setCreateMethod as zoneSetCreateMethod,
  zoneSetLevel,
  setOrigin as zoneSetOrigin,
} from "../../zones/handlers/zones.js";
import { unpublishZone } from "../../zones/handlers/zoneUnpublish.js";
import type { StudioToolName } from "../contracts/studioTools.js";
import type { StudioHandlers } from "./studioRegistry.js";

/**
 * StudioToolDefaults is what {@link createStudioHandlers} returns: this studio's answer for
 * every tool it implements, in the shape {@link registerStudioTools} takes.
 *
 * Named as a type a consumer can write down, because the whole point of returning a plain map
 * is that it can be spread, narrowed or replaced, and a value whose type is unnameable is one
 * that can only be passed straight through.
 */
export type StudioToolDefaults = StudioHandlers<StudioToolContext>;

/**
 * createStudioHandlers returns the studio's default handler for every tool it implements.
 *
 * Spread it to register the whole studio, or spread it and override an entry to change one
 * verb without restating the rest. `createStudioToolBus` takes the map as its `handlers`:
 *
 * ```ts
 * const bus = createStudioToolBus({
 *   handlers: {
 *     ...createStudioHandlers(),
 *     "studio.itinerary.export": exportThroughOurOwnPipeline,
 *   },
 * });
 * ```
 *
 * {@link registerStudioTools} registers the same map on a bus a host built itself, and
 * {@link overrideStudioHandler} is the same edit when the replacement wraps the default rather
 * than discarding it.
 */
export const createStudioHandlers = (): StudioToolDefaults => ({
  "studio.alert.dismiss": dismissMapAlert,
  "studio.alert.show": showMapAlert,
  "studio.collab.change.apply": collabChangeApply,
  "studio.collab.list.apply": collabListApply,
  "studio.collab.lock.clear": collabLockClear,
  "studio.collab.lock.set": collabLockSet,
  "studio.collab.lock.snapshot": collabLockSnapshot,
  "studio.collab.peerDraft.clear": collabPeerDraftClear,
  "studio.collab.peerDraft.set": collabPeerDraftSet,
  "studio.collab.peerSelection.set": collabPeerSelectionSet,
  "studio.collab.presence.clear": collabPresenceClear,
  "studio.collab.presence.set": collabPresenceSet,
  "studio.collab.presence.snapshot": collabPresenceSnapshot,
  "studio.collab.reset": collabReset,
  "studio.collection.addItinerary": addItinerary,
  "studio.collection.addZone": addZoneToCollectionTool,
  "studio.collection.create": createCollection,
  "studio.collection.createClose": createCollectionClose,
  "studio.collection.createOpen": createCollectionOpen,
  "studio.collection.delete": deleteCollection,
  "studio.collection.editClose": editCollectionClose,
  "studio.collection.editOpen": editCollectionOpen,
  "studio.collection.manage.close": closeManageCollections,
  "studio.collection.manage.open": openManageCollections,
  "studio.collection.openForEdit": openCollectionForEdit,
  "studio.collection.removeItinerary": removeItinerary,
  "studio.collection.removeZone": removeZoneFromCollectionTool,
  "studio.collection.reorderItinerary": reorderItinerary,
  "studio.collection.update": updateCollection,
  "studio.contextmenu.close": closeContextMenu,
  "studio.contextmenu.open": openContextMenu,
  "studio.data.geocode": dataGeocode,
  "studio.data.pois": dataPois,
  "studio.data.reverseGeocode": dataReverseGeocode,
  "studio.data.search": dataSearch,
  "studio.edit.discardActive": editDiscardActive,
  "studio.edit.formUnsaved.set": setFormUnsaved,
  "studio.embed.close": embedClose,
  "studio.embed.open": embedOpen,
  "studio.embed.setContent": embedSetContent,
  "studio.geolocate.confirm": confirmGeolocate,
  "studio.geolocate.prompt.close": closeGeolocatePrompt,
  "studio.geolocate.prompt.open": openGeolocatePrompt,
  "studio.itinerary.activate": activateItinerary,
  "studio.itinerary.create": createItinerary,
  "studio.itinerary.createOpen": createItineraryOpen,
  "studio.itinerary.delete": deleteItinerary,
  "studio.itinerary.directions.close": closeDirections,
  "studio.itinerary.directions.open": openDirections,
  "studio.itinerary.duplicate": duplicateItinerary,
  "studio.itinerary.duplicate.close": closeDuplicate,
  "studio.itinerary.duplicate.open": openDuplicate,
  "studio.itinerary.emphasis.set": setEmphasis,
  "studio.itinerary.exclusions.set": setExclusions,
  "studio.itinerary.export": exportItinerary,
  "studio.itinerary.export.close": closeExport,
  "studio.itinerary.export.open": openExport,
  "studio.itinerary.getActive": getActiveItinerary,
  "studio.itinerary.group.create": createGroup,
  "studio.itinerary.group.delete": deleteGroup,
  "studio.itinerary.group.modal.close": closeGroupModal,
  "studio.itinerary.group.modal.open": openGroupModal,
  "studio.itinerary.group.setRange": setGroupRange,
  "studio.itinerary.group.update": updateGroup,
  "studio.itinerary.hover.set": setHover,
  "studio.itinerary.import.clearDraft": importClearDraft,
  "studio.itinerary.import.confirm": importConfirm,
  "studio.itinerary.import.discard": importDiscard,
  "studio.itinerary.import.open": importOpen,
  "studio.itinerary.import.setActivity": importSetActivity,
  "studio.itinerary.import.setCollections": importSetCollections,
  "studio.itinerary.import.setGranularity": importSetGranularity,
  "studio.itinerary.import.setName": importSetName,
  "studio.itinerary.import.setOrganization": importSetOrganization,
  "studio.itinerary.import.setPrivate": importSetPrivate,
  "studio.itinerary.import.setProvider": importSetProvider,
  "studio.itinerary.import.setSegmentModes": importSetSegmentModes,
  "studio.itinerary.import.submitPreview": importSubmitPreview,
  "studio.itinerary.import.toggleMode": importToggleMode,
  "studio.itinerary.openForEdit": openItineraryForEdit,
  "studio.itinerary.profile.pace.set": setProfilePace,
  "studio.itinerary.profile.sheet.set": setProfileSheet,
  "studio.itinerary.profileMarker.set": setProfileMarker,
  "studio.itinerary.publish": publishItinerary,
  "studio.itinerary.rename": renameItinerary,
  "studio.itinerary.segment.create": createSegment,
  "studio.itinerary.segment.editBegin": segmentEditBegin,
  "studio.itinerary.segment.editCancel": segmentEditCancel,
  "studio.itinerary.segment.editCommit": segmentEditCommit,
  "studio.itinerary.segment.editPropose": segmentEditPropose,
  "studio.itinerary.segment.editRedo": segmentEditRedo,
  "studio.itinerary.segment.editUndo": segmentEditUndo,
  "studio.itinerary.segment.insert": insertSegment,
  "studio.itinerary.segment.insertBegin": segmentInsertBegin,
  "studio.itinerary.segment.merge": mergeSegment,
  "studio.itinerary.segment.recolor": recolorSegment,
  "studio.itinerary.segment.remove": removeSegment,
  "studio.itinerary.segment.rename": renameSegment,
  "studio.itinerary.segment.roadAccessClose": roadAccessClose,
  "studio.itinerary.segment.roadAccessOpen": roadAccessOpen,
  "studio.itinerary.segment.select": selectSegment,
  "studio.itinerary.segment.setMode": setSegmentMode,
  "studio.itinerary.segment.setSpeed": setSegmentSpeed,
  "studio.itinerary.segment.split": splitSegment,
  "studio.itinerary.segment.splitPickBegin": segmentSplitPickBegin,
  "studio.itinerary.segment.splitPickCancel": segmentSplitPickCancel,
  "studio.itinerary.segment.splitPickSet": segmentSplitPickSet,
  "studio.itinerary.segment.updateGeometry": updateSegmentGeometry,
  "studio.itinerary.segment.via.promptClose": closeSegmentViaPrompt,
  "studio.itinerary.segment.via.promptOpen": openSegmentViaPrompt,
  "studio.itinerary.segment.via.remove": removeSegmentVia,
  "studio.itinerary.segment.via.repeat": repeatSegmentVia,
  "studio.itinerary.suggest.applyCandidate": suggestApplyCandidate,
  "studio.itinerary.suggest.beginPick": suggestBeginPick,
  "studio.itinerary.suggest.cancelPick": suggestCancelPick,
  "studio.itinerary.suggest.clearDraft": suggestClearDraft,
  "studio.itinerary.suggest.commit": suggestCommit,
  "studio.itinerary.suggest.discard": suggestDiscard,
  "studio.itinerary.suggest.generate": suggestGenerate,
  "studio.itinerary.suggest.select": suggestSelect,
  "studio.itinerary.suggest.setActivity": suggestSetActivity,
  "studio.itinerary.suggest.setAscent": suggestSetAscent,
  "studio.itinerary.suggest.setCollections": suggestSetCollections,
  "studio.itinerary.suggest.setDistance": suggestSetDistance,
  "studio.itinerary.suggest.setEnd": suggestSetEnd,
  "studio.itinerary.suggest.setName": suggestSetName,
  "studio.itinerary.suggest.setOrganization": suggestSetOrganization,
  "studio.itinerary.suggest.setPrivate": suggestSetPrivate,
  "studio.itinerary.suggest.setRouteType": suggestSetRouteType,
  "studio.itinerary.suggest.setSpeed": suggestSetSpeed,
  "studio.itinerary.suggest.setStart": suggestSetStart,
  "studio.itinerary.suggest.startFrom": suggestStartFrom,
  "studio.itinerary.suggest.toggleKeep": suggestToggleKeep,
  "studio.itinerary.suggestOpen": suggestItineraryOpen,
  "studio.itinerary.tiles.refresh": refreshItineraryTiles,
  "studio.itinerary.unpublish": unpublishItinerary,
  "studio.itinerary.update": updateItinerary,
  "studio.itinerary.waypoint.create": waypointCreate,
  "studio.itinerary.waypoint.detailsClose": waypointDetailsClose,
  "studio.itinerary.waypoint.detailsOpen": waypointDetailsOpen,
  "studio.itinerary.waypoint.editBegin": waypointEditBegin,
  "studio.itinerary.waypoint.editCancel": waypointEditCancel,
  "studio.itinerary.waypoint.editCommit": waypointEditCommit,
  "studio.itinerary.waypoint.editPropose": waypointEditPropose,
  "studio.itinerary.waypoint.editRedo": waypointEditRedo,
  "studio.itinerary.waypoint.editSetColor": waypointEditSetColor,
  "studio.itinerary.waypoint.editSetIcon": waypointEditSetIcon,
  "studio.itinerary.waypoint.editSetName": waypointEditSetName,
  "studio.itinerary.waypoint.editSetPosition": waypointEditSetPosition,
  "studio.itinerary.waypoint.editUndo": waypointEditUndo,
  "studio.itinerary.waypoint.recolor": recolorWaypoint,
  "studio.itinerary.waypoint.remove": removeWaypoint,
  "studio.itinerary.waypoint.rename": renameWaypoint,
  "studio.itinerary.waypoint.select": selectWaypoint,
  "studio.itinerary.waypoint.setDetails": setWaypointDetails,
  "studio.itinerary.waypoint.setIcon": setWaypointIcon,
  "studio.map.applyCamera": applyCamera,
  "studio.map.fitBounds": fitBounds,
  "studio.map.fitBoundsOrFly": fitBoundsOrFly,
  "studio.map.fitBoundsToSegment": fitBoundsToSegment,
  "studio.map.getView": getView,
  "studio.map.locate": locate,
  "studio.map.resetNorth": resetNorth,
  "studio.map.zoomIn": zoomIn,
  "studio.map.zoomOut": zoomOut,
  "studio.overlay.category.set": setOverlayCategory,
  "studio.overlay.enrichment.set": setEnrichment,
  "studio.overlay.getActive": getActiveOverlay,
  "studio.overlay.listAvailable": listAvailableOverlays,
  "studio.overlay.pois.display.set": setPoiDisplay,
  "studio.overlay.pois.group.set": setPoiGroup,
  "studio.overlay.sampleAlongSegment": sampleAlongSegment,
  "studio.overlay.sampleAt": sampleAt,
  "studio.overlay.set": setOverlay,
  "studio.overlay.timestamp.set": setOverlayTimestamp,
  "studio.panel.close": closePanel,
  "studio.panel.toggle": togglePanel,
  "studio.preferences.set": setPreferences,
  "studio.question.ask": questionAsk,
  "studio.search.clearHighlight": clearHighlight,
  "studio.search.highlight": highlight,
  "studio.search.query.set": searchQuerySet,
  "studio.search.run": runTarget,
  "studio.search.selectResult": selectResult,
  "studio.search.viewportScope.set": searchViewportScopeSet,
  "studio.segment.length": segmentLength,
  "studio.segment.pointAtFraction": segmentPointAtFraction,
  "studio.selection.get": getSelection,
  "studio.share.close": shareClose,
  "studio.share.open": shareOpen,
  "studio.shareLink.disable": disableShareLink,
  "studio.shareLink.mint": mintShareLink,
  "studio.shareLink.rotate": rotateShareLink,
  "studio.sidenav.back": sidenavBack,
  "studio.state.get": stateGet,
  "studio.streetview.close": closeStreetview,
  "studio.streetview.corridor.set": setStreetviewCorridor,
  "studio.streetview.coverage.set": setStreetviewCoverage,
  "studio.streetview.move": moveStreetview,
  "studio.streetview.open": openStreetview,
  "studio.tabs.close": closeTab,
  "studio.tabs.create": createTab,
  "studio.tabs.open": openTab,
  "studio.tabs.switch": switchTab,
  "studio.terrain.sampleAlongSegment": terrainSampleAlongSegment,
  "studio.terrain.sampleArea": terrainSampleArea,
  "studio.terrain.sampleAt": terrainSampleAt,
  "studio.terrain.set": setTerrain,
  "studio.video.cancel": videoCancel,
  "studio.video.close": videoClose,
  "studio.video.download": videoDownload,
  "studio.video.duration.set": videoSetDuration,
  "studio.video.mode.set": videoSetMode,
  "studio.video.open": videoOpen,
  "studio.video.orbit": videoOrbit,
  "studio.video.output.set": videoSetOutput,
  "studio.video.plan.get": videoGetPlan,
  "studio.video.preset.set": videoSetPreset,
  "studio.video.preview.pause": videoPreviewPause,
  "studio.video.preview.play": videoPreviewPlay,
  "studio.video.preview.seek": videoPreviewSeek,
  "studio.video.preview.start": videoPreviewStart,
  "studio.video.preview.stop": videoPreviewStop,
  "studio.video.profile.design.set": videoSetProfileDesign,
  "studio.video.profile.language.set": videoSetProfileLanguage,
  "studio.video.profile.toggle": videoSetProfileToggle,
  "studio.video.profile.units.set": videoSetProfileUnits,
  "studio.video.record": videoRecord,
  "studio.video.route.set": videoSetRoute,
  "studio.video.shot.add": videoAddShot,
  "studio.video.shot.addHold": videoAddHold,
  "studio.video.shot.remove": videoRemoveShot,
  "studio.video.shot.set": videoSetShot,
  "studio.video.step.set": videoSetStep,
  "studio.zone.beginOriginPick": zoneBeginOriginPick,
  "studio.zone.cancelOriginPick": zoneCancelOriginPick,
  "studio.zone.create": createZone,
  "studio.zone.createBegin": zoneCreateBegin,
  "studio.zone.delete": deleteZone,
  "studio.zone.editBegin": zoneEditBegin,
  "studio.zone.editCancel": zoneEditCancel,
  "studio.zone.editCommit": zoneEditCommit,
  "studio.zone.editPropose": zoneEditPropose,
  "studio.zone.editRedo": zoneEditRedo,
  "studio.zone.editUndo": zoneEditUndo,
  "studio.zone.open": openZone,
  "studio.zone.openForEdit": openZoneForEdit,
  "studio.zone.openForView": openZoneForView,
  "studio.zone.publish": publishZone,
  "studio.zone.reachabilityPreview": zoneReachabilityPreview,
  "studio.zone.recompute": recomputeZone,
  "studio.zone.setCreateMethod": zoneSetCreateMethod,
  "studio.zone.setLevel": zoneSetLevel,
  "studio.zone.setOrigin": zoneSetOrigin,
  "studio.zone.unpublish": unpublishZone,
  "studio.zone.update": updateZone,
});

/**
 * overrideStudioHandler replaces one entry in a handler map, given the entry it replaces.
 *
 * The argument a consumer actually wants is the CURRENT handler, because the common override
 * is a wrapper rather than a replacement: log the dispatch, refuse it under a condition of
 * their own, then delegate. Reaching for `createStudioHandlers()["studio.itinerary.export"]`
 * to get it back would work and would also be the moment the override stops being safe: the
 * default may be a bare function or a definition carrying policy, and a wrapper written against
 * one form silently drops the other's `requiresConfirmation`.
 *
 * So the replace function is handed the entry as it stands and returns whichever form it wants,
 * and the policy question is answered once here instead of at every override site.
 *
 * @returns a new handler map; the one passed in is not edited, so overrides chain and the last
 *   one applied runs first.
 */
export const overrideStudioHandler = <TName extends StudioToolName>(
  handlers: StudioToolDefaults,
  name: TName,
  replace: (current: StudioToolDefaults[TName]) => NonNullable<StudioToolDefaults[TName]>,
): StudioToolDefaults => ({ ...handlers, [name]: replace(handlers[name]) });
