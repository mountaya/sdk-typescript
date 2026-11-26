import { useMountayaPanelTitle } from "../providers/panelTitle.js";

/**
 * PanelTitle is the title row of a panel a control opened: the control's own label, held at the
 * top while the rows scroll under it, as the map studio's panels show theirs.
 *
 * Hidden from assistive technology, because the group the control opens is already named by the
 * same label: read twice, it would be the panel's name and then a stray line of text.
 */
export const PanelTitle = () => {
  const title = useMountayaPanelTitle();

  return title === null ? null : (
    <p aria-hidden="true" className="mtya-panel-title">
      {title}
    </p>
  );
};
