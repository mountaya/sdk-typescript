import { type MantineTheme, MantineThemeContext, useSafeMantineTheme } from "@mantine/core";
import { type ReactNode, useCallback, useMemo, useState } from "react";

import { STUDIO_PORTAL_CLASS } from "../rules/mountayaStudioTheme.js";

/**
 * mintScopeNode answers the node one scope's surfaces are drawn in, or `null` where there is no
 * document to make it in, as on a server.
 *
 * Made ahead of the scope's first render, so a surface that is open in that render is handed the
 * node it lands in. It lays out as `display: contents`, as the node around it does, so it is no
 * box of the studio's root while it holds nothing.
 */
const mintScopeNode = (): HTMLDivElement | null => {
  if (typeof document === "undefined") {
    return null;
  }

  const node = document.createElement("div");
  node.style.display = "contents";

  return node;
};

/** StudioPortalScopeProps carry the studio the scope encloses. */
export interface StudioPortalScopeProps {
  /** The studio's own content: every surface inside it portals into this scope's node. */
  readonly children?: ReactNode | undefined;
}

/**
 * StudioPortalScope gives one studio a portal node of its own, and points every menu, modal and
 * tooltip drawn inside it at that node.
 *
 * Mount it inside the studio's root, around the studio's content. `<MountayaStudioHost>` mounts
 * one. A portalled surface is drawn outside the tree that styles it, so it has to land in a node
 * under the root that carries the tokens and the colour scheme.
 * {@link mountayaStudioTheme} names that node by class, which
 * Mantine resolves against the whole document: the first match, whichever studio it belongs to.
 * With two studios on one page, an editor beside an embed preview say, the second studio's
 * surfaces are then drawn under the first one's scheme and tokens. The scope makes a node of its
 * own inside the one that carries the class, and hands every surface inside it that node, so
 * each studio's surfaces stay in its own root. That holds for two studios in one React root, in
 * two roots, and in two roots hydrated from a server's markup.
 *
 * A root with no scope keeps the class the theme states, which is enough for a page that draws
 * one studio in the document itself.
 *
 * The node is handed over as an element and never named by a selector. A selector is resolved
 * against the document, which reaches into no shadow root and no other document, and Mantine
 * draws a surface whose selector matches nothing in a node it attaches nowhere. An element is
 * found by nobody, so a studio drawn inside a shadow root keeps its surfaces inside it.
 *
 * The scope states the element in a theme it builds itself: the enclosing theme, with the
 * target of `Portal` restated beside whatever defaults that theme states for it. It is handed
 * to no `MantineThemeProvider`, because Mantine folds a nested theme into the enclosing one
 * member by member, and an element folded over the class the published theme states does not
 * survive it. A theme nested inside the scope folds over this one as over any other: a default
 * it states for `Portal` is added, and a selector it states as the target is the one its own
 * surfaces follow. An element stated there does not survive the fold, so a tree inside the
 * studio that sends its surfaces elsewhere names its node by a selector.
 *
 * @example
 * ```tsx
 * import type { ReactNode } from "react";
 *
 * declare const studio: ReactNode;
 *
 * const root = (
 *   <div className="mtya-studio">
 *     <StudioPortalScope>{studio}</StudioPortalScope>
 *   </div>
 * );
 * ```
 */
export const StudioPortalScope = ({ children }: StudioPortalScopeProps) => {
  const [node] = useState(mintScopeNode);

  const enclosing = useSafeMantineTheme();

  // On a server there is no node, and the enclosing theme stands as it is: nothing portals there.
  const theme = useMemo<MantineTheme>(() => {
    if (node === null) {
      return enclosing;
    }

    // What the enclosing theme states for `Portal`, read as Mantine reads it: as it is, or as
    // what it answers for the theme where it is a function.
    const portal = enclosing.components.Portal;
    const stated: unknown = portal?.defaultProps;
    const defaults: unknown = typeof stated === "function" ? stated(enclosing) : stated;

    return {
      ...enclosing,
      components: {
        ...enclosing.components,
        Portal: {
          ...portal,
          defaultProps: { ...(typeof defaults === "object" ? defaults : null), target: node },
        },
      },
    };
  }, [enclosing, node]);

  // The scope's node is put in the document by a ref and drawn by no element of the render. A
  // server made none, so its markup and the render that hydrates it state the same empty node,
  // and the scope's own is added once that node is in the document. A surface drawn into it
  // ahead of that is kept: it is in the document with the node.
  const holdNode = useCallback(
    (holder: HTMLDivElement | null) => {
      if (holder === null || node === null) {
        return undefined;
      }

      holder.append(node);

      return () => node.remove();
    },
    [node],
  );

  return (
    <>
      {/* Empty in the markup, and ahead of the content: it carries the class the published
          theme names, and it holds the scope's own node. */}
      <div className={STUDIO_PORTAL_CLASS} ref={holdNode} />
      <MantineThemeContext value={theme}>{children}</MantineThemeContext>
    </>
  );
};
