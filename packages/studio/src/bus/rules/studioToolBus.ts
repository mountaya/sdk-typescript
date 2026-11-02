import { RESERVED_PLUGIN_NAMESPACES } from "../../plugins/contracts/ids.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioToolInputs, StudioToolOutputs } from "../contracts/studioTools.js";
import { ToolBus, type ToolBusOptions } from "./bus.js";
import type { ThrownRecognizer } from "./errors.js";
import { STUDIO_HANDLER_RECOGNIZERS } from "./handlerErrors.js";
import { createStudioHandlers, type StudioToolDefaults } from "./handlerRegistry.js";
import { registerStudioTools } from "./studioRegistry.js";

/**
 * StudioToolBusOptions are what a host states about the studio's bus, each one optional.
 */
export interface StudioToolBusOptions {
  /**
   * The handler map the bus registers. Spread {@link createStudioHandlers} and replace an entry
   * to change one verb; a map that leaves a verb out leaves it unregistered.
   *
   * @default createStudioHandlers()
   */
  readonly handlers?: StudioToolDefaults | undefined;
  /**
   * The model-facing catalogue a manifest describes each tool by. A host that runs a model
   * passes `PLAYBOOK` of `@mountaya/studio/agent`; with none, each tool keeps its contract's
   * description and is read as one that may mutate.
   */
  readonly playbook?: ToolBusOptions["playbook"];
  /**
   * The host's own throw classifiers, asked after the studio's own
   * ({@link STUDIO_HANDLER_RECOGNIZERS}), so a host's answer never shadows a throw the studio
   * classifies.
   */
  readonly recognizers?: readonly ThrownRecognizer[] | undefined;
  /**
   * The host's own vendor segments, reserved beside the studio's
   * ({@link RESERVED_PLUGIN_NAMESPACES}), so `unregister` keeps a tool under one of them too.
   * The studio's are reserved whatever this holds.
   */
  readonly reserved?: readonly string[] | undefined;
}

/**
 * createStudioToolBus builds the studio's bus in one call: typed by every studio verb's input
 * and answer, holding the studio's recognizers and its reserved namespaces, and registered with
 * the default handlers or the map given.
 *
 * The reserved namespaces ({@link RESERVED_PLUGIN_NAMESPACES}, and a host's own beside them) are
 * what keep a studio verb on the bus: `unregister("studio.…")` answers false, so a plugin cannot
 * take one off.
 *
 * @param options - The handler map, the playbook, the host's recognizers and its reserved
 *   namespaces; all optional.
 * @returns A bus whose `dispatch` takes a studio verb by name and answers that verb's own data.
 *
 * @example
 * ```ts
 * declare const context: StudioToolContext;
 *
 * const bus = createStudioToolBus();
 * const result = await bus.dispatch(context, "studio.alert.dismiss", {});
 * ```
 */
export const createStudioToolBus = (
  options: StudioToolBusOptions = {},
): ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs> => {
  const bus = new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>({
    playbook: options.playbook,
    recognizers: [...STUDIO_HANDLER_RECOGNIZERS, ...(options.recognizers ?? [])],
    reserved: [...RESERVED_PLUGIN_NAMESPACES, ...(options.reserved ?? [])],
  });
  registerStudioTools(bus, options.handlers ?? createStudioHandlers());

  return bus;
};
