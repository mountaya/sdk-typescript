import { memo, useState } from "react";

import type { LayersPanelChoice, LayersPanelRow } from "@mountaya/elements/layers";

import { Glyph } from "../../primitives/components/Glyph.js";

/** The props of {@link LayersPanelCard}: one entry of a card grid, and the press that takes it. */
export interface LayersPanelCardProps {
  /** The choice of the card's section, which a press hands on: `terrain` or `overlay`. */
  readonly choice: Exclude<LayersPanelChoice, "enrichment">;
  readonly checked: boolean;
  /** Groups the cards that replace one another. */
  readonly group: string;
  readonly label: string;
  /** The word a locked card is announced with after its name. */
  readonly lockedLabel: string;
  /** Whether the card shows its lock: `lock` for an entry out of the viewer's reach. */
  readonly mark: LayersPanelRow["mark"];
  /** Called with the card's choice, slug and mark. One identity for the panel's life. */
  readonly onSelect: (
    choice: LayersPanelChoice,
    slug: string,
    mark: LayersPanelRow["mark"],
  ) => void;
  /** The URL of the layer's picture, or undefined where the host has none for it. */
  readonly picture: string | undefined;
  /** Handed back to `onSelect`, so one handler serves every card of the panel. */
  readonly slug: string;
}

/**
 * LayersPanelCard is one layer of a card grid: its picture above its name, as a radio of the
 * grid's group.
 *
 * A native radio inside a `<label>`, as `OptionRow` is and for its reasons: the grid's group
 * brings the arrow keys and the checked state with it, and the input is visually hidden rather
 * than removed, so the cards stay on the keyboard. The label paints the ring while the input holds
 * the keyboard's focus.
 *
 * The picture is decoration beside a name that says the same thing, so it carries no text of its
 * own: the card's accessible name is the layer's name, and a locked card's is the name and then
 * the locked word, separated, so it is not read as one word. With no picture, or one that fails to
 * load, the media slot draws a neutral placeholder: a broken image tells a reader something is
 * wrong with the map, where nothing is.
 *
 * A radio reports a repeat press as well as a change, as `OptionRow` does: a classic overlay is
 * cleared by pressing its card again, and a radio fires no `change` for that press.
 *
 * Memoized, and handed what compares by value and the panel's one handler, so a selection renders
 * the cards it changed and no other.
 */
export const LayersPanelCard = memo(function LayersPanelCard({
  checked,
  choice,
  group,
  label,
  lockedLabel,
  mark,
  onSelect,
  picture,
  slug,
}: LayersPanelCardProps) {
  // The picture that failed to load, so a new one is tried and the failed one is not again.
  const [failed, setFailed] = useState<string | null>(null);
  const shown = picture !== undefined && picture !== "" && picture !== failed ? picture : null;
  const locked = mark === "lock";

  return (
    <label
      className="mtya-layer-card"
      data-checked={checked}
      data-locked={locked ? "true" : undefined}
    >
      <input
        checked={checked}
        className="mtya-option-input"
        name={group}
        onChange={() => onSelect(choice, slug, mark)}
        onClick={() => {
          // Only the repeat press: the RENDERED `checked`, since by the time a click lands on a
          // card that was not selected the browser has checked its radio already.
          if (checked) {
            onSelect(choice, slug, mark);
          }
        }}
        type="radio"
      />
      <span aria-hidden="true" className="mtya-layer-card-media">
        {shown === null ? (
          <span className="mtya-layer-card-placeholder">
            <Glyph name="layers" size={18} />
          </span>
        ) : (
          <img
            alt=""
            className="mtya-layer-card-picture"
            draggable={false}
            onError={() => setFailed(shown)}
            src={shown}
          />
        )}
        {locked ? (
          <span className="mtya-layer-card-lock">
            <Glyph name="locked" size={12} />
          </span>
        ) : null}
      </span>
      <span className="mtya-layer-card-name">{label}</span>
      {locked ? (
        <>
          {" "}
          <span className="mtya-visually-hidden">{lockedLabel}</span>
        </>
      ) : null}
    </label>
  );
});
