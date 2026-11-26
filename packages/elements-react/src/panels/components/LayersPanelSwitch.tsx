import { memo } from "react";

import type { LayersPanelChoice, LayersPanelRow } from "@mountaya/elements/layers";

import { Glyph } from "../../primitives/components/Glyph.js";

/** The props of {@link LayersPanelSwitch}: one enrichment, and the press that toggles it. */
export interface LayersPanelSwitchProps {
  readonly checked: boolean;
  readonly label: string;
  /** The word of the badge a locked switch carries. */
  readonly lockedLabel: string;
  /** Whether the switch shows its lock: `lock` for an entry out of the viewer's reach. */
  readonly mark: LayersPanelRow["mark"];
  /** Called with the switch's choice, slug and mark. One identity for the panel's life. */
  readonly onSelect: (
    choice: LayersPanelChoice,
    slug: string,
    mark: LayersPanelRow["mark"],
  ) => void;
  /** Handed back to `onSelect`, so one handler serves every switch of the panel. */
  readonly slug: string;
}

/**
 * LayersPanelSwitch is one enrichment of the panel: its name, and a switch that turns it on and
 * off by itself.
 *
 * A native checkbox with the switch role, inside a `<label>`: an enrichment stacks over whatever
 * is drawn, so it is announced as a switch, on or off, never as one of a group's choices. The
 * input is visually hidden rather than removed, so it keeps the keyboard, and the track beside the
 * name is drawn from the state the label carries. A checkbox fires `change` on every press, so no
 * repeat press needs reporting.
 *
 * Memoized, and handed what compares by value and the panel's one handler, so a press renders the
 * switch it toggled and no other.
 */
export const LayersPanelSwitch = memo(function LayersPanelSwitch({
  checked,
  label,
  lockedLabel,
  mark,
  onSelect,
  slug,
}: LayersPanelSwitchProps) {
  return (
    <label className="mtya-layer-switch" data-checked={checked}>
      <input
        // Stated beside `checked`, which a native checkbox carries already, for the reader that
        // reads a switch's state from the attribute alone.
        aria-checked={checked}
        checked={checked}
        className="mtya-option-input"
        onChange={() => onSelect("enrichment", slug, mark)}
        role="switch"
        type="checkbox"
      />
      <span className="mtya-option-label">{label}</span>
      {/* A separator, so a locked switch reads "Hillshade Locked" and not one word. */}{" "}
      {mark === "lock" ? (
        <>
          <span className="mtya-badge">{lockedLabel}</span>
          <Glyph name="locked" size={14} />
        </>
      ) : null}
      <span aria-hidden="true" className="mtya-switch-track">
        <span className="mtya-switch-thumb" />
      </span>
    </label>
  );
});
