import { expect, test } from "../../pageErrors.js";

/**
 * The fixture every spec of the suite runs under, held on a page planted here.
 *
 * An error thrown from a frame fails no assertion, so the fixture is what fails a test on one.
 * The planted page throws from the frame after it loads, which is where a renderer's errors are
 * thrown, and the cases hold that the fixture fails the test that names nothing and passes the
 * one that names the error.
 */

/** A page that throws once, from its first frame, with `message`. */
const throwingPage = (message: string): string =>
  `<script>requestAnimationFrame(() => { throw new Error(${JSON.stringify(message)}); });</script>`;

test("fails a test whose page throws from a frame, though its body asserts nothing", async ({
  page,
}) => {
  test.fail(true, "the planted page throws from a frame and the test names nothing");

  await page.setContent(throwingPage("planted"));
});

test.describe("a page error a spec names", () => {
  test.use({
    expectedPageErrors: [
      {
        matches: (error) => error.message === "planted",
        reason: "The planted page throws it on purpose, so the fixture lets it pass.",
      },
    ],
  });

  test("passes the test that provoked it", async ({ page }) => {
    await page.setContent(throwingPage("planted"));

    expect(await page.title()).toBe("");
  });
});
