import { createContext, type ReactNode, type RefObject, use } from "react";

/**
 * StudioEditorRootContext carries the element a mounted studio marks as its editor root, as the
 * ref the studio attaches to it.
 *
 * A ref and no element, because the studio that renders the root is also the component that
 * runs the map hooks, and a hook reads the context of whatever renders it: the provider sits one
 * component above the element it names, so what it can hand down is where the element will be.
 * An effect reads `current` once the tree has committed, which is when a tooltip is mounted.
 *
 * Null outside a studio of this package: a consumer that runs the map hooks around a root of
 * its own marks that root, and the hooks find it in the document.
 */
const StudioEditorRootContext = createContext<RefObject<HTMLElement | null> | null>(null);

/**
 * StudioEditorRootProvider states the editor root of the studio that mounts it to every hook
 * beneath, so a surface that mounts something in the root mounts it in this studio's and never
 * in another's.
 *
 * `MountayaStudio` and `MountayaStudioViewer` each mount one. It is no published name: a second
 * studio on a page is two mounts of those components, each with its own.
 */
export const StudioEditorRootProvider = ({
  children,
  rootRef,
}: {
  readonly children: ReactNode;
  /** The ref the studio attaches to the element that carries the editor root attribute. */
  readonly rootRef: RefObject<HTMLElement | null>;
}) => <StudioEditorRootContext value={rootRef}>{children}</StudioEditorRootContext>;

/**
 * useStudioEditorRoot answers the ref of the editor root the studio above states, or null where
 * no studio of this package is mounted above the caller.
 *
 * Read `current` in an effect or a handler, never during render: the element is attached when
 * the studio commits.
 */
export const useStudioEditorRoot = (): RefObject<HTMLElement | null> | null =>
  use(StudioEditorRootContext);
