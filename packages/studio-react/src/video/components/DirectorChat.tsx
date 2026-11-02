import { Stack } from "@mantine/core";

import { ChatComposer } from "../../agent/components/ChatComposer.js";
import { ChatTranscript } from "../../agent/components/ChatTranscript.js";
import { useShallowSelector } from "../../headless/hooks/useShallowSelector.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useDirectorChat, useDirectorStore } from "../providers/DirectorChatProvider.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["director", "prompt"] as const;

/**
 * DirectorComposer is the director chat's input: the shared ChatComposer (the
 * same bordered frame, keyboard hint, and circular send the studio co-pilot
 * mounts, so the two assistants read as one product) wired to the director
 * session. Sending routes the trimmed instruction through the provider's submit,
 * which opens or continues the director run; while the director drives the camera
 * the send control is the run's Stop, and Enter is inert so a user cannot stack a
 * second instruction mid-flight. Failures live in the transcript's error lane, so
 * the composer carries no error line of its own. The draft is transient input
 * owned by the composer, so no keystroke reaches this surface or the store.
 */
const DirectorComposer = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const { directing, stop, submit } = useDirectorChat();

  return (
    <ChatComposer
      onSend={submit}
      onStop={stop}
      placeholder={words.director.placeholder}
      running={directing}
      stopLabel={words.director.stop}
    />
  );
};

/**
 * TRANSCRIPT_MAX_HEIGHT bounds the director conversation inside the Camera rail:
 * the chat grows with its turns up to this, then scrolls internally, so the rail
 * keeps its rhythm however long the direction session runs.
 */
const TRANSCRIPT_MAX_HEIGHT = 240;

/**
 * DirectorChat is the in-wizard AI director surface: the shared ChatTranscript
 * (the SAME role-structured view the studio co-pilot renders: markdown replies,
 * error turns in the assistant's lane, permanent tool-activity rows, and the
 * thinking dots while a turn streams, bounded to the rail's height) over the
 * composer. The live camera-verb summary lives on the stage's directing
 * indicator; in the rail, the permanent activity rows ARE the history, so no
 * extra live line repeats them. It reads its slices through the provider/store
 * with narrow selectors, so a streaming token re-renders the narrowest view.
 * This surface is the seam the wizard mounts into the Camera step's director
 * slot for a viewer granted `video-organization-modes`, once the itinerary's organization has an
 * AI provider configured.
 */
export const DirectorChat = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const { directing } = useDirectorChat();
  const transcript = useDirectorStore(useShallowSelector((store) => store.transcript));

  return (
    <Stack gap="sm" mt="md">
      {/* No slots: the director's bus holds camera verbs alone, so its runs cannot ask a
          structured question, suggest a route, or park on a destructive-tool approval,
          and it collects no ratings. Mounting none is the surface stating that, and
          the shared view refuses a turn kind whose slot is absent rather than rendering
          its card read-only, so the claim is checked instead of assumed. */}
      <ChatTranscript
        emptyHint={words.director.emptyHint}
        entries={transcript}
        maxHeight={TRANSCRIPT_MAX_HEIGHT}
        running={directing}
      />
      <DirectorComposer />
    </Stack>
  );
};
