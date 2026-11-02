import {
  type EditFamily,
  type EditKeyStroke,
  editHijacksNativeShortcut,
  editKeyIntent,
  editToolName,
  type StudioToolOutputs,
  selectAgentHandoffArmed,
  type ToolBusDispatch,
  type ToolResult,
} from "@mountaya/studio";

import type { StudioMapContext } from "../hooks/useStudioMapEditSeams.js";
import { keyTakenNearer } from "./nearerEscape.js";

/**
 * The window listener the editing keymap is registered as.
 *
 * The keymap ITSELF is not here. Which key means commit, which means cancel, which tool name a
 * family dispatches, and which strokes a focused text input legitimately owns are all
 * `@mountaya/studio`'s `edit/rules/editKeyboard.ts`: they are the studio's rules, a port
 * reimplements every one, and reading them out of a React hook is how a port misses one. What
 * stays is the DOM: reading `document.activeElement`, calling `preventDefault`, shaping a
 * `KeyboardEvent` into the three fields the decision reads.
 */

/**
 * strokeOf reduces a DOM keyboard event to the stroke the keymap reads.
 *
 * Cmd and Ctrl collapse to one `meta` here rather than in every branch: the studio treats them
 * as one modifier, so the platform difference is resolved once, at the edge that knows about
 * platforms.
 *
 * `code` is the physical key, handed on as the event states it. The keymap reads it for a
 * chord whose character is no Latin letter, so undo, redo and save bind on a layout of another
 * script, and never over a Latin character the layout printed.
 */
const strokeOf = (event: KeyboardEvent): EditKeyStroke => ({
  code: event.code,
  key: event.key,
  meta: event.metaKey || event.ctrlKey,
  shift: event.shiftKey,
});

/**
 * BuildEditKeydownHandlerOptions wires a keydown handler to a specific
 * authoring family. `bus` and `ctx` are the dispatch seam (an interactive
 * key press dispatches the matching tool the same way a sidebar Save / Cancel
 * click does); `buildCommitInput` is the per-family closure that reads the
 * latest draft and shapes it into the editCommit tool input: segment edits
 * read vias off the map, waypoint edits package up the session's persistence
 * args.
 *
 * `onCommitResult` receives the commit's structured result so the surface can
 * report a refusal. It is the seam that keeps Enter and the sidebar's Save
 * indistinguishable: the click path reports a failed commit onto the map alert, and
 * without this the key path would silently swallow the same refusal. Optional: a
 * family with no failure copy of its own supplies none and the press stays silent.
 * A commit that landed and left its session open is an `ok` result the reporter is handed
 * too, and reads with {@link editCommitKept}: from the keyboard an edit that stays on screen
 * after Enter is indistinguishable from the key not having registered.
 * The other keys take no reporter: cancel, undo, and redo are local store
 * operations that cannot be refused by the server.
 *
 * The handler dispatches through `dispatchUnsafe` because the tool name is built
 * from the family at key time, so it is a runtime string rather than a literal the
 * typed `dispatch` could check; the same applies to `buildCommitInput`'s per-family
 * `unknown` payload. The bus still runs full Zod validation on the resolved name + input:
 * `dispatchUnsafe` relaxes only the compile-time name/input check, not the runtime gate.
 */
interface BuildEditKeydownHandlerOptions {
  bus: Pick<ToolBusDispatch<StudioMapContext>, "dispatchUnsafe">;
  buildCommitInput: () => unknown;
  ctx: StudioMapContext;
  family: EditFamily;
  onCommitResult?: ((result: ToolResult) => void) | undefined;
}

/**
 * EditCommitData is what the segment's and the waypoint's `editCommit` answer, named by the
 * segment's: whether the session the commit was sent for is closed once the write lands.
 */
type EditCommitData = StudioToolOutputs["studio.itinerary.segment.editCommit"];

/** statesClosed reads whether the `data` of an answer states `closed`, as an `editCommit` does. */
const statesClosed = (data: unknown): data is EditCommitData =>
  typeof data === "object" && data !== null && "closed" in data && typeof data.closed === "boolean";

/**
 * editCommitKept reads whether a commit that landed left its edit session open: its answer
 * states `closed: false`.
 *
 * The segment's and the waypoint's `editCommit` answer so when the draft changed while the write
 * was out: what was sent is saved, the session holds a change the write does not, and a commit
 * sent again saves it. A refused commit is not kept in this sense, since its refusal says why
 * the session stays. An answer that states no `closed` reads false: the zone's commit leaves its
 * session armed by design and states none.
 *
 * The keymap dispatches the commit through `dispatchUnsafe`, whose answer holds `data` as the
 * bus's plain result does, so the member is read here against the type the studio's contract
 * gives it.
 *
 * @param result The answer of the commit the keymap dispatched.
 */
export const editCommitKept = (result: ToolResult): boolean =>
  result.ok && statesClosed(result.data) && !result.data.closed;

/**
 * shouldIgnoreEditingKey decides whether a keydown should bypass the editing
 * keymap so the focused text input receives the native shortcut instead. It fires when the
 * activeElement is an editable target (an input, a textarea, or any element with
 * contenteditable) AND the stroke is one `editHijacksNativeShortcut` names.
 *
 * The DOM half of a two-part question. Which STROKES conflict is the studio's rule; whether
 * one of them currently has a text field under it is this package's, because the answer is
 * `document.activeElement` and nothing else.
 */
export const shouldIgnoreEditingKey = (event: KeyboardEvent): boolean => {
  const target = document.activeElement;
  if (!target) {
    return false;
  }

  const isEditable =
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable);

  if (!isEditable) {
    return false;
  }

  return editHijacksNativeShortcut(strokeOf(event));
};

/**
 * buildEditKeydownHandler returns the keydown listener every editing hook
 * registers at the window. Each bound stroke preventDefaults so a Cmd/Ctrl+S press does not
 * raise the browser save dialog and a Cmd/Ctrl+Z does not trigger the page undo. The
 * text-input guard runs first: see `shouldIgnoreEditingKey`.
 *
 * The keymap is inert while the co-pilot drives the workspace, with one carve-out.
 * The agent arms the SAME interactive edit session a human uses, so through a
 * multi-second LLM pause the session sits open with `agentDriving` true, and a stray
 * Esc/Cmd-Z/Enter from the human during that pause would tear down or mutate the
 * agent's in-flight edit: the race the granular row/nav locks do not cover. The
 * carve-out is the session the run HANDED OVER (editPropose arms a draft for the user
 * to adjust while the run continues): there the keys are the user's, and Escape is the
 * only way to abandon that draft. The guard reads the run-state mirror off the ui store
 * at key time (no re-binding), and the agent's own edits flow through the bus/store
 * rather than this window keydown, so gating it leaves the agent's path untouched.
 *
 * Escape cancels the armed edit, with one exception: the zone family's, while a saved zone is
 * bound to the panel. A reshape of a saved zone is ended by `studio.sidenav.back`, which asks
 * about it first, so the keymap takes no cancel there and leaves the press unprevented for the
 * surface that routes it. A zone being created binds no saved zone, and its Escape cancels the
 * draw. A segment edit or a waypoint session armed beside a bound zone keeps its cancel: the
 * edit is the nearer thing, and the zone stays bound behind it. A surface that binds Escape for
 * the zone withholds its binding while one of those two is armed, so one press is one action.
 * The bound zone is read at key time, as the run state is.
 *
 * A key a nearer surface took is left to it (`keyTakenNearer`): one whose default it prevented,
 * and an Escape inside a dialog of the studio or one that closed an open list or menu.
 */
export const buildEditKeydownHandler = (
  options: BuildEditKeydownHandlerOptions,
): ((event: KeyboardEvent) => void) => {
  const { bus, buildCommitInput, ctx, family, onCommitResult } = options;

  return (event: KeyboardEvent): void => {
    // The editing keyboard is a HUMAN input surface: suppress it entirely while the
    // co-pilot drives so a key press cannot tear down or mutate the agent's armed
    // session mid-run. Read at key time so a driving flip never re-binds the handler.
    //
    // The exception is a session the run HANDED OVER: editPropose arms a draft for the
    // user to adjust and save while the run continues, and Escape is that draft's only
    // discard path (the panel's back button stays frozen: the router guard refuses to
    // leave mid-run for its own reasons). Suppressing the keymap there would leave the
    // user holding a draft they can neither commit nor abandon. The carve-out names the
    // handed-over entity specifically, so the keymap stays inert over a draft the agent
    // is still building itself.
    const state = ctx.ui.getState();
    if (state.agentDriving && !selectAgentHandoffArmed(state)) {
      return;
    }

    // A key a nearer surface took is that surface's: one whose default it prevented, and an
    // Escape inside a dialog or one that closed an open list. One press is one action.
    if (keyTakenNearer(event) || shouldIgnoreEditingKey(event)) {
      return;
    }

    const intent = editKeyIntent(strokeOf(event), {
      escapeCancels: family !== "zone" || state.activeZone === null,
    });
    if (intent === null) {
      return;
    }

    event.preventDefault();
    const name = editToolName(family, intent);

    if (intent === "commit") {
      // The commit's answer is handed to the surface's reporter: a server refusal
      // leaves the session open and the map unchanged, which from the keyboard is
      // indistinguishable from the key not having registered at all. So is a commit that
      // landed and kept its session open on a draft that changed meanwhile, which the
      // reporter reads with `editCommitKept`.
      void bus.dispatchUnsafe(ctx, name, buildCommitInput()).then(onCommitResult);

      return;
    }

    void bus.dispatchUnsafe(ctx, name, {});
  };
};
