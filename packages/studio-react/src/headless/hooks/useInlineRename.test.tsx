import { act, cleanup, renderHook } from "@testing-library/react";
import type { KeyboardEvent } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { useDeferredClick, useInlineRename } from "./useInlineRename.js";

afterEach(cleanup);

// A test that fakes the clock hands it back here as well as at its own end, so one that fails
// midway leaves the next test the real clock.
afterEach(() => {
  vi.useRealTimers();
});

/**
 * The three ways rename-in-place goes wrong, and the gesture that guards it.
 *
 * None of these is visible in the signature, and each of them is what a call site writing four
 * `useState` calls gets wrong: a commit undone by the blur it caused, a stray click that saves a
 * half-typed name, an empty string persisted over a real one.
 */

/** A key press; `keyCode` 229 is the code a browser gives a key an input method consumed. */
const key = (value: string, isComposing = false, keyCode = 0) =>
  ({
    key: value,
    keyCode,
    nativeEvent: { isComposing, keyCode },
    preventDefault: vi.fn(),
  }) as unknown as KeyboardEvent<HTMLInputElement>;

const change = (value: string) => ({ currentTarget: { value } });

test("Enter commits the trimmed name, and the blur it causes does not then cancel", () => {
  // The bug this guards: committing exits edit mode, which blurs the input, which fires the
  // cancel path, undoing the rename that just ran. Both events happen on every real commit,
  // so an unguarded version fails always, not intermittently.
  const onCommit = vi.fn();
  const { result } = renderHook(() => useInlineRename({ name: "The Climb", onCommit }));

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("  The Descent  ")));
  act(() => result.current.inputProps.onKeyDown(key("Enter")));

  expect(onCommit).toHaveBeenCalledExactlyOnceWith("The Descent");
  expect(result.current.editing).toBe(false);

  act(() => result.current.inputProps.onBlur());

  expect(onCommit).toHaveBeenCalledTimes(1);
});

test("a commit no blur follows leaves the next rename's click away an abandon", () => {
  // A commit removes the field, and a field that is removed fires no blur in every browser; a
  // caller that reads `commit` with an input of its own fires none at all. A latch the commit
  // sets and nothing else clears swallows the first blur of the NEXT rename: the field stays
  // open on a click away.
  const onCommit = vi.fn();
  const { result } = renderHook(() => useInlineRename({ name: "The Climb", onCommit }));

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("The Descent")));
  act(() => result.current.commit());
  expect(onCommit).toHaveBeenCalledExactlyOnceWith("The Descent");

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("Half a na")));
  act(() => result.current.inputProps.onBlur());

  expect(result.current.editing).toBe(false);
  expect(result.current.value).toBe("The Climb");
  expect(onCommit).toHaveBeenCalledTimes(1);
});

test("an Enter that confirms a composition commits nothing and keeps the field open", () => {
  // Japanese, Chinese and Korean input methods confirm a candidate with Enter, delivered as a
  // keydown inside the composition.
  const onCommit = vi.fn();
  const { result } = renderHook(() => useInlineRename({ name: "The Climb", onCommit }));

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("こんにちは")));
  act(() => result.current.inputProps.onKeyDown(key("Enter", true)));
  act(() => result.current.inputProps.onKeyDown(key("Escape", true)));

  expect(onCommit).not.toHaveBeenCalled();
  expect(result.current.editing).toBe(true);
  expect(result.current.inputProps.value).toBe("こんにちは");
});

test("an Enter Safari delivers after the composition ended commits nothing", () => {
  // Safari ends the composition before the keydown of the Enter that confirms the candidate, so
  // the press reads `isComposing` false and carries the input method's key code.
  const onCommit = vi.fn();
  const { result } = renderHook(() => useInlineRename({ name: "The Climb", onCommit }));

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("こんにちは")));
  act(() => result.current.inputProps.onKeyDown(key("Enter", false, 229)));

  expect(onCommit).not.toHaveBeenCalled();
  expect(result.current.editing).toBe(true);
});

test("Escape abandons the edit and puts the original name back", () => {
  const onCommit = vi.fn();
  const { result } = renderHook(() => useInlineRename({ name: "The Climb", onCommit }));

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("Something else")));
  act(() => result.current.inputProps.onKeyDown(key("Escape")));

  expect(onCommit).not.toHaveBeenCalled();
  expect(result.current.editing).toBe(false);
  expect(result.current.value).toBe("The Climb");
});

test("clicking away abandons rather than saves", () => {
  // A field that saved on blur turns every stray click into a rename. Abandoning is the
  // recoverable direction: the name is still there to try again.
  const onCommit = vi.fn();
  const { result } = renderHook(() => useInlineRename({ name: "The Climb", onCommit }));

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("half-typed")));
  act(() => result.current.inputProps.onBlur());

  expect(onCommit).not.toHaveBeenCalled();
  expect(result.current.value).toBe("The Climb");
});

test("an empty or unchanged name commits nothing", () => {
  // Clearing the field is how a user backs out before pressing Escape; persisting "" would
  // leave an unnamed entity behind. An unchanged name is a no-op write nobody asked for.
  const onCommit = vi.fn();
  const { result } = renderHook(() => useInlineRename({ name: "The Climb", onCommit }));

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("   ")));
  act(() => result.current.commit());
  expect(onCommit).not.toHaveBeenCalled();

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("The Climb")));
  act(() => result.current.commit());
  expect(onCommit).not.toHaveBeenCalled();
});

test("a lock landing mid-rename discards the open edit", () => {
  // A collaborator's lock can arrive while a field is open, and whoever holds it owns the
  // entity now. Committing anyway reads to the user as their own edit being lost, rather than
  // as a lock arriving.
  const onCommit = vi.fn();
  const { rerender, result } = renderHook(
    ({ locked }: { locked: boolean }) => useInlineRename({ locked, name: "The Climb", onCommit }),
    { initialProps: { locked: false } },
  );

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("The Descent")));

  rerender({ locked: true });

  expect(result.current.editing).toBe(false);
  expect(result.current.value).toBe("The Climb");
  expect(onCommit).not.toHaveBeenCalled();
});

test("a locked rename opens no field", () => {
  // A reader who may not rename the entity, or one a collaborator's lock holds, is offered no
  // field: opened, it would be discarded on the next render, a field shown for a frame.
  const onCommit = vi.fn();
  const { rerender, result } = renderHook(
    ({ locked }: { locked: boolean }) => useInlineRename({ locked, name: "The Climb", onCommit }),
    { initialProps: { locked: true } },
  );

  act(() => result.current.start());
  expect(result.current.editing).toBe(false);

  rerender({ locked: false });
  act(() => result.current.start());
  expect(result.current.editing).toBe(true);
});

test("a rejected name holds the field open on what was typed", () => {
  // The point of `validate` over checking inside `onCommit`: rejection has to happen before the
  // field closes. A caller that validated afterwards would already have exited edit mode, so
  // the user watches their name disappear and the old one return with nothing said.
  const onCommit = vi.fn();
  const { result } = renderHook(() =>
    useInlineRename({
      name: "The Climb",
      onCommit,
      validate: (next) => next.length >= 3,
    }),
  );

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("no")));
  act(() => result.current.inputProps.onKeyDown(key("Enter")));

  expect(onCommit).not.toHaveBeenCalled();
  expect(result.current.editing).toBe(true);
  expect(result.current.value).toBe("no");

  // And the latch was not armed by the commit that did not happen, so the next blur still
  // cancels, rather than being swallowed as if it followed a real commit.
  act(() => result.current.inputProps.onBlur());

  expect(result.current.editing).toBe(false);
  expect(result.current.value).toBe("The Climb");
});

test("validate sees the trimmed name, and accepting it commits as usual", () => {
  const onCommit = vi.fn();
  const validate = vi.fn((next: string) => next.length >= 3);
  const { result } = renderHook(() => useInlineRename({ name: "The Climb", onCommit, validate }));

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("  The Descent  ")));
  act(() => result.current.inputProps.onKeyDown(key("Enter")));

  // The trimmed value, not the raw one: a validator written against the schema the name is
  // stored under would otherwise reject on whitespace the commit is about to strip anyway.
  expect(validate).toHaveBeenCalledExactlyOnceWith("The Descent");
  expect(onCommit).toHaveBeenCalledExactlyOnceWith("The Descent");
  expect(result.current.editing).toBe(false);
});

test("start reopens on the CURRENT name, not on whatever was last typed", () => {
  const onCommit = vi.fn();
  const { result } = renderHook(() => useInlineRename({ name: "The Climb", onCommit }));

  act(() => result.current.start());
  act(() => result.current.inputProps.onChange(change("abandoned")));
  act(() => result.current.cancel());
  act(() => result.current.start());

  expect(result.current.value).toBe("The Climb");
});

test("a deferred click fires on its own and is cancelled by a second gesture", () => {
  vi.useFakeTimers();

  try {
    const action = vi.fn();
    const { result } = renderHook(() => useDeferredClick());

    act(() => result.current.schedule(action, 250));
    act(() => vi.advanceTimersByTime(250));
    expect(action).toHaveBeenCalledTimes(1);

    // The double-click case: the second click cancels what the first scheduled, so the user
    // gets the rename and not also whatever a single click opens.
    act(() => result.current.schedule(action, 250));
    act(() => result.current.cancel());
    act(() => vi.advanceTimersByTime(250));
    expect(action).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test("a row unmounted mid-gesture never fires into a component that is gone", () => {
  vi.useFakeTimers();

  try {
    const action = vi.fn();
    const { result, unmount } = renderHook(() => useDeferredClick());

    act(() => result.current.schedule(action, 250));
    unmount();
    act(() => vi.advanceTimersByTime(250));

    expect(action).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
