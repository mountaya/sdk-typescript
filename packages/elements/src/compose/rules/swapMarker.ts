/**
 * The mark a base-map switch writes onto the style it is about to leave, so MapLibre always
 * answers the switch, and the wrap that keeps a caller's `transformStyle` from reading it.
 */

import type { TransformStyleFunction } from "maplibre-gl";

/**
 * The source a base-map switch writes onto the style it is about to leave, which holds nothing
 * and no layer draws from.
 *
 * MapLibre applies a switch as a diff against the style on the map, and a diff that holds no
 * operation changes nothing and fires nothing: no `style.load`, no `styledata`, no error. A
 * switch to the document already shown would wait on that silence for good, and every write
 * held for the next style with it. No document a switch asks for holds this source, and a
 * caller's `transformStyle` reads the style before without it ({@link withoutSwapMarker}), so
 * the diff always holds the one operation that removes it, and the switch is answered.
 */
export const SWAP_MARKER_SOURCE = "mountaya-swap";

/**
 * withoutSwapMarker wraps a caller's `transformStyle` so the style it reads as `previous` is the
 * one on the map less {@link SWAP_MARKER_SOURCE}, and so a throw of the hook never reaches
 * MapLibre.
 *
 * MapLibre hands the hook the style on the map as it serializes it, the marker a switch has just
 * written included. A hook that carries every source of that style over would keep the marker
 * in the style that arrives, where the next switch finds it already written and a switch to the
 * document shown is met with silence again.
 *
 * MapLibre calls the hook inside the diff it applies a switch as, and catches what it throws
 * there: it drops the style it had, builds the next from scratch and calls the hook again on a
 * frame of its own, where a second throw is dropped. The map is then left with no layer and a
 * style that never loads, and nothing is fired. So a throw is caught here. MapLibre is handed
 * the style it had back, less the marker, which it applies as the one operation that removes
 * the marker and answers with a `style.load`, and `onThrow` is told what the hook threw.
 *
 * @param transformStyle The caller's hook.
 * @param onThrow Told what the hook threw, and whether MapLibre was handed the style it had
 *   back. With no style before, there is none to hand back, and the document asked for goes in
 *   as it was fetched.
 */
export const withoutSwapMarker =
  (
    transformStyle: TransformStyleFunction,
    onThrow: (thrown: unknown, handedBack: boolean) => void,
  ): TransformStyleFunction =>
  (previous, next) => {
    const before =
      previous?.sources[SWAP_MARKER_SOURCE] === undefined
        ? previous
        : {
            ...previous,
            sources: Object.fromEntries(
              Object.entries(previous.sources).filter(([id]) => id !== SWAP_MARKER_SOURCE),
            ),
          };

    try {
      return transformStyle(before, next);
    } catch (thrown) {
      onThrow(thrown, before !== undefined);

      return before ?? next;
    }
  };
