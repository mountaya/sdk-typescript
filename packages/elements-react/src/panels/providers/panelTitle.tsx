import { createContext, type ReactNode, use } from "react";

/** The title of the panel being drawn, or null for a panel no control opened. */
const PanelTitleContext = createContext<string | null>(null);

/** PanelTitleScopeProps are the title a control gives its panel and the panel it wraps. */
interface PanelTitleScopeProps {
  readonly children: ReactNode;
  readonly title: string;
}

/**
 * PanelTitleScope gives the panel it wraps a title: the label of the control that opened it,
 * which the map studio's floating panels show above their rows.
 *
 * It renders no element of its own. A panel mounted on its own, in a sidebar or a drawer, stands
 * under no scope and draws no title, since the page around it already names it.
 */
export const PanelTitleScope = ({ children, title }: PanelTitleScopeProps) => (
  <PanelTitleContext value={title}>{children}</PanelTitleContext>
);

/** useMountayaPanelTitle answers the title the panel being drawn shows, or null for none. */
export const useMountayaPanelTitle = (): string | null => use(PanelTitleContext);
