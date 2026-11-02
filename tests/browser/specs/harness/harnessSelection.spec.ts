import { selectedProjects, willRunProject } from "../../harnessSelection.js";
import { expect, test } from "../../pageErrors.js";

/**
 * Which harnesses a command line boots, held against what Playwright itself selects.
 *
 * The configuration boots a Vite harness for each project the command line selects, and it has
 * to read `--project` as Playwright does: a selection the two read differently runs specs
 * against a harness nobody started, and each one fails on its first navigation. No page is
 * opened here: the cases read the two functions.
 */

/** Some of this suite's projects that have a harness: the names the cases select among. */
const PROJECTS = ["map-swap", "studio-edit", "studio-map", "studio-profile"];

/** The harness projects a command line boots. */
const booted = (...argv: string[]): string[] => {
  const selection = selectedProjects(["node", "playwright", "test", ...argv]);

  return PROJECTS.filter((project) => willRunProject(selection, project));
};

test("a command line that names no project boots every harness", () => {
  expect(booted()).toEqual(PROJECTS);
  expect(booted("specs/studio-map/framing.spec.ts")).toEqual(PROJECTS);
});

test("a project is named with an equals sign or as the next argument", () => {
  expect(booted("--project=studio-edit")).toEqual(["studio-edit"]);
  expect(booted("--project", "studio-edit")).toEqual(["studio-edit"]);
});

test("a flag given twice selects both projects", () => {
  expect(booted("--project=studio-edit", "--project", "studio-map")).toEqual([
    "studio-edit",
    "studio-map",
  ]);
});

test("every name after one flag is a project, up to the next option", () => {
  expect(booted("--project", "studio-edit", "studio-map", "--workers=1")).toEqual([
    "studio-edit",
    "studio-map",
  ]);
});

test("a name written with an equals sign takes no argument after it", () => {
  expect(booted("--project=studio-edit", "studio-map")).toEqual(["studio-edit"]);
});

test("a name is matched without regard to case", () => {
  expect(booted("--project", "Studio-Edit")).toEqual(["studio-edit"]);
  expect(booted("--project=MAP-SWAP")).toEqual(["map-swap"]);
});

test("an asterisk stands for any run of characters", () => {
  expect(booted("--project", "studio-*")).toEqual(["studio-edit", "studio-map", "studio-profile"]);
  expect(booted("--project=*-map")).toEqual(["studio-map"]);
  expect(booted("--project=*")).toEqual(PROJECTS);
});

test("a name holds every other character as it is written, a dot included", () => {
  const selection = selectedProjects(["--project=studio.map"]);

  expect(willRunProject(selection, "studio-map")).toBe(false);
  expect(willRunProject(selection, "studio.map")).toBe(true);
});

test("two dashes end the options, and a flag after them names nothing", () => {
  expect(booted("--", "--project", "studio-edit")).toEqual(PROJECTS);
});

test("a flag with no name after it selects nothing, so every harness boots", () => {
  expect(booted("--project")).toEqual(PROJECTS);
  expect(booted("--project", "--workers=1")).toEqual(PROJECTS);
  expect(booted("--project=")).toEqual(PROJECTS);
});

test("a selection that names a project with no harness boots none", () => {
  expect(booted("--project=harness")).toEqual([]);
});
