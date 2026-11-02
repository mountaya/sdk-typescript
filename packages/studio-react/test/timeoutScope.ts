/**
 * The scope a test file's timeouts end with.
 *
 * Vitest's happy-dom environment leaves Node's `setTimeout` in place of the window's, so a
 * timeout a component starts outlives the window the environment takes away at the file's end.
 * A browser ends a document's timers with the document. {@link scopeTimeouts} states that rule
 * for a file: it records every timeout started through a host, clears them at its end, and lets
 * none started after it fire.
 * `setupTimeouts.ts` opens one over each suite of the package, and `src/fileTimeouts.test.tsx`
 * holds both and the timeout no unmount reaches.
 */

/**
 * The key a scope's recording function answers the function it replaced under.
 *
 * A registered symbol, so a scope reads it as the scope before it wrote it whichever evaluation
 * of this module each came from: vitest evaluates a setup file again for every test file, into
 * the same globals under `isolate: false`.
 */
const REPLACED = Symbol.for("mountaya.studio-react.timeout-scope.replaced");

/**
 * What a scope's recording function answers beside the host's own members.
 *
 * @typeParam TStart - The host's own `setTimeout`.
 */
interface RecordingStart<TStart> {
  /** The host's own `setTimeout`, which the recording function stands over. */
  readonly [REPLACED]: TStart;
}

/** Whether a host's `setTimeout` is a scope's recording function and not the host's own. */
const isRecordingStart = <TStart extends object>(
  start: TStart,
): start is TStart & RecordingStart<TStart> => Reflect.get(start, REPLACED) !== undefined;

/**
 * The two members of a global object that {@link scopeTimeouts} reads, and the one it replaces.
 *
 * @typeParam THandle - What the host's `setTimeout` answers and its `clearTimeout` takes.
 * @typeParam TStart - The host's own `setTimeout`, kept whole so that what it carries stays.
 */
interface TimeoutHost<THandle, TStart extends (...parameters: never[]) => THandle> {
  /** The host's `clearTimeout`, which the scope's end clears each recorded timeout through. */
  clearTimeout: (handle: THandle) => void;
  /** The host's `setTimeout`, replaced by a recording one when the scope opens. */
  setTimeout: TStart;
}

/** A scope over the timeouts a host starts, as {@link scopeTimeouts} opens it. */
interface TimeoutScope {
  /**
   * Clears every timeout started through the host since the scope opened. From then on a
   * timeout started through the scope's `setTimeout` is cleared as it starts.
   *
   * A timeout that fired or was cleared already is cleared again, which does nothing. A second
   * call does nothing.
   */
  readonly end: () => void;
}

/**
 * scopeTimeouts records every timeout `host` starts from this call on, and ends them together.
 *
 * The recording `setTimeout` is a proxy over the host's own, so a call reaches the same function
 * with the same arguments and answers the same handle, and what the function carries beside its
 * call (its name, the member `util.promisify` reads) stays. The host's `clearTimeout` is read
 * once, here: fake timers installed later in the file put their own in its place, and the
 * timeouts recorded are the host's.
 *
 * The recording function stays on the host past the scope's end, and a timeout started through
 * it then never fires. The end is the file's, and the environment's teardown comes after it: an
 * animation frame still pending fires in between and starts its timeout then.
 *
 * A scope opens over the host's own `setTimeout` and never over another scope's. Where a
 * recording function stands on the host, the new scope reads the function it replaced and
 * stands over that, so a scope that ended clears nothing a later scope starts. One global
 * object serves every file of a worker under `isolate: false`, and each file's scope is then
 * the one before it left in place. A spy installed over a scope answers nothing of it, so a
 * scope opened over the spy stands over the spy, and whatever restores the host's `setTimeout`
 * (`restoreMocks`) takes that scope off with it.
 *
 * @param host - The global object whose timeouts are scoped: `globalThis` in a suite.
 * @returns The scope, whose `end` clears what was recorded.
 */
export const scopeTimeouts = <THandle, TStart extends (...parameters: never[]) => THandle>(
  host: TimeoutHost<THandle, TStart>,
): TimeoutScope => {
  const standing = host.setTimeout;
  const ownSetTimeout: TStart = isRecordingStart(standing) ? standing[REPLACED] : standing;
  const ownClearTimeout = host.clearTimeout;
  const started = new Set<THandle>();
  let ended = false;

  host.setTimeout = new Proxy(ownSetTimeout, {
    apply: (target, receiver: unknown, parameters: never[]) => {
      const handle = Reflect.apply(target, receiver, parameters);
      if (ended) {
        ownClearTimeout(handle);
      } else {
        started.add(handle);
      }

      return handle;
    },
    get: (target, key, receiver: unknown) =>
      key === REPLACED ? target : Reflect.get(target, key, receiver),
  });

  return {
    end: () => {
      ended = true;
      for (const handle of started) {
        ownClearTimeout(handle);
      }
      started.clear();
    },
  };
};
