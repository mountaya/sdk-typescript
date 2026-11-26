/**
 * `@mountaya/elements-react/headless`: the context these elements read, and the lifecycle
 * primitives they are built on, with no renderer attached.
 *
 * A provider paints nothing. It supplies the glyph sets, the strings, the locale, the design
 * tokens and the paint overrides that every element below it reads, and supplying them is not
 * drawing them, so the entry that hands a consumer the provider does not have to be the entry
 * that brings MapLibre.
 *
 * **That distinction is what the entry is for.** `@mountaya/studio-react/headless` publishes a
 * studio with no markup of any kind, and a consumer wiring their own markup still has to mount
 * a provider to give a glyph somewhere to come from. A provider reachable only from this
 * package's root would make that consumer resolve a WebGL renderer to supply a glyph set: the
 * exact cost the headless split exists to avoid, paid one level down where nobody looks for it.
 *
 * `useMountayaMap` is here too and is the one member that is about a map: it answers with the
 * renderer's facade if the provider was given one. It costs this entry nothing, because the
 * facade is a type and types erase: a consumer who never passes a `map` never resolves one.
 *
 * The primitives are published for the reason the studio's are: this package is built on
 * them, a consumer wiring their own markup needs the same behaviour, and each encodes a
 * decision a three-line reimplementation gets wrong. The latest-ref write happens as the render
 * commits, so a render React throws away never reaches a handler; the bundle fold compares
 * overrides by value, so a caller passing a fresh object literal every render does not re-resolve
 * a vocabulary.
 *
 * `useOpenerFocus` is here for a consumer's own dialogs, and for the studio's dialog shells,
 * which import it from this entry. It names no renderer and no design system, so it costs a
 * consumer who mounts no map nothing they would not want, and one module answers for every
 * dialog of a page: dialogs that close together hand the focus back in the order they opened,
 * whichever shell drew each.
 */

export { useLatestRef } from "./hooks/useLatestRef.js";
export { useOpenerFocus } from "./hooks/useOpenerFocus.js";
export {
  sameOverrides,
  sameWording,
  useSettledBundle,
  useStableBundle,
} from "./hooks/useStableBundle.js";
export {
  MountayaElementsProvider,
  type MountayaElementsProviderProps,
  useMountayaClient,
  useMountayaClock,
  useMountayaControlIcons,
  useMountayaLanguage,
  useMountayaLocale,
  useMountayaMap,
  useMountayaMarkerIcons,
  useMountayaPaint,
  useMountayaStrings,
  useMountayaTokens,
  useMountayaUiIcons,
} from "./providers/MountayaElementsProvider.js";
