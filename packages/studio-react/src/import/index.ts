/**
 * `@mountaya/studio-react/import`: bringing an itinerary in from somewhere else.
 *
 * A track file dropped from a watch export or another platform is previewed against the trail
 * network under the activity the reader picked, and becomes a draft the studio's editing
 * surfaces take over. The format is read off the file itself. This entry is that flow's markup:
 * the dropzone, the preview legend and the primer beside them.
 *
 * **It is separate because importing is a thing a studio does once.** A consumer whose users
 * author from scratch carries none of it, and the dropzone alone brings a file-picker
 * dependency. Importing this entry is the decision to offer an import.
 *
 * What an import IS lives in `@mountaya/studio`: which files are accepted, which format a
 * dropped extension routes to, the size ceiling, the candidate and draft shapes, and the
 * staging handlers behind them. This entry renders them.
 */

export {
  DraftEntityList,
  type DraftEntityListProps,
  type DraftEntityListStrings,
} from "./components/DraftEntityList.js";
export { ImportItineraryContent } from "./components/ImportItineraryContent.js";
export { ImportPreviewLegend } from "./components/ImportPreviewLegend.js";
export { ImportRoutingGuideLink } from "./components/ImportPrimer.js";
export {
  type ImportRoutingGuideControls,
  ImportRoutingGuideProvider,
  type ImportRoutingGuideProviderProps,
  useImportRoutingGuide,
} from "./providers/ImportRoutingGuideProvider.js";
export type { ImportRoutingGuidePictures } from "./rules/routingGuidePictures.js";
