import * as z from "zod";

import {
  RESERVED_PLUGIN_NAMESPACES,
  studioContributionIdPattern,
  studioPluginIdPattern,
} from "../contracts/ids.js";
import type { StudioPlugin } from "../contracts/plugin.js";
import { studioPluginSlotSchema } from "../contracts/slots.js";
import { isStudioPluginToolName, studioPluginToolPrefix } from "./ids.js";

/**
 * studioPluginDefectCodeSchema is every way a plugin declaration can be refused, closed.
 *
 * CODES rather than sentences, for the reason every other vocabulary in this package is one:
 * this package renders nothing and translates nothing, so a defect carrying an English string
 * would put English in a host's French settings screen. A host that surfaces install failures
 * maps these to their own copy; a host that only logs them reads the code.
 *
 * What each one means:
 *
 * - `contribution_empty`: neither `label` + `run` nor `view`, so there is nothing to draw. A
 *   `view` of `null` and a `label` of `""` count as absent: both draw nothing, which is the thing
 *   being refused rather than a spelling of it.
 * - `contribution_id_duplicate`: two contributions in ONE plugin share an id.
 * - `contribution_id_invalid`: the id is not {@link studioContributionIdPattern}.
 * - `plugin_id_invalid`: the id is not {@link studioPluginIdPattern}; usually a missing
 *   vendor segment.
 * - `plugin_id_reserved`: the vendor segment is one of {@link RESERVED_PLUGIN_NAMESPACES}.
 * - `plugin_id_taken`: a plugin with this id is already installed.
 * - `slot_unknown`: the slot names no region this studio has.
 * - `tool_key_mismatch`: the record key is not the tool's own `name`, which would make the
 *   declaration read one way and register another.
 * - `tool_name_empty`: the tool name is the plugin's prefix and nothing more, so the tool has no
 *   name of its own. The name carries the id, which is why this is a code of its own and no case
 *   of `tool_name_not_namespaced`.
 * - `tool_name_not_namespaced`: the tool name is not prefixed with the plugin's id.
 * - `tool_name_taken`: the bus already holds this name, the studio's own verbs included.
 */
export const studioPluginDefectCodeSchema = z.enum([
  "contribution_empty",
  "contribution_id_duplicate",
  "contribution_id_invalid",
  "plugin_id_invalid",
  "plugin_id_reserved",
  "plugin_id_taken",
  "slot_unknown",
  "tool_key_mismatch",
  "tool_name_empty",
  "tool_name_not_namespaced",
  "tool_name_taken",
]);

/** One way a plugin declaration is refused, derived from {@link studioPluginDefectCodeSchema}. */
export type StudioPluginDefectCode = z.infer<typeof studioPluginDefectCodeSchema>;

/**
 * StudioPluginDefect is one refusal: what was wrong, whose plugin it was, and which part of it.
 *
 * `subject` is the contribution id, tool name or slot the code is about, and it is absent for
 * the three codes that are about the plugin id itself, where `pluginId` already names the
 * subject and repeating it would read as two different things being wrong.
 */
export interface StudioPluginDefect {
  readonly code: StudioPluginDefectCode;
  readonly pluginId: string;
  readonly subject?: string | undefined;
}

/**
 * StudioPluginValidationScope is what the rest of the world already holds, passed IN.
 *
 * Passed and never read, which keeps the validation pure and portable: `plugin_id_taken` and
 * `tool_name_taken` are about collisions, and a collision is a question about a live registry and
 * a live bus, neither of which a rule may reach for. A port reimplements the validation against
 * its own two sets and gets the same answers.
 */
export interface StudioPluginValidationScope {
  /** The plugin ids already installed. */
  readonly installed: ReadonlySet<string>;
  /** Every tool name already on the bus, the studio's own verbs included. */
  readonly tools: ReadonlySet<string>;
}

/** Whether a value a wire may have shaped holds members to read. */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

/**
 * Prints a value as the subject of a defect, whatever it is: a string as written, and anything
 * else as text. A value that cannot be converted prints as its type, so a subject never throws.
 */
const printed = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }

  try {
    return String(value);
  } catch {
    return typeof value;
  }
};

/**
 * validateStudioPlugin returns every defect in a declaration, or an empty list.
 *
 * **Every defect, never the first.** An install is refused as a whole, so stopping early would
 * teach an author one fix per attempt: three malformed contribution ids costing three
 * reinstalls to discover. The list is the report.
 *
 * It reports rather than throws for the same reason: the caller decides what a refusal IS. The
 * registry's `install` throws a {@link StudioPluginError} carrying this list, because an install
 * a host asked for and did not get has to be loud; a host validating a plugin they are about to
 * offer in a settings screen wants the list and no exception.
 *
 * It is total over what a wire can hold. A manifest read from storage has no type behind it, so
 * every member is read as it stands: an id that is no string is `plugin_id_invalid` under an
 * empty `pluginId`, a contribution whose label is no text or whose `run` is no function has
 * nothing to draw, contributions that are no list are read as one malformed contribution, and a
 * tool that holds no name is a `tool_key_mismatch` under its key, as tools that are no record
 * are one under what stands there.
 *
 * @param plugin - The declaration to judge, typed or read off a wire.
 * @param scope - The plugin ids and tool names already taken, for the collision codes.
 * @returns Every defect found, in declaration order; empty for a declaration that installs.
 */
export const validateStudioPlugin = <TView>(
  plugin: StudioPlugin<TView>,
  scope: StudioPluginValidationScope,
): readonly StudioPluginDefect[] => {
  // The declaration as a wire may have shaped it. Every member below is narrowed where it is
  // read, which is what makes the validation total: the type is a promise a manifest never made.
  const declaration: unknown = plugin;
  const members = isRecord(declaration) ? declaration : {};
  const defects: StudioPluginDefect[] = [];
  const pluginId = typeof members.id === "string" ? members.id : "";
  const defect = (code: StudioPluginDefectCode, subject?: string): void => {
    defects.push(subject === undefined ? { code, pluginId } : { code, pluginId, subject });
  };

  if (!studioPluginIdPattern.test(pluginId)) {
    defect("plugin_id_invalid");
  }

  // The vendor segment alone. A reserved word LATER in the id (`acme.studio.risk`) is a
  // vendor's own business: nothing this package publishes can collide with it, because the
  // collision rules are all about what an id STARTS with.
  // `some` rather than `includes`, because the list is `as const`: its element type is the union
  // of the two literals, which is what lets a port derive the vocabulary from it, and which makes
  // `includes(someString)` a type error rather than the question being asked.
  const vendor = pluginId.split(".")[0];
  if (RESERVED_PLUGIN_NAMESPACES.some((reserved) => reserved === vendor)) {
    defect("plugin_id_reserved");
  }

  if (scope.installed.has(pluginId)) {
    defect("plugin_id_taken");
  }

  const seen = new Set<string>();

  // A value that is no list is read as the one malformed contribution it is, so it is reported
  // here and never met as a list by the install that follows.
  const declared = members.contributions ?? [];
  const contributions: readonly unknown[] = Array.isArray(declared) ? declared : [declared];

  for (const entry of contributions) {
    const contribution = isRecord(entry) ? entry : {};
    const subject = printed(contribution.id);

    if (!studioPluginSlotSchema.safeParse(contribution.slot).success) {
      defect("slot_unknown", printed(contribution.slot));
    }

    // A string, held to the pattern. An absent id would otherwise be read as the word
    // `undefined`, which fits the grammar.
    if (typeof contribution.id !== "string" || !studioContributionIdPattern.test(contribution.id)) {
      defect("contribution_id_invalid", subject);
    } else if (seen.has(contribution.id)) {
      // Only for an id that is otherwise well-formed. A plugin with two contributions both
      // called `Send To Strava` has one problem, not two, and reporting the duplicate as well
      // would name the same typo twice.
      defect("contribution_id_duplicate", subject);
    }

    // The id itself and never its printed form: a contribution named `undefined` is unique
    // beside one that holds no id.
    if (typeof contribution.id === "string") {
      seen.add(contribution.id);
    }

    // A view wins outright: it draws itself, so it owes neither a label nor a verb. Otherwise
    // BOTH halves of the action form are required: a label with no `run` is a menu item that
    // does nothing, and a `run` with no label is a verb with no way to reach it.
    //
    // NULLISH on the view rather than `=== undefined`, and a label that is more than whitespace.
    // Both are the same defect this code exists for arriving through the binding's own view type:
    // `null` is a perfectly good `ReactNode`, so `{ id, slot, view: null }` would otherwise
    // validate and then draw nothing, and `label: ""` would draw an empty row. An install that
    // silently does nothing is the outcome, which is exactly what is being refused.
    //
    // A label that is no text and a `run` that is no function are the same absence.
    const hasView = contribution.view !== undefined && contribution.view !== null;
    const hasAction =
      typeof contribution.label === "string" &&
      contribution.label.trim() !== "" &&
      typeof contribution.run === "function";

    if (!hasView && !hasAction) {
      defect("contribution_empty", subject);
    }
  }

  // Tools that are no record are one malformed tool, reported under what stands there, so the
  // install that follows never meets a value it would read as a list of tools.
  if (members.tools !== undefined && members.tools !== null && !isRecord(members.tools)) {
    defect("tool_key_mismatch", printed(members.tools));
  }

  for (const [key, tool] of Object.entries(isRecord(members.tools) ? members.tools : {})) {
    const name = isRecord(tool) ? tool.name : undefined;

    // A tool that holds no name has one problem, the first one below, and nothing after it has
    // a name to judge.
    if (typeof name !== "string") {
      defect("tool_key_mismatch", key);
      continue;
    }

    if (key !== name) {
      defect("tool_key_mismatch", key);
    }

    if (!isStudioPluginToolName(pluginId, name)) {
      defect("tool_name_not_namespaced", name);
    } else if (name === studioPluginToolPrefix(pluginId)) {
      // The prefix rule reads the id and its dot and nothing after them, so a name that ends at
      // the dot passes it. Such a name is the namespace itself and names no tool in it.
      defect("tool_name_empty", name);
    }

    if (scope.tools.has(name)) {
      defect("tool_name_taken", name);
    }
  }

  return defects;
};
