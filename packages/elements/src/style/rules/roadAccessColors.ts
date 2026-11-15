/**
 * The colour and the glyph each kind of restricted stretch is drawn with, apart from the layers
 * that draw it: a surface telling about a stretch (a dialog, a legend) wears the same mark the
 * map does without reaching the map's layer builders.
 */

import type { RoadAccessKind } from "../../data/rules/roadAccess.js";

/**
 * roadAccessColors is the colour each kind of restricted stretch is drawn in: its stripes and
 * the disc of its icon.
 *
 * Typed against the kind vocabulary, so a kind the vocabulary gains is a missing key here rather
 * than a stretch drawn in no colour.
 */
export const roadAccessColors: Readonly<Record<RoadAccessKind, string>> = {
  forbidden: "#e03131",
  "local-access": "#0c8599",
  permit: "#9c36b5",
  private: "#e8590c",
  restricted: "#495057",
  service: "#1971c2",
};

/**
 * roadAccessGlyph names the glyph a kind's warning icon carries: `road-access-` followed by the
 * kind, the marker vocabulary's name for it, so no renderer spells the kind twice.
 */
export const roadAccessGlyph = (kind: RoadAccessKind): string => `road-access-${kind}`;
