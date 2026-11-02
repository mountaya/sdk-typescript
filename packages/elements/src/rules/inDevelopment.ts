/**
 * Whether a developer is the one reading the page, for what is said to a developer alone: a
 * console warning, the cause of a failure beside its sentence.
 */

/**
 * The bundler's build mode, declared here because this package compiles with no Node types: a
 * browser leaf that named the whole Node surface to read one global would make every Node API
 * visible to every module in it.
 *
 * Declared as always present because that is how the name is read: a bundler replaces
 * `process.env.NODE_ENV` with a literal and gives a browser no `process` at all, so a test for
 * the global would read every bundled page, a production one included, as a page with no
 * bundler.
 */
declare const process: { env: { NODE_ENV?: string | undefined } };

/**
 * inDevelopment reports whether a developer is reading this page: every build a bundler did not
 * mark as production, and every page served with no bundler at all.
 *
 * It reads `process.env.NODE_ENV`, whole, because that expression is what a bundler replaces with
 * a literal: a production build then reads `"production" !== "production"`. Under Node the name
 * is the real one. A page that loads a package from a CDN has neither a bundler nor a `process`,
 * and it is a developer's page.
 *
 * The answer is a reading of the build, never a proof of it. A production build whose bundler
 * writes nothing over `process.env.NODE_ENV`, run where no `process` exists, states no mode and
 * is read as development. Gate on it only what is safe to show a visitor of such a build, a
 * warning or a diagnostic detail, and never a credential or a debugging door.
 *
 * @returns `false` when the mode is `"production"`, and `true` for every other mode, for no mode
 *   and where no `process` exists to read.
 *
 * @example
 * ```ts
 * import { inDevelopment } from "@mountaya/elements";
 *
 * declare const cause: Error;
 *
 * if (inDevelopment()) {
 *   console.warn("The map's stylesheet is not loaded.", cause);
 * }
 * ```
 */
export const inDevelopment = (): boolean => {
  try {
    return process.env.NODE_ENV !== "production";
  } catch {
    // The page with no build step: nothing replaced the name, and a browser defines no
    // `process` to read it from, so the read itself throws. A developer is looking at that page.
    return true;
  }
};
