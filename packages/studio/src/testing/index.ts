/**
 * `@mountaya/studio/testing`: the fixtures a consumer needs to test their own surfaces against
 * the studio.
 *
 * Every other entry here is something a studio RUNS. This one is what a consumer's test suite
 * stands on: a seeded tool bus, a fake viewer, a cache double. A `StudioViewer` built out of the
 * interface by hand states every member again, several of them writers whose absence is only
 * visible as a render that never settles, so the builders are published once rather than copied
 * into every host's suite.
 *
 * **Opt-in, and off every other barrel.** A consumer who never writes such a test never resolves
 * a line of it, and `boundary.test.ts` keeps the arrow pointing one way: the fixtures may import
 * the studio, and no shipped module may import the fixtures.
 *
 * **It names no test runner.** The spies take a `SpyFactory` (`vi.fn` satisfies it, and so does
 * `jest.fn`), so this entry is speakable from any runner and adds nothing to a consumer's
 * dependency graph.
 */

export {
  type FakeStudioToolSink,
  fakeStudioToolContext,
  fakeStudioToolSink,
} from "./plugins.js";
export {
  emptyStudioToolBus,
  type FakeStudioBus,
  type FakeStudioCache,
  type FakeViewer,
  fakeStudioCache,
  fakeViewer,
  studioToolBus,
} from "./studio.js";
export { type FakeStudioUrlSeam, fakeStudioUrlSeam } from "./urlSeam.js";
