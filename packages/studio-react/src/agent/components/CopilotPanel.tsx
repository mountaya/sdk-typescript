import {
  ActionIcon,
  Box,
  Center,
  Indicator,
  Loader,
  MantineThemeProvider,
  Paper,
  Tooltip,
  Transition,
  VisuallyHidden,
} from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { type CSSProperties, type ReactNode, useCallback, useMemo } from "react";

import { copilotOrganizationId, SEARCH_TAB_ID, WITHHELD_TAB_ID } from "@mountaya/studio/agent";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { type StudioCopilotSeam, useCopilotAnswer } from "../../headless/providers/copilot.js";
import { useStudioDensity } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { SidenavContentHeader } from "../../panels/components/SidenavContentHeader.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import {
  iconSizes,
  STUDIO_COPILOT_PANEL_WIDTH,
  STUDIO_COPILOT_SLIDE_MS,
} from "../../rules/sizing.js";
import { densityThemes } from "../../theme/rules/density.js";
import { COPILOT_PANEL_Z_INDEX } from "../../theme/rules/zIndex.js";
import { useCopilotOpenOver } from "../hooks/useCopilotOpen.js";
import { useAgentThreads, useAgentThreadsStore } from "../providers/AgentThreadsProvider.js";
import {
  type PromptPanelContextValue,
  PromptPanelConversation,
  PromptPanelProvider,
} from "../providers/PromptPanelConversation.js";
import { drawsNothing } from "../rules/drawnNode.js";
import {
  CopilotNoAccessCard,
  CopilotNoResourceCard,
  CopilotPersonalResourceCard,
  CopilotSetupCard,
} from "./CopilotStates.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock", "copilot", "prompt", "tabs"] as const;

/**
 * panelStyle docks the co-pilot to the studio's left edge as a full-height column
 * that slides in over the map, matched to the studio sidenav's footprint. It is a flex
 * column so the header pins to the top and the body fills the rest. The slide
 * transform is layered on by the Transition; this holds the static anchor. Hoisted
 * so the object is a stable reference across renders; Mantine has no prop for a
 * full-height absolute anchor.
 */
const panelStyle = {
  // A right edge only, NOT a full `withBorder` box. A top border would seat the panel's
  // content 1px below the editor sidenav (which has none), nudging the shared header's
  // bottom divider off the editor's; the right edge is the only one that reads (against
  // the map), and the shadow carries the rest of the separation.
  borderInlineEnd: "1px solid var(--mantine-color-default-border)",
  bottom: 0,
  display: "flex",
  flexDirection: "column",
  left: 0,
  position: "absolute",
  top: 0,
  width: STUDIO_COPILOT_PANEL_WIDTH,
  zIndex: COPILOT_PANEL_Z_INDEX,
} satisfies CSSProperties;

/**
 * gatingRegionStyle gives a gating card the body's remaining height and scrolls it
 * when the viewport is short, so a tall card (the host's notice) never overflows the panel.
 * Hoisted so the object is a stable reference across renders.
 */
const gatingRegionStyle = { flex: 1, minHeight: 0, overflowY: "auto" } satisfies CSSProperties;

/**
 * ACTION_ICON_BOX pins the header's leading `agent` slot to the exact box of a default
 * (`size="md"`) Mantine ActionIcon (28px), the same control the itinerary editor's
 * header seats in its leading slot (the back arrow) and its `actions` slot (the
 * kebab). The shared header CSS positions the bottom divider at the tallest row
 * child plus fixed paddings, so seating the glyph in this exact box (rather than
 * letting a bare Indicator-wrapped svg set a shorter inline line box) keeps the
 * co-pilot divider flush with the editor's instead of 1-2px off.
 */
const ACTION_ICON_BOX = 28;

/** CopilotHeaderProps carry what the panel's header draws beside its fixed title. */
interface CopilotHeaderProps {
  /** Whether the active conversation's turn is streaming, which the status dot shows. */
  readonly activeRunning: boolean;
  /** The provider and model line under the title, or undefined where none is shown. */
  readonly description: string | undefined;
  /** Whether the withheld tab is the active one, which mutes the status dot. */
  readonly withheldTabActive: boolean;
  /** Returns the studio to Search, which slides the panel shut. */
  readonly onClose: () => void;
}

/**
 * CopilotHeader is the panel's header: the status glyph, the title, the provider and model line
 * and the close control. It reuses the itinerary editor's chrome so the two surfaces align.
 */
const CopilotHeader = ({
  activeRunning,
  description,
  onClose,
  withheldTabActive,
}: CopilotHeaderProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const reduceMotion = useReducedMotion();

  // The header's close control is withheld for as long as ANY chat is running, not just
  // the active one: closing returns to Search, which slides the panel (and the Stop
  // control inside it) out of reach, stranding the run with no way to end it.
  const agentDriving = useAgentDriving();

  return (
    <SidenavContentHeader
      actions={
        agentDriving ? (
          // Locked while any chat runs, and it says why: a dead close with only its
          // ordinary label reads as a broken control. The span shim restores the
          // hover surface a disabled ActionIcon swallows, focus reveals the
          // tooltip for a keyboard user, and the control's name is its content:
          // the label, then the reason through DisabledReason, as every disabled
          // control of the studio states it.
          <Tooltip
            events={{ focus: true, hover: true, touch: false }}
            label={words.copilot.closeLocked}
            withArrow
          >
            <span>
              <ActionIcon disabled variant="subtle">
                <Glyph name="close" size={iconSizes.md} />
                <VisuallyHidden>{words.copilot.close}</VisuallyHidden>
                <DisabledReason>{words.copilot.closeLocked}</DisabledReason>
              </ActionIcon>
            </span>
          </Tooltip>
        ) : (
          <ActionIcon aria-label={words.copilot.close} onClick={onClose} variant="subtle">
            <Glyph name="close" size={iconSizes.md} />
          </ActionIcon>
        )
      }
      // The provider·model line rides `description`, which the shared header
      // paints in the one dimmed flex line-box every panel's second line
      // resolves to: the same box the itinerary editor's activity·distance·
      // ascent line sits in. That is what keeps both title stacks, and so both
      // bottom dividers, on the same y.
      description={description}
      icon={
        // The status `agent` glyph is boxed to a default ActionIcon's 28px (see
        // ACTION_ICON_BOX) so the leading slot matches the editor header's
        // back arrow and the shared bottom divider lands on the same y. The
        // Indicator's dot is absolutely positioned, so it adds no height.
        <Center h={ACTION_ICON_BOX} w={ACTION_ICON_BOX}>
          <Indicator
            color={activeRunning ? "blue" : "teal"}
            disabled={withheldTabActive}
            // The dot keeps its live blue and drops only the pulse for a
            // reader who asked for less motion. The theme's
            // respectReducedMotion reaches Mantine's JS transitions, not the
            // CSS keyframes behind `processing`, so the guard belongs at the
            // prop.
            processing={activeRunning && !reduceMotion}
            size={7}
          >
            <Glyph name="agent" size={iconSizes.md} />
          </Indicator>
        </Center>
      }
      title={words.tabs.copilot}
    />
  );
};

/** CopilotAnswer is what the host's co-pilot seam answers for one organization. */
type CopilotAnswer = ReturnType<StudioCopilotSeam>;

/** CopilotGateInput is what decides the panel's body. */
interface CopilotGateInput {
  /** The host's co-pilot answer for the resource's organization. */
  readonly answer: CopilotAnswer;
  /** Whether the withheld tab is the active one. */
  readonly withheldTabActive: boolean;
  /**
   * The organization of the open editor resource, as `copilotOrganizationId` answers it: `null`
   * for a personal resource and `undefined` for nothing open.
   */
  readonly resourceOrgId: string | null | undefined;
  /** Whether the viewer is withheld the co-pilot entitlement. */
  readonly withheld: boolean;
}

/**
 * copilotGate answers the gating body, or null when the live conversation should show.
 *
 * Order mirrors the run's server-side scope + access checks. The loading branch sits AFTER the
 * resource checks but BEFORE the access/config gates: while the membership +
 * AI-config reads resolve, `writable`/`notConfigured` default false, so a neutral
 * loader stands in rather than flashing the no-access / setup card for a beat on a
 * cold reload straight into an open co-pilot.
 *
 * A personal resource is checked apart from an absent one because the two call for
 * different words: asking a reader to open an itinerary or zone is wrong when one is
 * open and simply belongs to no organization.
 *
 * A viewer the co-pilot is withheld from never reaches the conversation, whatever the host
 * shows in its place: the engine seeds that viewer no conversation and drops what they send.
 * Where the host shows nothing, {@link useCopilotOpen} keeps the panel closed, so the empty
 * body answered for that viewer is never drawn. Both read "nothing" from `drawsNothing`.
 */
const copilotGate = ({
  answer,
  withheldTabActive,
  resourceOrgId,
  withheld,
}: CopilotGateInput): ReactNode => {
  // The host's notice for this organization, or null when the host withholds nothing. It is
  // what the gate below branches on rather than the entitlement alone: a host whose viewers
  // all go without the entitlement would otherwise show each of them a notice the host never
  // wrote.
  const { availability, setupAction, withheldNotice: notice } = answer;

  if ((withheldTabActive || withheld) && !drawsNothing(notice)) {
    return notice;
  }

  if (withheld) {
    return <Box />;
  }

  if (resourceOrgId === null) {
    return <CopilotPersonalResourceCard />;
  }

  if (!resourceOrgId) {
    return <CopilotNoResourceCard />;
  }

  if (availability.loading) {
    return <Loader />;
  }

  if (!availability.writable) {
    return <CopilotNoAccessCard />;
  }

  return availability.notConfigured ? <CopilotSetupCard action={setupAction} /> : null;
};

/**
 * CopilotPanel is the studio's co-pilot: a full-height column docked over the left edge of its
 * nearest positioned ancestor, which slides in when the co-pilot opens and out when it shuts. It
 * takes no props and reads the studio a `<MountayaStudioHost>` provides around it.
 *
 * It opens when a co-pilot tab is active over an open itinerary, a saved zone or a zone being
 * created, outside a zone's setup step, and shuts when the reader returns to Search or leaves the
 * editor. The editor's "Ask the co-pilot" entry makes a co-pilot tab active, and the header's
 * close control returns to Search. `useStudioCopilotInset` reports the width it covers.
 *
 * Its body is the first of these that applies: the host's notice for a viewer the co-pilot is
 * withheld from, then the editor's gates in order (a personal resource, no resource open, a
 * viewer or a non-member of the resource's organization, an organization with no AI provider
 * configured), and otherwise the conversation, a scrolling transcript under a pinned composer.
 * The gates are the scope and access checks the run makes, so the panel never shows an input the
 * run would refuse. Sending opens the conversation's run, or sends a follow-up once one is open,
 * and the send control becomes a Stop control while the turn streams.
 *
 * A host that arranges its own studio opens the panel through its own control, with
 * `studio.tabs.open` and `{ kind: "copilot" }`, and states `behavior.copilot` on
 * `MountayaStudioHost`: with no co-pilot seam, the panel shows no conversation.
 *
 * @throws {MountayaElementsError} Outside a `<MountayaStudioHost>`, whose stores and co-pilot
 * engine the panel reads.
 */
export const CopilotPanel = () => {
  // The composer's draft is held by the input that renders it, not here: held on this panel,
  // every keystroke would render the whole conversation body under it again, settled cards and
  // all.
  const words = useStudioScopedStrings(SECTIONS);
  const density = useStudioDensity();
  const { submit, switchTab } = useAgentThreads();
  const reduceMotion = useReducedMotion();

  // Withheld is what this surface ACTS on (the host's notice rather than the panel), and the
  // entitlement names the co-pilot itself, so the negation is the whole gate. It is the same
  // question `studio.tabs.create` refuses on, asked of the same seam.
  const withheld = !useStudioEntitlement("copilot");

  // The org that owns the open editor resource the co-pilot is scoped to (an
  // itinerary, a saved zone, or an armed zone CREATE), as a primitive selector so a
  // streaming token never churns it. It resolves the co-pilot's access (writable member
  // + configured provider), which drives the gating body, and the header's
  // provider·model subtitle. `null` is a personal resource and `undefined` is nothing
  // open, which the gate below tells apart; the provider's run start reads the same rule,
  // so the card shown here and the organization a run opens for always agree.
  const resourceOrgId = useUiStore(copilotOrganizationId);
  // The host's seam, asked once per render: every member the panel reads comes off this answer.
  const answer = useCopilotAnswer(resourceOrgId ?? undefined);
  const { modelLine } = answer;

  // The kind of resource open (itinerary or zone), a narrow primitive selector like
  // resourceOrgId so a streaming token never churns it. It selects the composer's
  // resource-specific example placeholder (the concrete prompts differ by editor) and
  // falls back to the generic prompt placeholder when no resource is open (the gates
  // below stand in the no-resource card before the composer ever shows, so that fallback
  // is the belt-and-braces default).
  const resourceKind = useUiStore((state) =>
    state.activeItinerary
      ? "itinerary"
      : state.activeZone || state.zoneEditSession?.intent === "create"
        ? "zone"
        : null,
  );
  const placeholder = resourceKind
    ? words.copilot[resourceKind].placeholder
    : words.prompt.placeholder;

  // The panel is open whenever an AI tab (or the withheld tab) is active; Search
  // slides it shut. The active thread's run state drives the header's live affordance
  // and the composer's send/stop control; a narrow boolean selector so a streaming
  // token never re-renders the shell (the transcript reads its own live slices).
  const activeTabId = useAgentThreadsStore((state) => state.activeTabId);

  const activeRunning = useAgentThreadsStore((store) =>
    store.activeId ? store.threads[store.activeId]?.state === "running" : false,
  );

  const onClose = useCallback(() => switchTab(SEARCH_TAB_ID), [switchTab]);

  // Editor-scoped: open only when an AI tab is active AND a resource is being edited, so
  // leaving the editor slides the panel shut (see useCopilotOpenOver). withheldTabActive still keys
  // off the raw tab so the host's notice resolves once open.
  const open = useCopilotOpenOver(answer.withheldNotice);
  const withheldTabActive = activeTabId === WITHHELD_TAB_ID;

  // The composer owns its draft and hands over the trimmed text, so this panel (and
  // with it the whole transcript below) never re-renders on a keystroke.
  //
  // Memoized because a context value is a prop handed to every consumer at once: a
  // fresh object literal here re-renders the composer (and anything else reading the
  // panel) on every render of this shell, whatever it was that re-rendered the shell,
  // which is exactly the per-keystroke cascade the composer's draft ownership above
  // exists to prevent, arriving by the other door.
  const contextValue = useMemo<PromptPanelContextValue>(
    () => ({ onSend: submit, placeholder, running: activeRunning }),
    [activeRunning, placeholder, submit],
  );

  const gate = copilotGate({ answer, withheldTabActive, resourceOrgId, withheld });

  return (
    <Transition
      duration={reduceMotion ? 0 : STUDIO_COPILOT_SLIDE_MS}
      mounted={open}
      timingFunction="ease"
      transition="slide-right"
    >
      {(transitionStyle) => (
        <PromptPanelProvider value={contextValue}>
          {/* mantine:exempt (see panelStyle): a full-height absolute left anchor, plus
              the Transition's slide transform layered on for the open/close motion. */}
          <Paper radius={0} shadow="md" style={{ ...panelStyle, ...transitionStyle }}>
            {/* The co-pilot header reuses the itinerary editor's chrome so the two
                surfaces align pixel-for-pixel: the shared SidenavContentHeader breaks
                out of this md padding with its own negative margins, seating flush at
                the top with its own border-bottom (the panel needs no separate
                divider). The status `agent` glyph leads the row where the editor seats its
                back arrow; the close (top-right) returns to Search; the subtitle names
                the configured AI provider and model. */}
            <Box pt="md" px="md">
              <CopilotHeader
                activeRunning={activeRunning}
                description={withheldTabActive || !modelLine ? undefined : modelLine}
                onClose={onClose}
                withheldTabActive={withheldTabActive}
              />
            </Box>
            {/* The conversation body reads at the studio's dense xs tier through a
                scoped density theme (see `densityThemes`). The header above stays
                OUTSIDE it so its title keeps the studio's sm baseline and stays
                pixel-aligned with the itinerary editor header. MantineThemeProvider
                renders no DOM node, so the Paper's flex column is unchanged: the body
                region is still a direct flex child that fills the remaining height. */}
            <MantineThemeProvider theme={densityThemes[density].conversation}>
              {/* The gate answers null for the conversation and a node for everything else, and
                  a node may be falsy (a notice stated as `0`), so the branch reads the answer
                  and never its truthiness. */}
              {gate === null ? (
                <PromptPanelConversation />
              ) : (
                // mantine:exempt (see gatingRegionStyle): the card fills the body and
                // scrolls when a tall card meets a short viewport.
                <Box style={gatingRegionStyle}>
                  <Center mih="100%" p="md">
                    {gate}
                  </Center>
                </Box>
              )}
            </MantineThemeProvider>
          </Paper>
        </PromptPanelProvider>
      )}
    </Transition>
  );
};
