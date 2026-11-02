/**
 * The display preferences a reader states about units, spelled as the wire spells them.
 *
 * They mirror one wire object, the `preferred_unit_*` fields an account and an organization
 * carry, and `wireVocabulary.test.ts` holds each name to the type `@mountaya/client` publishes
 * under it. Each is a tuple rather than a zod enum because the inversion is the rule:
 * `@mountaya/studio` builds its schemas from these tuples for the query strings and the embed
 * configuration it validates, while a consumer formatting a distance with no studio anywhere reads
 * the union.
 *
 * Some name a unit and some a choice between units. {@link UnitSlope} and {@link UnitTemperature}
 * are units themselves, so `convertSlope` and `convertTemperature` take them directly.
 * {@link UnitLength} names a measurement SYSTEM and {@link UnitPace} a form, and `./profile`'s
 * `distanceUnitFor`, `elevationUnitFor` and `speedUnitFor` resolve them into the units
 * `convertLength` and `convertSpeed` take.
 */

/**
 * UNIT_LENGTHS lists the measurement systems a reader can ask for: `"metric"` (kilometers and
 * meters) or `"imperial"` (miles and feet). It mirrors the `length` display preference and the
 * contract's `UnitLength` enum.
 */
export const UNIT_LENGTHS = ["metric", "imperial"] as const;

/**
 * UnitLength is the measurement system a reader asked for. It names a system, not a unit: the
 * unit a distance or an elevation is stated in is a `LengthUnit`, which `distanceUnitFor`
 * and `elevationUnitFor` in `./profile` resolve from this.
 */
export type UnitLength = (typeof UNIT_LENGTHS)[number];

/**
 * UNIT_PACES lists the forms a travel rate can be stated in: `"per-time"` (a speed, km/h or mph)
 * or `"per-distance"` (its reciprocal, minutes per kilometer or per mile).
 *
 * The system is not this preference's to choose: it still comes from `length`, so a rendering
 * is the product of the two preferences. Runners and hikers read a rate the second way, which is
 * why the form is a preference of its own rather than a consequence of the system. The wire is
 * unaffected: every rate on the contract is km/h.
 */
export const UNIT_PACES = ["per-time", "per-distance"] as const;

/**
 * UnitPace is the form a reader asked a travel rate in. `speedUnitFor` in `./profile` crosses it
 * with a {@link UnitLength} to resolve the `SpeedUnit` a rate is stated in.
 */
export type UnitPace = (typeof UNIT_PACES)[number];

/**
 * UNIT_SLOPES lists how a gradient can be stated: `"degrees"` (the angle) or `"percentage"` (the
 * rise over the run, in hundredths). Slopes are stored in degrees, so `"percentage"` is a tangent
 * away.
 */
export const UNIT_SLOPES = ["degrees", "percentage"] as const;

/**
 * UnitSlope is the unit a reader asked a gradient in. It is a unit as well as a preference, so
 * `SlopeUnit` extends it with the bare rise-over-run ratio geometry measures.
 */
export type UnitSlope = (typeof UNIT_SLOPES)[number];

/**
 * UNIT_TEMPERATURES lists the scales a temperature can be stated in: `"celsius"` or
 * `"fahrenheit"`. Overlay temperatures arrive in Celsius, so `"fahrenheit"` is a conversion.
 *
 * The scale is a preference of its own rather than a consequence of `length`: `formatTemperature`
 * in `./profile` reads it, and `unitVocabulary.test.ts` pins that it does, because a formatter
 * deriving the scale from the system leaves this preference stored and published with nothing
 * reading it.
 */
export const UNIT_TEMPERATURES = ["celsius", "fahrenheit"] as const;

/**
 * UnitTemperature is the scale a reader asked a temperature in, and the unit `convertTemperature`
 * takes.
 */
export type UnitTemperature = (typeof UNIT_TEMPERATURES)[number];
