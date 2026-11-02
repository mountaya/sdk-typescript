import { useCallback, useMemo } from "react";

import { useLatestRef } from "@mountaya/elements-react";
import {
  lateBoundTools,
  registerStudioTools,
  type StudioHandlers,
  type StudioToolContext,
  type StudioToolInputs,
  type StudioToolOutputs,
  type ThrownRecognizer,
  type Tool,
  ToolBus,
} from "@mountaya/studio";
import { PLAYBOOK } from "@mountaya/studio/agent";
import { createStudioHandlers, STUDIO_HANDLER_RECOGNIZERS } from "@mountaya/studio/handlers";
import { RESERVED_PLUGIN_NAMESPACES } from "@mountaya/studio/plugins";

import { useStableMembers } from "../../headless/hooks/useStableMembers.js";

/** StudioTool is one tool of a studio bus, as the bus holds it. */
type StudioTool = Tool<StudioToolContext>;

/** StudioTools is the tool behind each verb of a studio bus, keyed by the verb's name. */
type StudioTools = Readonly<Record<string, StudioTool>>;

/**
 * studioTools builds the tool behind every verb a studio bus holds: the published handlers with
 * `handlers` spread over them, each filled from its contract as `registerStudioTools` fills it.
 *
 * A key of `handlers` replaces the published handler of the verb it names, and a key stated as
 * `undefined` leaves the verb with no tool, which a bus answers `unknown-tool`.
 *
 * The tools are registered on a bus of their own that nothing dispatches on, because registering
 * is what refuses a map: a map a host restates on a later render is then held to exactly what
 * the one it mounted with was held to.
 *
 * @throws MountayaElementsError when a key of `handlers` is no studio tool's name, and when an
 * entry states a confirmation policy that does not parse.
 */
const studioTools = (handlers: StudioHandlers<StudioToolContext> | undefined): StudioTools => {
  const registry = registerStudioTools(new ToolBus<StudioToolContext>(), {
    ...createStudioHandlers(),
    ...handlers,
  });

  // The cast `registerStudioTools` makes at the same boundary, for the reason stated there: a
  // registry types each handler by its own verb's input, and a bus holds them as one kind.
  return registry as StudioTools;
};

/**
 * useStudioToolBus builds the bus `MountayaStudioHost` dispatches through, once for the verbs it
 * holds, and keeps it across every render that states other handlers or other recognizers.
 *
 * A bus refuses a second registration of a name and never gives a studio verb back, so a handler
 * a host replaces has to be reached through the tool the bus already holds. Each registered tool
 * is therefore a view of the host's current entry, built by `lateBoundTools` of `@mountaya/studio`
 * and read when the bus reads it: a host that restates `handlers` on every render, as a closure
 * written inline does, changes what the next dispatch runs and builds nothing. The recognizers
 * are read the same way, when a throw is classified. A bus that followed the map's identity
 * would take every observer, every plugin's tools and every reader of the studio context with it
 * on each render of the host.
 *
 * The one statement that builds another bus is a change of the SET of verbs: a verb stated as
 * `undefined` is off the bus, and a verb that comes back is on a new one.
 *
 * @param handlers - The host's handlers, spread over the published ones. Read at dispatch.
 * @param recognizers - The host's recognizers, asked after the published two. Read at a throw.
 * @returns The bus, one object for as long as the set of verbs stands.
 * @throws MountayaElementsError during render when a key of `handlers` is no studio tool's
 * name, and when an entry states a confirmation policy that does not parse.
 */
export const useStudioToolBus = (
  handlers: StudioHandlers<StudioToolContext> | undefined,
  recognizers: readonly ThrownRecognizer[] | undefined,
): ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs> => {
  // The tool behind every verb, built again when the host states other handlers and read by the
  // bus through a ref, so the tools the bus holds are these whichever render built them.
  const statedHandlers = useStableMembers(handlers);
  const tools = useMemo(() => studioTools(statedHandlers), [statedHandlers]);
  const toolsRef = useLatestRef(tools);
  // The verbs by name, one array while the set stands: the one thing about the handlers a bus
  // holds by value. Read off the tools when they are built again, and held by its members, so
  // a map that states the same verbs with other handlers states the same names.
  const namedTools = useMemo(() => Object.keys(tools), [tools]);
  const toolNames = useStableMembers(namedTools);

  // The host's recognizers, asked as one recognizer that reads the list when a throw is
  // classified. A recognizer that throws leaves this one by the same throw, which the bus reads
  // as it reads any recognizer's: the asking ends and the status table classifies.
  const recognizersRef = useLatestRef(recognizers);
  const recognizeAsHost = useCallback<ThrownRecognizer>(
    (error) => {
      for (const recognize of recognizersRef.current ?? []) {
        const code = recognize(error);
        if (code !== undefined) {
          return code;
        }
      }

      return undefined;
    },
    [recognizersRef],
  );

  // The bus is built in a render, before that render commits and `toolsRef` holds its tools, so
  // the verbs it registers are seeded from this render's tools. A dispatch reads the ref.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the set of verbs; the tools are read once, as the seed
  return useMemo(() => {
    let seeding: typeof tools | null = tools;
    const created = new ToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>({
      playbook: PLAYBOOK,
      // The handlers' own two arms first, then the host's: the published ones classify a thrown
      // class this package raises, so neither can shadow an answer only the host knows.
      recognizers: [...STUDIO_HANDLER_RECOGNIZERS, recognizeAsHost],
      // The same segments a plugin id may not claim, which is what makes the pair a complete
      // answer: a plugin cannot register a name under one, and cannot take one back off the bus
      // either. A plugin's own verbs are prefixed with its own id, so its uninstall is untouched.
      reserved: RESERVED_PLUGIN_NAMESPACES,
    });
    created.registerAll(lateBoundTools(toolNames, () => seeding ?? toolsRef.current));
    seeding = null;

    return created;
  }, [recognizeAsHost, toolNames, toolsRef]);
};
