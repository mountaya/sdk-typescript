import { test as base, expect } from "@playwright/test";

import { drawnFrames } from "./harnesses.js";

/**
 * A page error a spec provokes on purpose, with the sentence that says why it is the renderer's
 * own and not a defect of this family.
 */
interface ExpectedPageError {
  /** Whether a page error is this one. */
  readonly matches: (error: Error) => boolean;
  /** Why the spec provokes it. */
  readonly reason: string;
}

/** The option a spec sets, through `test.use`, to name the page errors it provokes. */
interface PageErrorOptions {
  /**
   * The page errors the spec provokes on purpose. Every other one fails the test.
   *
   * @default []
   */
  readonly expectedPageErrors: readonly ExpectedPageError[];
}

/** The fixture every test of the suite runs under. */
interface PageErrorFixtures {
  /** Fails the test as it tears down, on an error its page threw that no spec names. */
  readonly failOnPageErrors: undefined;
}

/**
 * The suite's `test`: Playwright's, under a fixture that fails a test on every error its page
 * throws and no code of it catches.
 *
 * A spec passes on what it asserts, and an error thrown from a frame of the renderer fails no
 * assertion: the frame is dropped, the next one draws, and the run reports nothing but a line in
 * the dev server's log. So every test listens to its page from the start, waits for the page to
 * draw two more frames once the body has run, and fails on what it heard by name and message. A
 * spec that provokes an error on purpose names it in `expectedPageErrors` with its reason.
 */
export const test = base.extend<PageErrorOptions & PageErrorFixtures>({
  expectedPageErrors: [[], { option: true }],
  failOnPageErrors: [
    async ({ expectedPageErrors, page }, use) => {
      const errors: Error[] = [];
      page.on("pageerror", (error) => errors.push(error));

      await use(undefined);

      // A frame the body asked for may throw after the body has returned. A page the body
      // closed draws nothing more, and has nothing more to throw.
      if (!page.isClosed()) {
        await drawnFrames(page, 2).catch(() => undefined);
      }

      expect(
        errors
          .filter((error) => !expectedPageErrors.some(({ matches }) => matches(error)))
          .map((error) => `${error.name}: ${error.message}`),
        "the page threw an error no code of it caught, and expectedPageErrors names it nowhere",
      ).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
