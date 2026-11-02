import { Overlay } from "@mantine/core";
import type { ReactElement } from "react";

import { useDirectorChat } from "../providers/DirectorChatProvider.js";

/**
 * DirectingScrim is the bare dimming layer the wizard places over the Camera
 * step's mode cards while the director's run drives the Camera Plan, so a user
 * cannot re-pick a style mid-flight. It is intentionally Stop-less and
 * Paper-less: the single Stop (and the "directing…" cue) live on the persistent
 * preview stage's directing indicator, so this scrim only dims its anchor. It
 * reads the provider's live `directing` flag and fills its nearest positioned
 * ancestor (the Camera step wraps the mode cards in a relative box), leaving the
 * director chat below the anchor fully interactive. It renders nothing when idle
 * so the scrim leaves the tree entirely rather than relying on opacity.
 */
export const DirectingScrim = (): ReactElement | null => {
  const { directing } = useDirectorChat();

  if (!directing) {
    return null;
  }

  // The Overlay fills its nearest positioned ancestor (the Camera step's relative
  // box around the mode cards), dimming just those controls. The color is left at
  // the black default: the scrim wants neutral dimming, not a theme hue.
  return <Overlay backgroundOpacity={0.35} blur={1} />;
};
