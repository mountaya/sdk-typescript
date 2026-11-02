import type { ReactNode } from "react";

import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/** The props of `ItinerarySegmentTable.Toolbar`: what the strip holds, and its class and style. */
export interface ItinerarySegmentTableToolbarProps {
  readonly children?: ReactNode;
  readonly className?: string | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItinerarySegmentTableToolbar is a styled strip above the table, and nothing else.
 *
 * A slot rather than a set of widgets, and the omission is a decision rather than a gap. Which
 * rows appear is `segments`; which columns appear is `columns`. A filter-chip row and a column
 * toggle would be a second way to spell props the caller already holds, and the two would then
 * have to agree with each other. A download menu is application data (what formats, what
 * happens on pick), and `DownloadControl` from `@mountaya/elements-react` is the control that
 * asks the caller for it.
 *
 * No `role="toolbar"`: that role promises arrow-key navigation among children this element does
 * not know, and a promise a container cannot keep is worse for a reader than no promise at all.
 */
export const ItinerarySegmentTableToolbar = ({
  children,
  className,
  style,
}: ItinerarySegmentTableToolbarProps) => {
  const rootStyle = useMountayaTokenStyle(style);

  return (
    <ElementTokenScope>
      <div className={cx("mtya-table-toolbar", className)} style={rootStyle}>
        {children}
      </div>
    </ElementTokenScope>
  );
};
