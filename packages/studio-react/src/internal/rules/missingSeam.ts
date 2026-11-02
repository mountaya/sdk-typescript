import { MountayaElementsError } from "@mountaya/elements/errors";

/**
 * Where a refused hook sends the reader: the component to mount, and the prop to pass it when
 * the seam is a prop rather than the component's existence.
 */
interface MissingSeamFix {
  /** The component to mount above the caller. */
  readonly component: string;
  /** The prop that component needs, when mounting it is not enough on its own. */
  readonly prop?: string | undefined;
}

/**
 * missingSeam builds the sentence a hook throws when the seam it reads is not above it.
 *
 * One shape for every refusal in this package, because the message IS the developer experience
 * here: a hook that refuses gives back nothing else. It names which hook refused, which component
 * supplies what it wanted, and which prop of that component carries it. A message that said only
 * "must be used inside a StudioProvider" would send a reader looking for a component they had
 * already mounted, when what is missing is a prop on it.
 *
 * The component named is the one a consumer actually mounts. `MountayaStudioHost` mounts every
 * provider in this package, so a message naming an inner provider is accurate and useless to
 * the consumer who mounted the host and passed the wrong prop.
 */
export const missingSeam = (hook: string, fix: MissingSeamFix): MountayaElementsError =>
  new MountayaElementsError(
    fix.prop === undefined
      ? `${hook} was called outside <${fix.component}>. Mount one above it.`
      : `${hook} needs <${fix.component}> above it, carrying \`${fix.prop}\`.`,
  );
