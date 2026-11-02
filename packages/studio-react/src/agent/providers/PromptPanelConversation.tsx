import { Box, Divider } from "@mantine/core";
import { type CSSProperties, createContext, type ReactNode, use } from "react";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { missingSeam } from "../../internal/rules/missingSeam.js";
import { ChatComposer } from "../components/ChatComposer.js";
import { CopilotTranscript } from "../components/CopilotTranscript.js";
import { useAgentThreads } from "./AgentThreadsProvider.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock", "copilot", "prompt", "tabs"] as const;

/**
 * conversationStyle makes the conversation body a full-height flex column so the
 * transcript fills the space between the panel header and the composer and the
 * composer pins to the bottom. Hoisted so the object is a stable reference across
 * renders; Mantine has no prop for this flex layout.
 */
const conversationStyle = {
  display: "flex",
  flex: 1,
  flexDirection: "column",
  minHeight: 0,
} satisfies CSSProperties;

/**
 * transcriptRegionStyle gives the transcript the column's remaining height and a
 * zero min-height so its inner ScrollArea scrolls rather than pushing the composer
 * off the bottom. Hoisted so the object is a stable reference across renders.
 */
const transcriptRegionStyle = { flex: 1, minHeight: 0 } satisfies CSSProperties;

/**
 * PromptPanelContextValue is the shared state every panel sub-component reads from
 * the panel: the `onSend` handler bound to the active chat (handed the trimmed
 * draft), the live `running` flag that morphs the send control into a Stop and
 * keeps Enter inert while a turn streams, and the resource-specific composer
 * `placeholder` (the panel resolves the concrete itinerary vs zone example, or the
 * generic default when no resource is open). Threaded through one context so a
 * sub-component reads exactly the slice it renders and no prop drilling crosses the
 * mode boundary. The transcript reads the run's live activity and error turns from
 * the store directly, so neither is on this context.
 *
 * The textarea draft is deliberately absent. It changes on every keystroke, and
 * anything on this context is read by the conversation body, so carrying it here
 * would re-render the whole transcript per character. It lives in the composer, the
 * one component that renders it.
 */
export interface PromptPanelContextValue {
  /** Sends the reader's trimmed message: it opens the conversation's run, or continues it. */
  readonly onSend: (message: string) => void;
  /** The composer's example prompt, shown while its draft is empty. */
  readonly placeholder: string;
  /** Whether the conversation's turn is streaming, which turns the send control into Stop. */
  readonly running: boolean;
}

const PromptPanelContext = createContext<PromptPanelContextValue | null>(null);

/** PromptPanelProviderProps carry the panel's shared state to what is drawn inside it. */
interface PromptPanelProviderProps {
  /** The parts of the panel, and every node a host places among them. */
  readonly children?: ReactNode | undefined;
  /**
   * The state the parts read through {@link usePromptPanel}. Hand over one object until a
   * member changes: every reader re-renders when its identity does.
   */
  readonly value: PromptPanelContextValue;
}

/**
 * PromptPanelProvider supplies a prompt panel's shared state to everything drawn inside it.
 *
 * The studio's co-pilot panel (`CopilotPanel`) mounts one around its header and its body, and
 * the conversation body reads it through {@link usePromptPanel}.
 */
export const PromptPanelProvider = ({ children, value }: PromptPanelProviderProps) => (
  <PromptPanelContext value={value}>{children}</PromptPanelContext>
);

/**
 * usePromptPanel reads the shared state of the prompt panel it is called inside: the send
 * handler, the composer's placeholder and whether a turn is streaming.
 *
 * @returns The state the nearest {@link PromptPanelProvider} was handed.
 * @throws {MountayaElementsError} Outside a `<PromptPanelProvider>`, so a part never renders
 *   against a panel that is not there. `<CopilotPanel>` mounts one around everything it draws.
 */
export const usePromptPanel = (): PromptPanelContextValue => {
  const value = use(PromptPanelContext);
  if (!value) {
    throw missingSeam("usePromptPanel", { component: "PromptPanelProvider" });
  }

  return value;
};

/**
 * PromptPanelConversation renders the co-pilot's conversation body inside the
 * full-height panel: the role-structured transcript fills the space under the
 * header and scrolls (carrying the streamed reply, the permanent activity rows, the
 * thinking indicator, and any error turn), and a pinned footer carries the shared
 * ChatComposer, the bordered chat input both assistant surfaces mount, whose send
 * control morphs into the run's Stop while a turn streams and which owns its own
 * draft. It reads the panel's shared state (the running flag, the resource-specific
 * placeholder, and the send handler) through context, plus stopActive from the
 * threads provider.
 */
export const PromptPanelConversation = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const { onSend, placeholder, running } = usePromptPanel();
  const { stopActive } = useAgentThreads();

  return (
    // mantine:exempt (see conversationStyle): a full-height flex column so the
    // transcript fills and the composer pins to the bottom.
    <Box style={conversationStyle}>
      {/* mantine:exempt (see transcriptRegionStyle): the transcript takes the
          remaining height and scrolls internally under the pinned composer. */}
      <Box px="md" py="sm" style={transcriptRegionStyle}>
        <CopilotTranscript />
      </Box>
      <Divider />
      <Box p="md">
        <ChatComposer
          onSend={onSend}
          onStop={stopActive}
          placeholder={placeholder}
          running={running}
          stopLabel={words.agentLock.stop}
        />
      </Box>
    </Box>
  );
};
