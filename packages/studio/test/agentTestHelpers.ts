/**
 * The fixtures the agent suites are built over.
 *
 * They differ from the fixtures `@mountaya/studio/testing` publishes (`src/testing/studio.ts`)
 * in one thing that matters: a bus built for the agent carries the PLAYBOOK. The manifest a run
 * offers the model is rendered off it (the description each tool is advertised with, the
 * recovery each failure is answered with), so a bus without one describes every tool by its
 * inline string and the suites would be asserting against a manifest no run ever sees.
 *
 * They live under `test/`, outside `src`, so they are outside `files`, every entry point and the
 * walk `boundary.test.ts` makes of the shipped source: nothing a consumer imports can pull one in.
 */

import { PLAYBOOK } from "../src/agent/rules/playbook.gen.js";
import type { StudioToolOutputs } from "../src/bus/contracts/studioTools.js";
import type { ToolBus } from "../src/bus/rules/bus.js";
import { STUDIO_HANDLER_RECOGNIZERS } from "../src/bus/rules/handlerErrors.js";
import { registerStudioTools } from "../src/bus/rules/studioRegistry.js";
import { createStudioHandlers } from "../src/handlers/index.js";
import { createCheckedToolBus } from "../src/testing/checkedBus.js";
import type { StudioToolContext } from "../src/viewer/rules/context.js";

/**
 * AgentBus is the loose studio bus the agent's own suites dispatch through: any name and any
 * input in, and each studio verb's own data out.
 */
export type AgentBus = ToolBus<StudioToolContext, Record<string, unknown>, StudioToolOutputs>;

/**
 * agentToolBus builds an EMPTY bus carrying the playbook and the recognizers.
 *
 * Empty is the point for most of these suites: a run's loop is asserted by registering the two
 * or three verbs the case needs, so a call to a fourth answers `unknown-tool`, which is how a
 * suite proves the session reported a missing tool rather than a neighbour's registration
 * carrying it.
 *
 * It is the checking bus the published fixtures build, with the playbook added: an `ok` answer
 * outside the `output` schema its tool states rejects the dispatch, so a handler an agent suite
 * drives is held to its contract here as it is everywhere else.
 */
export const agentToolBus = (): AgentBus =>
  createCheckedToolBus<StudioToolContext, Record<string, unknown>, StudioToolOutputs>({
    playbook: PLAYBOOK,
    recognizers: STUDIO_HANDLER_RECOGNIZERS,
  });

/**
 * loadedAgentToolBus is the same bus with every published tool registered, for the suites that
 * reason about the WHOLE tool set: the router's surface tables, the edit-lock sweep.
 */
export const loadedAgentToolBus = (): AgentBus => {
  const bus = agentToolBus();
  registerStudioTools(bus, createStudioHandlers());

  return bus;
};
