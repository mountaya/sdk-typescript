import type { UnitLength, UnitPace, UnitSlope, UnitTemperature } from "../../rules/types.js";
import type { StudioStrings } from "./en.js";

/**
 * UnitCopy is the `preferences.units` slice these builders read, and nothing else.
 *
 * Narrow rather than the whole bundle for the reason the bundle itself is split from the
 * elements' strings: a builder that names the whole of the copy to reach a handful of keys is
 * harder to read for nobody's benefit, and a reader of this signature learns exactly which copy
 * moves it.
 */
export type UnitCopy = StudioStrings["preferences"]["units"];

/**
 * UnitOption is one selectable unit in a unit picker: the localized `name` shown
 * below the card, the `symbol` shown as the card's media (°, %, km, …), and the
 * domain `value` dispatched on selection. The value defaults to a plain string so
 * a grid can hold mixed unit families through `UnitOption`, while each builder
 * narrows it to its own unit union (UnitOption&lt;UnitLength&gt; and friends).
 */
export interface UnitOption<V extends string = string> {
  name: string;
  symbol: string;
  value: V;
}

/**
 * lengthUnitOptions builds the metric/imperial length options from the shared
 * preferences unit copy, the same `preferences.units.*` keys the preferences
 * panel and the overlay step render. It is a pure function of the copy (not a
 * hook), so the same array drives any unit grid and stays unit-testable without
 * a React tree.
 */
export const lengthUnitOptions = (units: UnitCopy): readonly UnitOption<UnitLength>[] => [
  {
    name: units.metric.name,
    symbol: units.metric.symbol,
    value: "metric",
  },
  {
    name: units.imperial.name,
    symbol: units.imperial.symbol,
    value: "imperial",
  },
];

/**
 * paceUnitOptions builds the speed/pace options (the FORM a travel rate is stated in)
 * from the shared preferences unit copy. Pure, like lengthUnitOptions.
 *
 * It is the one builder that takes a SECOND preference, and it has to: this choice does not
 * pick a unit, it picks a form, and the unit that form resolves to is the product of this
 * choice and `length`. So the card states what the reader will actually see (`km/h` and
 * `min/km` for a metric reader, `mph` and `min/mi` for an imperial one) rather than listing
 * both systems and leaving them to work out which half applies to them.
 *
 * Naming both (`km/h · mph`) would be wrong for a second reason beyond the noise: it reads as
 * a second, contradicting way to ask for imperial, on a card that cannot change the system at
 * all.
 *
 * @param units The `preferences.units` copy the cards are worded from.
 * @param length The reader's length system, which picks the symbol each card states.
 * @returns The per-time card, then the per-distance card.
 */
export const paceUnitOptions = (
  units: UnitCopy,
  length: UnitLength,
): readonly UnitOption<UnitPace>[] => {
  const imperial = length === "imperial";

  return [
    {
      name: units.perTime.name,
      symbol: imperial ? units.perTime.symbolImperial : units.perTime.symbol,
      value: "per-time",
    },
    {
      name: units.perDistance.name,
      symbol: imperial ? units.perDistance.symbolImperial : units.perDistance.symbol,
      value: "per-distance",
    },
  ];
};

/**
 * slopeUnitOptions builds the degrees/percentage slope options from the shared
 * preferences unit copy. Pure, like lengthUnitOptions.
 */
export const slopeUnitOptions = (units: UnitCopy): readonly UnitOption<UnitSlope>[] => [
  {
    name: units.degrees.name,
    symbol: units.degrees.symbol,
    value: "degrees",
  },
  {
    name: units.percentage.name,
    symbol: units.percentage.symbol,
    value: "percentage",
  },
];

/**
 * temperatureUnitOptions builds the celsius/fahrenheit options from the shared
 * preferences unit copy. Pure, like lengthUnitOptions. The preferences panel is the one
 * picker of a temperature unit, and the builder sits beside its siblings so another
 * temperature picker reuses the same copy.
 */
export const temperatureUnitOptions = (units: UnitCopy): readonly UnitOption<UnitTemperature>[] => [
  {
    name: units.celsius.name,
    symbol: units.celsius.symbol,
    value: "celsius",
  },
  {
    name: units.fahrenheit.name,
    symbol: units.fahrenheit.symbol,
    value: "fahrenheit",
  },
];
