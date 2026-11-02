import type { ReactNode } from "react";

import { Glyph } from "../../primitives/components/Glyph.js";
import type { TableStrings } from "../../rules/strings.js";

/**
 * tableClimb draws one climb figure of a table row, marked by an arrow rather than by a sign.
 *
 * `↗1,531 m ↘1,408 m` rather than `+1,531 m · -1,408 m`. The arrow says which direction the
 * meters went without a reader having to notice a character that is one pixel wide, it
 * survives being read in a language that puts the sign on the other end of the number, and it
 * matches the chips under the chart: one vocabulary, both renderings. Its name, `table.ascent`
 * or `table.descent`, is what says the direction to a screen reader.
 *
 * Both figures come off the wire POSITIVE, so nothing is negated here: a minus in front of a
 * loss under a downward arrow states the same thing twice.
 *
 * The segment table and the waypoint table both draw their climbs through it, so the two name
 * and mark an ascent alike. A figure the row does not have (`value` is `""`) draws nothing, so
 * no arrow stands over an empty value.
 */
export const tableClimb = (
  table: TableStrings,
  direction: "ascent" | "descent",
  value: string,
): ReactNode =>
  value === "" ? null : (
    <span className="mtya-table-climb" key={direction}>
      <Glyph label={table[direction]} name={direction} size={12} />
      {value}
    </span>
  );
