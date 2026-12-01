import { defineConfig, devices } from "@playwright/test";

import { type HarnessProject, harnessPorts, harnessUrl } from "./harnesses.js";
import { selectedProjects, willRunProject } from "./harnessSelection.js";

/**
 * The suite that drives this family in a real browser.
 *
 * Every other gate here reads source, a manifest or a file list; the package suites render into
 * `happy-dom`, which has no GL context and no bundler. That leaves one class of defect with
 * nowhere else to be caught. MapLibre 6 does not inline its worker and derives the URL from its
 * own module location, which after bundling is the consumer's chunk rather than the installed
 * package, so a build that emits no worker asks for one nobody emitted and **the map mounts and
 * draws no tiles with nothing thrown anywhere**. The canvas is there and the controls work.
 * Only a real build in a real browser disagrees.
 *
 * SwiftShader through ANGLE gives a software GL context in headless, so the rendering projects
 * below draw without a GPU, terra-draw included. Not every project here needs one: the profile
 * harness is about LAYOUT, which the same browser has and `happy-dom` does not, and asking it
 * for a GL context would be paying for something it never draws into.
 *
 * `webServer` is config-wide, since Playwright has no per-project form, so the harnesses are
 * filtered against the selection on the command line: running one project boots one Vite.
 */
const harnessConfigFiles: Readonly<Record<HarnessProject, string>> = {
  "built-map": "vite.built.config.ts",
  "map-swap": "vite.swap.config.ts",
  "studio-edit": "vite.edit.config.ts",
  "studio-map": "vite.map.config.ts",
  "studio-profile": "vite.profile.config.ts",
  "studio-video": "vite.video.config.ts",
  "studio-viewer": "vite.viewer.config.ts",
};

/** The projects that have a Vite harness, from the table the harnesses' ports are stated in. */
const HARNESS_PROJECTS = Object.keys(harnessPorts).filter(
  (project): project is HarnessProject => project in harnessConfigFiles,
);

const selected = selectedProjects();

// Software GL, shared by every rendering project: without it a headless Chromium has no context to
// render into and every assertion below reads an empty canvas.
const softwareGl = {
  ...devices["Desktop Chrome"],
  launchOptions: {
    args: ["--use-gl=angle", "--use-angle=swiftshader"],
  },
};

export default defineConfig({
  forbidOnly: !!process.env.CI,
  fullyParallel: true,
  projects: [
    {
      // No page and no harness: the suite's own helpers, read as functions.
      name: "harness",
      testDir: "./specs/harness",
    },
    {
      // Real-WebGL rendering. Mounts the production `MapLibreClient` over an offline scene and
      // asserts the crash classes a stubbed map cannot exercise: tile-on-load paint, survival
      // of a base-terrain style reload, paint-expression validity, the `styleimagemissing`
      // sprite generator, and query layer-scoping.
      name: "studio-map",
      testDir: "./specs/studio-map",
      timeout: 60_000,
      use: softwareGl,
    },
    {
      // Real-WebGL editing. Drives the segment-edit surface against the real terra-draw
      // runtime: clean mount and teardown, the adapter-owned routed line render, recolour and
      // clear, the dual-render exclusion filter, the programmatic draft distinction, and the
      // edit-lock pan disable.
      name: "studio-edit",
      testDir: "./specs/studio-edit",
      timeout: 60_000,
      use: softwareGl,
    },
    {
      // Real-WebGL frame capture. Mounts a map the way the video recorder needs one and reads
      // its back buffer through the published capture seam: the one GL-touching step of the
      // recording pipeline, which every unit test above it substitutes with a fake.
      name: "studio-video",
      testDir: "./specs/studio-video",
      timeout: 60_000,
      use: softwareGl,
    },
    {
      // Real LAYOUT rather than real GL. Renders the published elevation-profile parts and reads
      // what the browser measured, which is the input every crowding and fitting rule here takes
      // and the one thing a DOM without layout cannot produce.
      name: "studio-profile",
      testDir: "./specs/studio-profile",
      timeout: 60_000,
      use: devices["Desktop Chrome"],
    },
    {
      // Real-WebGL viewing. Mounts the published `MountayaStudioViewer` inside its host over an
      // in-page API and asserts what only the renderer decides: that the pan lock the viewer
      // applies leaves the framed view where the fit put it, and that a content switch posts
      // one ready event.
      name: "studio-viewer",
      testDir: "./specs/studio-viewer",
      timeout: 60_000,
      use: softwareGl,
    },
    {
      // Real-WebGL style swaps. Builds a published `MountayaMap` whose every request the spec
      // answers, and asserts what only MapLibre decides: what a switch to the document shown
      // fires, which of two base-map requests stands, when a style takes a layer of the
      // caller's own, and where a call that waits on a style draws once it has its slot back.
      name: "map-swap",
      testDir: "./specs/map-swap",
      timeout: 60_000,
      use: softwareGl,
    },
    {
      // Real-WebGL drawing out of the packages' BUILDS, through the dependency optimizer an
      // application's development server runs them through. The other projects read source, where
      // the address of MapLibre's worker is resolved another way.
      name: "built-map",
      testDir: "./specs/built-map",
      timeout: 60_000,
      use: softwareGl,
    },
  ],
  reporter: process.env.CI ? "html" : "list",
  retries: process.env.CI ? 1 : 0,
  testDir: "./specs",
  use: { trace: "on-first-retry" },
  webServer: HARNESS_PROJECTS.filter((project) => willRunProject(selected, project)).map(
    (project) => ({
      command: `vp dev --config ${harnessConfigFiles[project]}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      url: harnessUrl(project),
    }),
  ),
});
