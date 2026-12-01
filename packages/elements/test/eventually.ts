import { vi } from "vite-plus/test";

/**
 * eventually waits until `assertion` holds, polling on every turn of the event loop rather than
 * every fifty milliseconds: the work a case waits on finishes in a few turns, and a coarser poll
 * spends the difference asleep on the wall clock.
 *
 * One copy for every suite that waits on a session's own turns, since a poll interval kept in
 * several copies is how one of them goes back to the default.
 *
 * @param assertion The check that holds once the work is done; a throw means not yet.
 * @returns What the assertion answered the turn it held.
 */
export const eventually = <T>(assertion: () => T): Promise<T> =>
  vi.waitFor(assertion, { interval: 0 });
