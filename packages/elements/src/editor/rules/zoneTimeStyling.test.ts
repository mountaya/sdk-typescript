import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, test } from "vite-plus/test";

import { ZONE_LEVELS } from "../../data/rules/zones.js";
import { loadZoneStripeIcons } from "./icons.js";
import {
  ZONE_FILL_OPACITY,
  ZONE_INACTIVE_FILL_OPACITY,
  ZONE_OPEN_END_EPOCH,
  ZONE_STRIPE_IMAGE_PREFIX,
  zoneActiveExpression,
  zoneClockVisibilityFilter,
  zoneStripeFillPattern,
} from "./zoneTimeStyling.js";

/**
 * The zone time-bound styling builders are pure MapLibre expression factories: the
 * renderer injects the current epoch as a literal and re-applies the result via
 * setFilter on its reference driver (MapLibre cannot read the wall clock). Because
 * the output is a data structure, these tests evaluate it the way MapLibre would,
 * a tiny interpreter over the exact node kinds the builders emit
 * (`all`/`<=`/`coalesce`/`get`/`concat`/`!`), so the active/inactive BOUNDARY
 * semantics (no start, no end, both, now==start, now==end) are genuinely exercised
 * rather than structurally snapshotted. The base opacity is NOT a builder here: it
 * is a uniform constant the renderer applies directly (asserted below), so the
 * only time-bound expressions are the stripe + clock filter. The real GL evaluation
 * is covered by the studio-map Playwright harness; this pins the math without a map.
 *
 * **The interpreter is a SUBSTITUTE for the renderer, and the two do not agree
 * everywhere.** Every other suite in this family compares a value against a value;
 * this one compares an expression against a second implementation of the thing that
 * evaluates it, so a disagreement between them is invisible from in here, and one is
 * measured rather than hypothetical. `evalExpr`'s `<=` coerces its operands, so a null
 * from an absent property reads as 0 and passes; MapLibre REFUSES a null where it
 * expects a number and falls back to `false`, which takes the whole feature out of the
 * layer. Dropping either `coalesce` below therefore leaves every case here green while
 * every unbounded zone stops painting on a real map. `tests/browser/specs/studio-map/
 * zoneTime.spec.ts` is the authority on that class: it reads the partition back out of
 * `queryRenderedFeatures`, so what it reports is MapLibre's own answer.
 */

/**
 * ZoneProps is the slice of a zone tile feature the time + pattern expressions
 * read: the start/end window the active predicate compares, and the `level` the
 * fill-pattern expression concatenates into the per-level stripe image id.
 */
type ZoneProps = { end_at?: number; level?: string; start_at?: number };

/**
 * evalExpr is a minimal MapLibre-expression interpreter covering exactly the node
 * kinds the zone time builders produce. A non-array value is a literal; an array's
 * head is the operator. `get` reads the feature props (an absent key yields null,
 * matching MapLibre), `coalesce` returns its first non-null argument, `<=` compares
 * numerically, `all` ANDs its operands, `!` negates, and `concat` string-joins its
 * evaluated operands. Anything else throws so an unhandled node is loud rather than
 * silently wrong.
 */
const evalExpr = (expr: unknown, props: ZoneProps): unknown => {
  if (!Array.isArray(expr)) {
    return expr;
  }

  const [op, ...args] = expr;
  switch (op) {
    case "get": {
      const key = args[0] as keyof ZoneProps;
      const value = props[key];

      return value === undefined ? null : value;
    }
    case "coalesce": {
      for (const arg of args) {
        const value = evalExpr(arg, props);
        if (value !== null && value !== undefined) {
          return value;
        }
      }

      return null;
    }
    case "<=":
      return (evalExpr(args[0], props) as number) <= (evalExpr(args[1], props) as number);
    case "all":
      return args.every((arg) => evalExpr(arg, props) === true);
    case "!":
      return evalExpr(args[0], props) !== true;
    case "concat":
      return args.map((arg) => String(evalExpr(arg, props))).join("");
    default:
      throw new Error(`evalExpr: unhandled operator ${String(op)}`);
  }
};

const NOW = 1_000_000;

/** isActive evaluates the active predicate for a zone's props at the NOW reference. */
const isActive = (props: ZoneProps): boolean => evalExpr(zoneActiveExpression(NOW), props) === true;

test("a zone with NO start and NO end is always active (fully unbounded)", () => {
  // Absent start coalesces to 0 (started since the epoch); absent end coalesces to
  // the far-future sentinel, so an unbounded zone passes both sides for any
  // reference.
  expect(isActive({})).toBe(true);
});

test("a zone with NO start is active up to and including its end, inactive past it", () => {
  // start missing → 0, so the only constraint is reference <= end. Inclusive at the
  // end boundary.
  expect(isActive({ end_at: NOW + 100 })).toBe(true);
  expect(isActive({ end_at: NOW })).toBe(true);
  expect(isActive({ end_at: NOW - 1 })).toBe(false);
});

test("a zone with NO end is active from its start onward (open-ended)", () => {
  // end missing → ZONE_OPEN_END_EPOCH, so the only constraint is start <=
  // reference. Inclusive at the start boundary, inactive before it.
  expect(isActive({ start_at: NOW - 100 })).toBe(true);
  expect(isActive({ start_at: NOW })).toBe(true);
  expect(isActive({ start_at: NOW + 1 })).toBe(false);
});

test("a zone with BOTH bounds is active only inside the inclusive window", () => {
  expect(isActive({ end_at: NOW + 100, start_at: NOW - 100 })).toBe(true);
  expect(isActive({ end_at: NOW - 1, start_at: NOW - 100 })).toBe(false);
  expect(isActive({ end_at: NOW + 100, start_at: NOW + 1 })).toBe(false);
});

test("the boundaries are INCLUSIVE: now == start and now == end both count as active", () => {
  // Matches the backend point-in-time filter (start_at <= ts AND end_at >= ts).
  expect(isActive({ end_at: NOW + 100, start_at: NOW })).toBe(true);
  expect(isActive({ end_at: NOW, start_at: NOW - 100 })).toBe(true);
  // A zero-width window where start == end == now is still active on both edges.
  expect(isActive({ end_at: NOW, start_at: NOW })).toBe(true);
});

test("the open-end sentinel keeps an end-less zone active far beyond any plausible reference", () => {
  // A reference just below the sentinel still passes; the sentinel is the
  // always-pass end for an unbounded zone.
  expect(evalExpr(zoneActiveExpression(ZONE_OPEN_END_EPOCH - 1), { start_at: 0 })).toBe(true);
});

test("the uniform base opacity is FE-owned and never an opaque 1", () => {
  // The zone base opacity is NOT time-bound and NOT read from the manifest: the renderer
  // applies this constant directly to every zone fill, the SAME value for an active and an
  // out-of-window zone. It mirrors the backend's zone fill opacity (0.30) so the two agree, and
  // stays below 1 so an active fill never paints opaque and hides the terrain. Decoupling from
  // the manifest is what makes a stale/cached `/v1/tile-layers` (or a backend carrying 1.0)
  // unable to push the active base off this value.
  expect(ZONE_FILL_OPACITY).toBe(0.3);
  expect(ZONE_FILL_OPACITY).toBeLessThan(1);
});

test("the out-of-window stripe overlay opacity is a moderate value distinct from the base fill", () => {
  // The stripe rides its OWN overlay layer above the base fill, at this opacity, so
  // the out-of-window read is the additive stripe pattern + clock badge over the
  // shared base, not a dim of the base. It stays moderate so the stripe's
  // transparent gaps (not a near-zero opacity) do the visual work, and it differs
  // from the base fill opacity so the overlay reads as a distinct treatment.
  expect(ZONE_INACTIVE_FILL_OPACITY).toBe(0.55);
  expect(ZONE_INACTIVE_FILL_OPACITY).toBeLessThan(1);
  expect(ZONE_INACTIVE_FILL_OPACITY).not.toBe(ZONE_FILL_OPACITY);
});

test("zoneStripeFillPattern resolves a zone to its per-level zone-stripe-<level> image id", () => {
  // The inactive-only stripe overlay layer's fill-pattern is a static per-level map
  // from the feature `level` to its `zone-stripe-<level>` image. It carries NO
  // active/inactive case: the overlay layer is FILTERED to out-of-window zones
  // (zoneClockVisibilityFilter), so an active zone is never reached and needs no
  // empty-pattern branch. The pattern is NEVER set on the base fill layer: a
  // base-fill `fill-pattern` makes MapLibre drop the fill of every active zone.
  const pattern = zoneStripeFillPattern();

  expect(evalExpr(pattern, { level: "danger" })).toBe("zone-stripe-danger");
  expect(evalExpr(pattern, { level: "warning" })).toBe("zone-stripe-warning");
  expect(evalExpr(pattern, { level: "info" })).toBe("zone-stripe-info");
});

test("zoneClockVisibilityFilter is the negation of active: it matches ONLY out-of-window zones", () => {
  // The clock badge paints only where a zone is inactive, so the filter is the
  // strict negation of the active predicate. An active zone is filtered out (no
  // badge); an inactive one passes (gets the badge).
  const filter = zoneClockVisibilityFilter(NOW);

  // An active (in-window) zone → filter false → no clock.
  expect(evalExpr(filter, { end_at: NOW + 100, start_at: NOW - 100 })).toBe(false);
  // An out-of-window zone → filter true → clock badge.
  expect(evalExpr(filter, { end_at: NOW - 1 })).toBe(true);
  // A fully unbounded (always-active) zone never carries a badge.
  expect(evalExpr(filter, {})).toBe(false);
});

test("the stripe pattern names, for every level, the image the sprite module registers", () => {
  // One declaration of the prefix: the expression concatenates it and the sprite module
  // registers under it, so a zone's pattern never names an image nothing installed.
  expect(zoneStripeFillPattern()).toEqual(["concat", ZONE_STRIPE_IMAGE_PREFIX, ["get", "level"]]);

  // No image is registered on this map (a registry that reports each one present), so the ids
  // are read with no canvas.
  const map = { hasImage: () => true } as unknown as MapLibreMap;
  expect(loadZoneStripeIcons(map)).toEqual(
    ZONE_LEVELS.map((level) => `${ZONE_STRIPE_IMAGE_PREFIX}${level}`),
  );
});
