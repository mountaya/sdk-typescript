/**
 * `@mountaya/studio/handlers` is the map studio's behaviour: one handler per published
 * tool name, written against the {@link StudioToolContext} every dispatch carries.
 *
 * An OPT-IN entry, separate from the root `@mountaya/studio`, because the two answer different
 * questions. The root is the RULES (the contracts, the schemas, the stores, the geometry and the
 * bus), and a consumer who drives their own product against them takes it and writes their own
 * verbs. This entry is the answer Mountaya's own studio gives, which is a much larger graph
 * (the REST adapter, the routing engines, the video camera plan) and a much stronger opinion.
 * A surface that renders an elevation profile should pay for neither.
 *
 * The seam between them is {@link createStudioHandlers}: it returns a plain map, so a host
 * takes the defaults and replaces one verb rather than forking them, and
 * {@link createStudioToolBus} builds the studio's bus around that map in one call.
 */

export { STUDIO_HANDLER_RECOGNIZERS } from "../bus/rules/handlerErrors.js";
export {
  createStudioHandlers,
  overrideStudioHandler,
  type StudioToolDefaults,
} from "../bus/rules/handlerRegistry.js";
export { createStudioToolBus, type StudioToolBusOptions } from "../bus/rules/studioToolBus.js";
/**
 * The composition surfaces beside the handlers: a host assembling the studio drives these
 * directly rather than through a dispatch, because each answers a question that arises OUTSIDE
 * one: what a lock refusal reads as, how a surface takes and gives back a peer lock outside a
 * dispatch, how many co-pilot tabs may be open, which id the search pseudo-tab
 * holds, and which camera verbs an in-wizard director is scoped to.
 */
export { MAX_OPEN_COPILOT_TABS } from "../chrome/handlers/tabs.js";
export { SEARCH_TAB_ID } from "../chrome/rules/tabs.js";
/**
 * `hasErrorCode` publishes beside the recognizers because a host that supplies one needs it.
 *
 * A recognizer answers "is this thrown value my domain error", and the only honest way to ask
 * that of an API failure is to read the CODE off its envelope: `instanceof` asks which
 * constructor built the value, which a peer resolving twice makes false for a shape the product
 * must still recognise. Without it a host would re-implement this reader, envelope interface and
 * all, for each recognizer it writes.
 */
export { hasErrorCode } from "../data/rules/restErrors.js";
export {
  acquireCollabLock,
  COLLAB_LOCKED_PREFIX,
  isEditInProgressError,
  maybeResetCopilotOnSwitch,
  releaseCollabEntity,
  teardownActiveEditSession,
} from "../edit/handlers/editLock.js";
/**
 * `readShareLink` is the studio's read of a share link, the `read` a `ShareLinkEngine` takes: a
 * share surface reads the link when it opens and creates one only when its reader asks, so the
 * read sits beside the verbs that write the link rather than among them.
 */
export { readShareLink } from "../share/handlers/shareLink.js";
export {
  createVideoDirectorBus,
  type VideoDirectorToolBus,
  type VideoDirectorToolInputs,
  type VideoDirectorToolOutputs,
} from "../video/handlers/videoDirector.js";
export {
  poiCategoryWaypointStyle,
  type WaypointSeedStyle,
} from "../waypoints/handlers/poiWaypointStyle.js";
