import { readFile } from "node:fs/promises";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { DEGREES_PER_TURN } from "@mountaya/elements/units";

import { cameraPlanSchema, cameraShotSchema, routeGeometrySchema } from "./cameraSchemas.js";
import { studioVideoRouteSetInput, studioVideoShotSetInput } from "./video.js";

/** A keyframe heading `bearingDeg`, every other field inside its bounds. */
const shot = (bearingDeg: number) => ({ at: 0.5, bearingDeg, id: "s", pitchDeg: 45, zoom: 12 });

afterEach(() => {
  vi.doUnmock("@mountaya/elements/units");
  vi.doUnmock("../../search/rules/params.js");
  vi.resetModules();
});

test("a heading is bounded by one full turn, on a shot and on a partial shot edit", () => {
  // The bound a heading field reads too, so a planted 361 is refused by the shot, by the edit
  // input the tool bus validates a single-field change against, and by the field.
  expect(cameraShotSchema.parse(shot(DEGREES_PER_TURN)).bearingDeg).toBe(DEGREES_PER_TURN);
  expect(cameraShotSchema.safeParse(shot(DEGREES_PER_TURN + 1)).success).toBe(false);
  expect(studioVideoShotSetInput.safeParse({ bearingDeg: DEGREES_PER_TURN, id: "s" }).success).toBe(
    true,
  );
  expect(
    studioVideoShotSetInput.safeParse({ bearingDeg: DEGREES_PER_TURN + 1, id: "s" }).success,
  ).toBe(false);
});

test("a route keeps the jumps it states across the boundary", () => {
  // A route flattened from several lines names the vertex each later line starts on, and the
  // overlay reads each frame's distance with those legs left out. A boundary that dropped the
  // member would hand the resolver a route that charges every jump as ground covered.
  const route = {
    jumps: [2],
    line: [
      [6, 45],
      [6.01, 45],
      [6.1, 45],
      [6.11, 45],
    ],
  };

  expect(routeGeometrySchema.parse(route)).toEqual(route);
  expect(studioVideoRouteSetInput.parse({ route }).route).toEqual(route);
  // One continuous line states none, and none is added.
  expect(routeGeometrySchema.parse({ line: route.line })).toEqual({ line: route.line });
  expect(routeGeometrySchema.safeParse({ jumps: ["2"], line: route.line }).success).toBe(false);
});

test("the heading's bound is the units home's full turn, not a figure of its own", async () => {
  // A turn planted in the units home moves the bound with it, which a restated 360 would not: the
  // schema and the field hold one declaration rather than two that agree.
  vi.resetModules();
  vi.doMock("@mountaya/elements/units", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@mountaya/elements/units")>()),
    DEGREES_PER_TURN: 180,
  }));
  const planted = await import("./cameraSchemas.js");

  expect(planted.cameraShotSchema.safeParse(shot(180)).success).toBe(true);
  expect(planted.cameraShotSchema.safeParse(shot(181)).success).toBe(false);
});

test.each([
  ["a hold of ten seconds", { holdMs: 10_000 }, true],
  ["a hold past ten seconds", { holdMs: 10_001 }, false],
  ["a tenth of the plan's pace", { speedScale: 0.1 }, true],
  ["a pace under a tenth of the plan's", { speedScale: 0.09 }, false],
  ["ten times the plan's pace", { speedScale: 10 }, true],
  ["a pace past ten times the plan's", { speedScale: 10.1 }, false],
  ["the steepest tilt a renderer holds", { pitchDeg: 85 }, true],
  ["a tilt past it", { pitchDeg: 85.1 }, false],
  ["the closest zoom a shot frames at", { zoom: 22 }, true],
  ["a zoom past it", { zoom: 22.1 }, false],
])("a shot takes %s: %j is %s", (_title, member, taken) => {
  expect(cameraShotSchema.safeParse({ ...shot(0), bearingMode: "follow", ...member }).success).toBe(
    taken,
  );
});

test.each([
  [19_999, false],
  [20_000, true],
  [120_000, true],
  [120_001, false],
])("a plan that targets %d ms is taken: %s", (targetDurationMs, taken) => {
  expect(cameraPlanSchema.safeParse({ mode: "smart", targetDurationMs }).success).toBe(taken);
});

test("a route of one vertex is no line to fly along", () => {
  expect(routeGeometrySchema.safeParse({ line: [[6, 45]] }).success).toBe(false);
  expect(
    routeGeometrySchema.safeParse({
      line: [
        [6, 45],
        [6.01, 45],
      ],
    }).success,
  ).toBe(true);
});

test("a shot's steepest pitch is the camera's own bound, not a figure of its own", async () => {
  // A ceiling planted where the studio states the steepest tilt a camera holds moves the shot's
  // bound with it, which a restated 85 would not.
  vi.resetModules();
  vi.doMock("../../search/rules/params.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../search/rules/params.js")>()),
    CAMERA_PITCH_MAX: 60,
  }));
  const planted = await import("./cameraSchemas.js");

  expect(planted.cameraShotSchema.safeParse({ ...shot(0), pitchDeg: 60 }).success).toBe(true);
  expect(planted.cameraShotSchema.safeParse({ ...shot(0), pitchDeg: 61 }).success).toBe(false);
});

/** The bounding methods of a schema: one whose argument states a floor, a ceiling or a length. */
const BOUNDING_METHODS = ["gt", "gte", "length", "lt", "lte", "max", "min", "multipleOf"];

/**
 * boundsWrittenInPlace lists every number a module hands a bounding method as a literal, less
 * zero and one, which state emptiness or a sign and no fact a contract moves.
 */
const boundsWrittenInPlace = (source: string): string[] => {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      BOUNDING_METHODS.includes(node.expression.name.text)
    ) {
      const [bound] = node.arguments;
      if (bound && ts.isNumericLiteral(bound) && !["0", "1"].includes(bound.text)) {
        found.push(`.${node.expression.name.text}(${bound.getText()})`);
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("module.ts", source, ts.ScriptTarget.Latest, true));

  return found;
};

test("every bound of the camera plan is read from a declaration, none written in place", async () => {
  const source = await readFile(join(import.meta.dirname, "cameraSchemas.ts"), "utf8");

  // The reader's control: a number planted in a bounding method is seen.
  expect(boundsWrittenInPlace("z.number().min(0).max(85); z.array(x).min(2);")).toEqual([
    ".max(85)",
    ".min(2)",
  ]);
  // A bound written in place is a fact that can be written twice: each bound reads the one
  // declaration that states it.
  expect(boundsWrittenInPlace(source)).toEqual([]);
});
