/**
 * What a consumer compiling with `exactOptionalPropertyTypes` writes against `@mountaya/studio`.
 *
 * Nothing here runs. `scripts/check/source/optional-members.test.mjs` compiles this module with the
 * flag on, against source, and it must report nothing. Each `undefined` below stands for a value a
 * caller forwards without knowing whether it holds one.
 *
 * `oxc.config.mjs` excuses it from the undeclared-dependency rule, as a consumer's module with no
 * manifest of its own. The workspace links every `@mountaya/*` package at the root, as it does
 * for the suites beside this directory, which the rule's override for tests covers by name.
 */

import type {
  PublishableKeySeam,
  StudioVideoOpenInput,
  Tool,
  ToolBusContext,
  ToolBusObserveOverrides,
  ToolFailure,
  ToolResult,
} from "@mountaya/studio";
import type { StudioFile } from "@mountaya/studio/seams";

/** A seam a host answers from routes it may not have. */
export const keys: PublishableKeySeam = {
  createKeyHref: undefined,
  keys: [],
  sessionTokenHref: undefined,
};

/** A file handed to the save seam, its content type forwarded from a response that sent none. */
export const file = (bytes: ArrayBuffer): StudioFile => ({ bytes, contentType: undefined });

/** A tool input whose optional field is forwarded: the shape a schema infers. */
export const open: StudioVideoOpenInput = { itineraryId: "itinerary", segmentId: undefined };

/**
 * A refusal a host's own handler returns, by the name the studio's signatures give it. The
 * import resolves only while `ToolFailure` is published from the root.
 */
export const refusal: ToolFailure = {
  code: undefined,
  detail: undefined,
  error: "the host refused",
  ok: false,
};

/** A host that forwards an observe it may not hold. */
export const observation: ToolBusObserveOverrides = { observe: undefined };

/** A tool of the host's own, its `output` forwarded from a definition that may state none. */
export const unstated = (tool: Tool<ToolBusContext>): Tool<ToolBusContext> => ({
  ...tool,
  output: undefined,
});

/** The answer of a verb that holds no data, its `data` written as the absence it is. */
export const cleared: ToolResult<undefined> = { data: undefined, ok: true, summary: "cleared" };

/** An answer whose data holds an optional member, forwarded from a value that may be absent. */
export const measured: ToolResult<{ meters: number; note?: string | undefined }> = {
  data: { meters: 1200, note: undefined },
  ok: true,
  summary: "measured",
};
