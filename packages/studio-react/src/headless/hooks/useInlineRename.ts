import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useStudioClock } from "../providers/studio.js";
import { pressedInComposition } from "../rules/inputMethod.js";

/**
 * UseInlineRenameOptions describe the one thing being renamed and what to do when the user
 * commits: `name` is the current value (the field opens on it and cancel returns to it), and
 * `onCommit` is called ONLY with a name that is non-empty and actually different.
 *
 * `locked` discards an open rename the moment it becomes true, and opens none while it holds. A
 * collaborator's lock can land while a field is open, and whoever holds the lock owns the
 * entity now, so the local edit must not persist. Without it the open field commits against
 * something the user no longer owns, which reads as their own edit being lost rather than as a
 * lock arriving. A reader who may not rename the entity at all is the same case held for good.
 */
export interface UseInlineRenameOptions {
  /**
   * Whether the rename is withheld, as a collaborator's lock or a reader who may not edit the
   * entity withholds it: true discards an open rename at once and opens none.
   */
  readonly locked?: boolean | undefined;
  /** The current name: the field opens on it and a cancel returns to it. */
  readonly name: string;
  /** Called with the trimmed name, only when it is non-empty and differs from `name`. */
  readonly onCommit: (name: string) => void;
  /**
   * Decides whether a trimmed name may be committed. A `false` HOLDS THE FIELD OPEN rather
   * than closing it, which is the difference that makes this worth a seam.
   *
   * Without it a caller has two moves, and both are wrong. Validating inside `onCommit` happens
   * after the field has already closed, so the user watches their name vanish and the old one
   * come back with nothing said. Validating before calling `commit` means reproducing the
   * Enter/blur/Escape wiring at the call site to intercept one of them, which is the whole hook,
   * written again.
   *
   * A rejected name leaves `value` and `editing` untouched, so the field keeps what the user
   * typed and a caller can show the reason beside it.
   *
   * @default Accepts anything non-empty and different from `name`.
   */
  readonly validate?: ((name: string) => boolean) | undefined;
}

/**
 * InlineRename is the whole state machine, in the shape a text input and its row need it.
 *
 * `inputProps` spreads onto the field; `editing` and `value` drive what the row renders. A
 * consumer whose input is not a DOM `<input>` reads `commit`, `cancel` and `setValue`
 * directly: the handlers are the convenience, not the contract.
 */
export interface InlineRename {
  /** Closes the field and puts the current name back. */
  readonly cancel: () => void;
  /** Commits the typed name, by the rules {@link UseInlineRenameOptions} states. */
  readonly commit: () => void;
  /** Whether the field is open. */
  readonly editing: boolean;
  /** The handlers and the value to spread onto a DOM `<input>`. */
  readonly inputProps: {
    /** Cancels, unless the blur follows the commit that closed the field. */
    readonly onBlur: () => void;
    /** Takes what the reader typed. */
    readonly onChange: (event: { readonly currentTarget: { readonly value: string } }) => void;
    /** Commits on Enter and cancels on Escape, outside an input method's composition. */
    readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
    /** What the field shows. */
    readonly value: string;
  };
  /** Replaces what the field holds, for an input that is not a DOM `<input>`. */
  readonly setValue: (value: string) => void;
  /**
   * start opens the field on the current name, and does nothing while the rename is `locked`. A
   * row whose single click does something else cancels that action itself, as
   * `useSegmentRow`'s `startRename` does.
   */
  readonly start: () => void;
  /** What the field holds: the text as typed while it is open. */
  readonly value: string;
}

/**
 * useInlineRename is rename-in-place: open on a name, commit on Enter, cancel on Escape or blur.
 * An Enter or an Escape pressed inside an input method's composition confirms or cancels the
 * composition and does neither.
 *
 * Three details are the whole reason this is a hook rather than four `useState` calls at a call
 * site, and each of them is a bug the obvious version has:
 *
 *  - **Enter commits, and the blur it causes must not then cancel.** Committing exits edit mode,
 *    which blurs the input, which fires the cancel path, undoing the commit that just ran. A
 *    latch set by commit and cleared by the next blur is what keeps the two from fighting. The
 *    next `start` clears it too, since a commit is not always followed by a blur.
 *  - **Blur cancels rather than commits.** Clicking away from a half-typed name is an abandon,
 *    not a submit; a field that saved on blur turns every stray click into a rename.
 *  - **An empty or unchanged name commits nothing.** Trimming to empty is how a user clears the
 *    field before pressing Escape, and persisting "" would leave an unnamed entity behind.
 *
 * A row that begins an edit on single click and renames on double click also has to cancel the
 * first action when the second arrives; that half is {@link useDeferredClick}, below, because it
 * is a gesture rather than a rename and a consumer may want one without the other.
 *
 * @param options - The name, the commit and the guards; see {@link UseInlineRenameOptions}.
 * @returns The {@link InlineRename} state machine, a new object only when `editing` or `value`
 * changes.
 */
export const useInlineRename = ({
  locked = false,
  name,
  onCommit,
  validate,
}: UseInlineRenameOptions): InlineRename => {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);

  // Guards the cancel-on-blur against the commit-on-Enter that precedes it.
  const committing = useRef(false);

  const start = useCallback(() => {
    // A withheld rename opens no field: one opened here would be discarded by the lock below on
    // the next commit, a field shown for a frame and gone.
    if (locked) {
      return;
    }

    // A commit that no blur follows leaves its latch set: the field it closes is removed, or
    // the caller's input fires none. A new rename starts with none, so its first blur cancels.
    committing.current = false;
    setValue(name);
    setEditing(true);
  }, [locked, name]);

  const commit = useCallback(() => {
    const next = value.trim();

    // Rejection happens BEFORE the latch and before leaving edit mode, so a held commit is
    // indistinguishable from never having pressed Enter: the field is still open, still holds
    // what was typed, and the next blur still cancels rather than being swallowed by a latch
    // set for a commit that did not happen.
    if (validate !== undefined && !validate(next)) {
      return;
    }

    committing.current = true;
    setEditing(false);

    if (next.length > 0 && next !== name) {
      onCommit(next);
    }
  }, [name, onCommit, validate, value]);

  const cancel = useCallback(() => {
    setEditing(false);
    setValue(name);
  }, [name]);

  useEffect(() => {
    if (locked && editing) {
      cancel();
    }
  }, [cancel, editing, locked]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      // An input method confirms a candidate with Enter and cancels its composition with Escape,
      // and neither is the reader's commit or abandon.
      if (pressedInComposition(event.nativeEvent)) {
        return;
      }

      if (event.key === "Enter") {
        event.preventDefault();
        commit();

        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
    },
    [cancel, commit],
  );

  const onBlur = useCallback(() => {
    if (committing.current) {
      committing.current = false;

      return;
    }

    cancel();
  }, [cancel]);

  const onChange = useCallback((event: { readonly currentTarget: { readonly value: string } }) => {
    setValue(event.currentTarget.value);
  }, []);

  // Memoised, because a hook that returns a fresh object every render defeats every consumer
  // memo hung on it: a row passing `start` down as a prop would rebuild its name column on
  // every hover. It changes when `editing` or `value` does, which is when a consumer holding
  // it has to render again.
  return useMemo(
    () => ({
      cancel,
      commit,
      editing,
      inputProps: { onBlur, onChange, onKeyDown, value },
      setValue,
      start,
      value,
    }),
    [cancel, commit, editing, onBlur, onChange, onKeyDown, start, value],
  );
};

/**
 * DeferredClick is a single-click action a double-click cancels.
 *
 * A row that opens an editor on one click and renames on two has to hold the first action back
 * long enough for the second to arrive. `schedule` arms it, `cancel` drops it, and the timer is
 * cleared on unmount so a row removed mid-gesture cannot fire into a component that is gone.
 */
export interface DeferredClick {
  /** Drops the action a single click scheduled, if it has not run. */
  readonly cancel: () => void;
  /**
   * Arms `action` to run once the double-click window has passed, replacing any action still
   * pending. `delayMs` defaults to the studio's double-click window.
   */
  readonly schedule: (action: () => void, delayMs?: number) => void;
}

/**
 * DEFAULT_DOUBLE_CLICK_MS is the window a second click has to arrive in, in milliseconds, and
 * the one statement of it: a row that defers its single click takes it by passing no delay. It
 * sits a hair above the platform double-click threshold, so a genuine single click still feels
 * immediate.
 */
const DEFAULT_DOUBLE_CLICK_MS = 250;

/**
 * useDeferredClick defers a single-click action so a double-click can cancel it.
 *
 * Kept beside `useInlineRename` because the two are one gesture: without the defer, the first
 * click of a rename also opens whatever the single click does, and the user gets both.
 */
export const useDeferredClick = (): DeferredClick => {
  // Through the clock seam: the double-click window is a PRODUCT decision (a touch device or
  // an accessibility profile wants a different one), and the seam hands back the cancel
  // itself, so no handle is kept in a ref or narrowed against null.
  const clock = useStudioClock();
  const cancelTimer = useRef<(() => void) | null>(null);

  const cancel = useCallback(() => {
    cancelTimer.current?.();
    cancelTimer.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const schedule = useCallback(
    (action: () => void, delayMs = DEFAULT_DOUBLE_CLICK_MS) => {
      cancel();
      cancelTimer.current = clock.after(delayMs, () => {
        cancelTimer.current = null;
        action();
      });
    },
    [cancel, clock],
  );

  // Memoised for the reason above: this is handed to a callback a memoised child depends on.
  return useMemo(() => ({ cancel, schedule }), [cancel, schedule]);
};
