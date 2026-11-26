import type { LineWidthBaseKind } from "../../fixtures/studio-map/window";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The emphasis line-width rewrite, over every base shape a manifest can carry.
 *
 * Hovering an itinerary thickens it, and thickening it means multiplying a width the manifest
 * chose. The manifest's width is usually a zoom curve, and MapLibre permits a `["zoom"]`
 * reference in exactly one position: the direct input of a top-level `interpolate` or `step`.
 * So the obvious multiply (wrapping the whole thing in `["*", base, factor]`) buries the zoom
 * reference one level down and the renderer refuses the layer. The rewrite therefore has to
 * push the factor into each stop OUTPUT and leave the input where it is, and it has a branch
 * per curve shape to do it.
 *
 * None of those branches can be proven anywhere but here. The transform returns an array, and
 * an array that is illegal in a paint property is still an array: `toEqual` against an
 * expected array proves the two agree with each other and says nothing about whether MapLibre
 * will take it. The renderer is the only oracle for that, and the way it says no is quiet: the
 * add is dropped, an error goes to the map's error stream, and the layer is simply absent.
 *
 * So the reading is `getPaintProperty` off the LIVE layer. What comes back is what MapLibre
 * accepted and kept. What the assertions then check is the property the rewrite exists to
 * preserve (the curve's input untouched, its stop inputs untouched, its outputs scaled)
 * rather than the array the implementation happened to build, which a test restating it would
 * agree with however wrong both were.
 */

/**
 * Where a curve keeps its parts, by the operator at its head.
 *
 * `interpolate` is `[op, interpolation, input, stop, output, …]` and `step` is
 * `[op, input, firstOutput, stop, output, …]`, so the two differ in where the input sits and in
 * whether an output precedes the first stop. Spelled as offsets because that is exactly what
 * the rewrite has to get right, and a shared traversal that guessed would be a test agreeing
 * with whichever guess the implementation made.
 */
const curves: Record<string, { firstOutputBeforeStops: boolean; inputIndex: number }> = {
  interpolate: { firstOutputBeforeStops: false, inputIndex: 2 },
  step: { firstOutputBeforeStops: true, inputIndex: 1 },
};

/** A curve taken apart: what it interpolates over, at what stops, to what outputs. */
interface Curve {
  input: unknown;
  outputs: unknown[];
  stops: unknown[];
}

/**
 * readCurve takes a zoom curve apart, or says why it is not one.
 *
 * Reading positionally rather than by name, because the positions ARE the specification: a
 * rewrite that moved an output into a stop slot would still be a well-formed array of the right
 * length, and only the positions say it is wrong.
 */
const readCurve = (expression: unknown): Curve => {
  if (!Array.isArray(expression)) {
    throw new Error(`expected a curve, found ${JSON.stringify(expression)}`);
  }

  const shape = curves[String(expression[0])];
  if (!shape) {
    throw new Error(`expected a zoom curve, found one headed by ${JSON.stringify(expression[0])}`);
  }

  const rest = expression.slice(shape.inputIndex + 1);
  const outputs: unknown[] = [];
  const stops: unknown[] = [];

  // `step` carries the below-first-stop output ahead of the pairs; `interpolate` does not.
  const pairs = shape.firstOutputBeforeStops ? rest.slice(1) : rest;
  if (shape.firstOutputBeforeStops) {
    outputs.push(rest[0]);
  }

  for (let index = 0; index < pairs.length; index += 2) {
    stops.push(pairs[index]);
    outputs.push(pairs[index + 1]);
  }

  return { input: expression[shape.inputIndex], outputs, stops };
};

/** The errors that are the offline scene rather than the renderer refusing something. */
const rendererErrors = (errors: Array<{ isTileFetch: boolean; message: string }>): string[] =>
  errors.filter((entry) => !entry.isTileFetch).map((entry) => entry.message);

test.describe("emphasis line-width rewrite: every base shape against real WebGL", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-map");
    await page.evaluate(() => window.studioMapHarness.init());
  });

  for (const kind of ["interpolate", "step"] as const) {
    test(`a ${kind} base keeps its zoom input and scales only its outputs`, async ({ page }) => {
      const report = await page.evaluate(
        (name: LineWidthBaseKind) => window.studioMapHarness.proveEmphasisRewrite(name),
        kind,
      );

      test.info().annotations.push({
        description: JSON.stringify(report.rewritten),
        type: "rewritten-width",
      });

      // MapLibre kept the layer, which is the first half of accepting the expression: an
      // illegal paint value drops the whole add and leaves nothing to read.
      expect(report.linePresent, `${kind}: the renderer refused the layer outright`).toBe(true);
      expect(rendererErrors(report.errors), `${kind}: the renderer raised on the rewrite`).toEqual(
        [],
      );

      const before = readCurve(report.base);
      const after = readCurve(report.rewritten);

      // The curve is still a curve OVER ZOOM, at the top level, which is the whole constraint.
      // A rewrite that multiplied the base instead of its outputs leaves `["zoom"]` one level
      // down, and MapLibre refuses the layer rather than drawing it wrong.
      expect(after.input, `${kind}: the zoom reference left the curve's input position`).toEqual([
        "zoom",
      ]);

      // At the same stops. A factor pushed into a stop INPUT would thicken the line by changing
      // the zoom it changes width at: a rewrite that reads correct and draws a different curve.
      expect(after.stops, `${kind}: the rewrite moved the curve's stops`).toEqual(before.stops);

      // And every output scaled, by the feature-data factor rather than by a constant. Checked
      // per output because a branch that scaled the first and forgot the rest is the shape of
      // the mistake the offsets above exist to make visible.
      expect(
        after.outputs,
        `${kind}: an output was left unscaled, so the emphasis does not reach every stop`,
      ).toEqual(before.outputs.map((output) => ["*", output, expect.anything()]));
    });
  }

  test("a plain numeric base is multiplied whole", async ({ page }) => {
    const report = await page.evaluate(() =>
      window.studioMapHarness.proveEmphasisRewrite("number"),
    );

    expect(report.linePresent, "the renderer refused the layer outright").toBe(true);
    expect(rendererErrors(report.errors), "the renderer raised on the rewrite").toEqual([]);

    // No zoom to protect, so the straightforward multiply is the correct one, and it has to be
    // the base that is multiplied rather than a stop of a curve that is not there.
    expect(report.rewritten).toEqual(["*", report.base, expect.anything()]);
  });

  test("a base the rewrite does not recognise is handed to the renderer untouched", async ({
    page,
  }) => {
    const report = await page.evaluate(() => window.studioMapHarness.proveEmphasisRewrite("case"));

    expect(report.linePresent, "the renderer refused the layer outright").toBe(true);
    expect(rendererErrors(report.errors), "the renderer raised on the rewrite").toEqual([]);

    // Declining is the right answer, not a gap. The rewrite cannot know where a zoom reference
    // sits inside an expression it does not recognise, so wrapping one would be a guess that
    // costs the layer, and a manifest is a document this package does not write.
    expect(
      report.rewritten,
      "an unrecognised base was rewritten, which risks burying a zoom reference the rewrite cannot see",
    ).toEqual(report.base);
  });

  for (const kind of ["interpolateHcl", "interpolateLab"] as const) {
    test(`a ${kind} base never reaches the rewrite, because a width is not a colour`, async ({
      page,
    }) => {
      const report = await page.evaluate(
        (name: LineWidthBaseKind) => window.studioMapHarness.proveEmphasisRewrite(name),
        kind,
      );

      // Measured rather than assumed, and recorded because the rewrite has a branch for this
      // shape. The colour interpolations demand colour outputs, so as a line-width the renderer
      // rejects the layer before any emphasis is applied, which means that branch is reached
      // by nothing, here or in production. The stripes of the line's restricted stretches take
      // its width, so they are refused with it, once.
      expect(
        rendererErrors(report.errors),
        `${kind}: the renderer accepted a colour interpolation as a width`,
      ).toEqual([
        "layers.harness-itineraries/lines.paint.line-width[4]: Expected color but found number instead.",
        "layers.harness-itineraries/lines__road-access-stripe.paint.line-width[4]: Expected color but found number instead.",
      ]);
    });
  }
});
