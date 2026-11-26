/**
 * `@mountaya/elements/units`: every unit conversion the SDK makes, with no renderer attached.
 *
 * The factors, the conversions and the unit ids a distance, a speed, a duration, a temperature, a
 * gradient, an amount of data or a proportion is stated through, and the display preferences a
 * reader states about them. Nothing here formats: `./profile` states a converted value for a
 * reader, on top of this entry.
 *
 * One home rather than a copy per surface, because a restated factor is a restated decision: a
 * foot rounded to 3.28084 per meter makes a mile 5,280.0002 feet. The package root mirrors this
 * entry, and `@mountaya/studio`, `@mountaya/studio-react` and a port read their factors from it.
 */

export {
  convertDataSize,
  convertDuration,
  convertLength,
  convertProportion,
  convertSlope,
  convertSpeed,
  convertTemperature,
  type DataSizeUnit,
  DEGREES_PER_TURN,
  DEGREES_TO_RADIANS,
  type DurationUnit,
  isPaceUnit,
  type LengthUnit,
  METERS_PER_KILOMETER,
  MILLISECONDS_PER_SECOND,
  MINUTES_PER_HOUR,
  type ProportionUnit,
  RADIANS_TO_DEGREES,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  type SlopeUnit,
  type SpeedUnit,
} from "./rules/conversions.js";
export {
  type PreferenceChoice,
  type PreferenceField,
  type PreferenceOption,
  type PreferencePress,
  preferenceChoices,
  preferencePress,
} from "./rules/preferenceChoices.js";
export {
  UNIT_LENGTHS,
  UNIT_PACES,
  UNIT_SLOPES,
  UNIT_TEMPERATURES,
  type UnitLength,
  type UnitPace,
  type UnitSlope,
  type UnitTemperature,
} from "./rules/preferences.js";
