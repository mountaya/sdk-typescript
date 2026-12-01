import type { Page } from "@playwright/test";

/**
 * The port each Vite harness is served on, by the Playwright project that drives it. The Vite
 * configurations, the Playwright configuration and the specs read a port here, so a harness
 * moves to another one in this table alone.
 */
export const harnessPorts = {
  "built-map": 4112,
  "map-swap": 4110,
  "studio-edit": 4102,
  "studio-map": 4100,
  "studio-profile": 4106,
  "studio-video": 4104,
  "studio-viewer": 4108,
} as const;

/** The name of a Playwright project that has a Vite harness of its own. */
export type HarnessProject = keyof typeof harnessPorts;

/** The global each harness's first page publishes its command surface under. */
const harnessGlobals: Readonly<Record<HarnessProject, string>> = {
  "built-map": "builtMapProbe",
  "map-swap": "swapProbe",
  "studio-edit": "studioEditHarness",
  "studio-map": "studioMapHarness",
  "studio-profile": "studioProfileHarness",
  "studio-video": "studioVideoHarness",
  "studio-viewer": "studioViewerHarness",
};

/**
 * Records every error the page throws and no code of it catches, from this call on.
 *
 * Every test already fails on such an error as it tears down (`pageErrors.ts`). A spec that reads
 * this list after a gesture fails at that gesture instead, which names the step that threw.
 *
 * @param page The Playwright page to listen to, before the harness is loaded in it.
 * @returns The errors the page has thrown so far, appended to as more arrive.
 */
export const recordPageErrors = (page: Page): readonly Error[] => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));

  return errors;
};

/**
 * Waits for the page to draw a number of animation frames, so a renderer that throws from a
 * frame has drawn the frames a gesture asked of it before a spec reads its errors.
 *
 * @param page The Playwright page.
 * @param count How many frames to wait for.
 */
export const drawnFrames = (page: Page, count: number): Promise<void> =>
  page.evaluate(
    (frames) =>
      new Promise<void>((resolve) => {
        let left = frames;
        const step = (): void => {
          left -= 1;
          if (left <= 0) {
            resolve();
          } else {
            requestAnimationFrame(step);
          }
        };
        requestAnimationFrame(step);
      }),
    count,
  );

/** How long a harness page has to publish its command surface, in milliseconds. */
const HARNESS_READY_TIMEOUT_MS = 30_000;

/**
 * The address a harness's first page is served at, with a trailing slash.
 *
 * @param project The Playwright project the harness belongs to.
 */
export const harnessUrl = (project: HarnessProject): string =>
  `http://localhost:${harnessPorts[project]}/`;

/** A page of a harness other than its first one, with the global that page publishes. */
interface HarnessPage {
  /** The global the page publishes its command surface under. */
  readonly global: string;
  /** The page's path under the harness's address, with no leading slash. */
  readonly path: string;
}

/**
 * Loads a harness page and waits for it to publish its command surface.
 *
 * Playwright's `webServer` reuses whatever already answers on a port, so a dev server left
 * running from another harness serves a page that is not this one. A spec that reached straight
 * for the surface would report that as a read of `undefined`, naming neither the harness nor the
 * port, so the wait names both.
 *
 * @param page The Playwright page to load the harness in.
 * @param project The Playwright project the harness belongs to.
 * @param entry Another page of the same harness. Left out, the harness's first page is loaded.
 * @throws {Error} When the page publishes no surface within thirty seconds.
 */
export const openHarness = async (
  page: Page,
  project: HarnessProject,
  entry?: HarnessPage,
): Promise<void> => {
  const url = `${harnessUrl(project)}${entry?.path ?? ""}`;
  const global = entry?.global ?? harnessGlobals[project];

  await page.goto(url, { waitUntil: "load" });

  try {
    await page.waitForFunction((name) => Reflect.get(window, name) !== undefined, global, {
      timeout: HARNESS_READY_TIMEOUT_MS,
    });
  } catch {
    throw new Error(
      `${url} published no ${global}. The page served there is not the ${project} harness: a dev server left over from another harness answers on this port, and the run reused it.`,
    );
  }
};
