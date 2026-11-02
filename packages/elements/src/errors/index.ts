/**
 * The error family, on an entry of its own because every other entry needs it.
 *
 * `MountayaElementsError` is package-level vocabulary rather than any one family's: the studio
 * bus throws it, a control throws it, and a chart's `useProfilePlot` throws it when it is
 * called outside its element. Catching it is how a consumer separates a misuse of this package
 * from every other failure in their program, so whichever entry they took, they need this one
 * name, which is the shape that belongs on a leaf of its own.
 *
 * A leaf, because a caller that only throws or catches one of these classes loads nothing else:
 * tree-shaking drops an unused graph from an ESM build and from nothing else, and a `require`,
 * a server render and a bundler-free dev server all evaluate whatever the entry reaches.
 *
 * The classes are declared in `errors/rules/errors.ts`, which every module that throws one
 * imports. This barrel is a view on it, the arrangement `barrelParity.test.ts` sanctions for a
 * subpath republishing a package-level symbol.
 */

export {
  errorFrom,
  MountayaElementsError,
  MountayaElementsForbiddenError,
  MountayaElementsNotFoundError,
  MountayaElementsRejectionError,
} from "./rules/errors.js";
