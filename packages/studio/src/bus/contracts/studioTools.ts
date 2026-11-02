import type { z } from "zod";

import { alertToolContracts } from "../../chrome/contracts/alert.js";
import { itineraryChromeToolContracts } from "../../chrome/contracts/itinerary.js";
import { mapChromeToolContracts } from "../../chrome/contracts/map.js";
import { overlayChromeToolContracts } from "../../chrome/contracts/overlay.js";
import { panelToolContracts } from "../../chrome/contracts/panel.js";
import { questionToolContracts } from "../../chrome/contracts/question.js";
import { selectionToolContracts } from "../../chrome/contracts/selection.js";
import { sidenavToolContracts } from "../../chrome/contracts/sidenav.js";
import { stateToolContracts } from "../../chrome/contracts/state.js";
import { tabsToolContracts } from "../../chrome/contracts/tabs.js";
import { collabToolContracts } from "../../collab/contracts/collab.js";
import { collectionToolContracts } from "../../collections/contracts/collection.js";
import { dataToolContracts } from "../../data/contracts/data.js";
import { itineraryDataToolContracts } from "../../data/contracts/itinerary.js";
import { editToolContracts } from "../../edit/contracts/edit.js";
import { itineraryEditToolContracts } from "../../edit/contracts/itinerary.js";
import { embedToolContracts } from "../../embed/contracts/embed.js";
import { itineraryToolContracts } from "../../itinerary/contracts/itinerary.js";
import { itineraryLayersToolContracts } from "../../layers/contracts/itinerary.js";
import { overlayToolContracts } from "../../layers/contracts/overlay.js";
import { contextMenuToolContracts } from "../../map/contracts/contextmenu.js";
import { geolocateToolContracts } from "../../map/contracts/geolocate.js";
import { mapToolContracts } from "../../map/contracts/map.js";
import { streetViewToolContracts } from "../../map/contracts/streetview.js";
import { terrainToolContracts } from "../../map/contracts/terrain.js";
import { overlaySearchToolContracts } from "../../search/contracts/overlay.js";
import { searchToolContracts } from "../../search/contracts/search.js";
import { itinerarySegmentsToolContracts } from "../../segments/contracts/itinerary.js";
import { segmentToolContracts } from "../../segments/contracts/segment.js";
import { shareToolContracts } from "../../share/contracts/share.js";
import { shareLinkToolContracts } from "../../share/contracts/shareLink.js";
import { videoToolContracts } from "../../video/contracts/video.js";
import { preferencesToolContracts } from "../../viewer/contracts/preferences.js";
import { itineraryWaypointsToolContracts } from "../../waypoints/contracts/itinerary.js";
import { collectionZonesToolContracts } from "../../zones/contracts/collection.js";
import { zoneToolContracts } from "../../zones/contracts/zone.js";

/**
 * What a studio tool IS, minus the part only a host can write.
 *
 * The components of `@mountaya/studio-react` dispatch tools by name, and a contract is what
 * tells a consumer each payload: what a rename takes, how long a name may be, which capability
 * gates a recolour. Composing a studio never means re-deriving the schemas from the components
 * that consume them.
 *
 * A contract is what a HOST cannot decide: the input a tool accepts, the data it answers, the
 * capability it is gated on, and what it does.
 *
 * **A contract states `output` beside `input`**: the Zod schema of the `data` its tool answers.
 * The type of that data is inferred from the schema and written nowhere else, so the handler's
 * return, what a dispatch answers and what a reader reads are one statement:
 * {@link StudioToolOutputs} is derived from it. A verb that answers no data states
 * `toolNoDataSchema`, and a contract with no `output` answers `data` as `unknown`. The schema is
 * transform-free, because the bus parses no answer: what a handler returns is what a reader
 * reads.
 *
 * **Every capability here is a `studioCapabilitySchema` name**, and each states the gate the
 * verb ACTUALLY has rather than a conservative floor. That vocabulary is the studio's own model
 * (a product's, finite, unlike the open {@link ToolCapability} a tool bus reads), so a display
 * verb that an anonymous iframe visitor may drive says `embedding` here, and a consumer granting
 * `embedding` gets it. A conservative `authenticated` here, with each host restating the real
 * answer beside each spread, would be a published contract that understates every verb an embed
 * may drive, and a consumer reading it would gate their embed on a session it does not have.
 *
 * The handler is what a host writes, because a handler is where the host's own model lives:
 * its persistence, its cache, its locks. That split is the whole design, and
 * {@link studioRegistry} is what makes it ergonomic: a consumer supplies handlers and nothing
 * else.
 *
 * One record rather than a named export per tool, deliberately. The key IS the tool name (the
 * same property `defineRegistry` pins), so a reader looking up a tool searches for the string
 * they already have, and a coverage ledger of the root barrel keys one record rather than an
 * entry per tool.
 *
 * Each entry keeps the Zod type of the module that declares it, which is what lets
 * {@link studioRegistry} infer a handler's parameter from the schema beside it rather than
 * widening every handler to `unknown`.
 *
 * A tool's name is its wire identifier, not a label. Mountaya's agent service routes on it, and
 * so do the `PLAYBOOK` and the surfaces `@mountaya/studio/agent` publishes, which are generated
 * from that service's descriptions. Some names spell the chrome they first drove
 * (`studio.sidenav.back`, `studio.panel.toggle`, `studio.itinerary.profile.sheet.set`); renaming
 * one is a coordinated change that starts on the agent service, never an edit to this record
 * alone.
 */
export const studioToolContracts = {
  // In the order of the namespaces, and within one in the order of the topics that state it.
  ...alertToolContracts,
  ...collabToolContracts,
  ...collectionToolContracts,
  ...collectionZonesToolContracts,
  ...contextMenuToolContracts,
  ...dataToolContracts,
  ...editToolContracts,
  ...embedToolContracts,
  ...geolocateToolContracts,
  ...itineraryChromeToolContracts,
  ...itineraryDataToolContracts,
  ...itineraryEditToolContracts,
  ...itineraryToolContracts,
  ...itineraryLayersToolContracts,
  ...itinerarySegmentsToolContracts,
  ...itineraryWaypointsToolContracts,
  ...mapChromeToolContracts,
  ...mapToolContracts,
  ...overlayChromeToolContracts,
  ...overlayToolContracts,
  ...overlaySearchToolContracts,
  ...panelToolContracts,
  ...preferencesToolContracts,
  ...questionToolContracts,
  ...searchToolContracts,
  ...segmentToolContracts,
  ...selectionToolContracts,
  ...shareToolContracts,
  ...shareLinkToolContracts,
  ...sidenavToolContracts,
  ...stateToolContracts,
  ...streetViewToolContracts,
  ...tabsToolContracts,
  ...terrainToolContracts,
  ...videoToolContracts,
  ...zoneToolContracts,
} as const;

/**
 * StudioToolName is every tool name a contract exists for.
 */
export type StudioToolName = keyof typeof studioToolContracts;

/**
 * StudioToolInputs maps each tool name to the input a caller SENDS: the pre-parse shape.
 *
 * `z.input`, not `z.infer`, and the difference is the whole usefulness of the type. Dispatch
 * validates the raw side of the schema, so a field carrying a Zod default is optional to the
 * caller and present to the handler. Mapping the parsed shape here would demand
 * `isPrivate: true` at every `studio.itinerary.create` call site for a field whose default is
 * exactly that. A handler's own parameter is inferred from its schema by `Tool`, so nothing
 * needs the parsed map.
 *
 * Merge it into `ToolDispatchRegistry` to turn `bus.dispatch(ctx, name, payload)` into a
 * checked call rather than an `unknown` payload, with {@link StudioToolOutputs} beside it for
 * the answer:
 *
 * ```ts
 * declare module "@mountaya/studio" {
 *   interface ToolDispatchRegistry extends StudioToolInputs {}
 *   interface ToolOutputRegistry extends StudioToolOutputs {}
 * }
 * ```
 *
 * A declaration in a consumer's own tree rather than an augmentation shipped from here, because
 * an augmentation is global: a package that declared it would type-check every importer's
 * dispatch against the studio's tools whether or not they mounted a studio, with no way to
 * decline. It is the host's registry, so the host declares it.
 *
 * Derived rather than declared, so a schema change is a compile error at every call site
 * instead of a runtime parse failure at one of them.
 */
export type StudioToolInputs = {
  [K in StudioToolName]: z.input<(typeof studioToolContracts)[K]["input"]>;
};

/**
 * ToolOutputSchemaOf is the Zod schema a contract states as its `output`, and the open
 * `z.ZodTypeAny` for a contract that states none.
 *
 * The open schema is what a bare `Tool` carries, so a tool built from a contract with no `output`
 * is typed exactly as a tool nobody stated an output for.
 */
export type ToolOutputSchemaOf<TContract> = TContract extends {
  readonly output: infer TOutput extends z.ZodTypeAny;
}
  ? TOutput
  : z.ZodTypeAny;

/**
 * ToolOutputOf is the `data` a contract's tool answers: what its `output` schema infers, and
 * `unknown` for a contract that states none.
 *
 * It is the one place the type of a verb's data is read off its schema. The handler's return,
 * the dispatch's answer and {@link StudioToolOutputs} all name it, so none of them can state the
 * data on its own.
 */
export type ToolOutputOf<TContract> = z.infer<ToolOutputSchemaOf<TContract>>;

/**
 * ToolOutputsOf maps each name of a contract table to the `data` its contract's tool answers.
 *
 * Generic over the table, so the rule is one a suite holds against a table of its own.
 */
export type ToolOutputsOf<TContracts> = {
  [K in keyof TContracts]: ToolOutputOf<TContracts[K]>;
};

/**
 * StudioToolOutputs maps each tool name to the `data` its answer holds: what its contract's
 * `output` infers, and `unknown` for a contract that states none.
 *
 * It is the answer's half of {@link StudioToolInputs}, derived the same way and merged the same
 * way, into `ToolOutputRegistry`. With it a dispatch answers the verb's own data, and a reader
 * takes a member after `ok` with no narrowing of its own:
 *
 * ```ts
 * declare const bus: ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>;
 * declare const ctx: StudioToolContext;
 *
 * const result = await bus.dispatch(ctx, "studio.state.get", {});
 * if (result.ok) {
 *   console.log(result.summary, result.data);
 * }
 * ```
 *
 * A host that merges the inputs alone compiles as it is and reads every `data` as `unknown`.
 * One that names `StudioToolInputs` as a type argument names this beside it:
 * `new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>()`.
 *
 * Derived rather than declared, so a handler whose data leaves its contract's `output` is a
 * compile error where the handler is written, and a reader of a member the schema dropped is
 * one where it is read.
 */
export type StudioToolOutputs = ToolOutputsOf<typeof studioToolContracts>;
