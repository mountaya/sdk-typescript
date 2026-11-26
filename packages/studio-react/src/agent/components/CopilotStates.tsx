import { Alert, Group, Stack, Text, ThemeIcon, Title } from "@mantine/core";
import type { ReactNode } from "react";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { drawsNothing } from "../rules/drawnNode.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["copilot"] as const;

/**
 * CopilotStateShell is the shared frame for the co-pilot's non-conversation
 * bodies: a centered hero glyph in a tinted ThemeIcon, a headline, a one-line
 * explanation and an optional action, so every gated state reads as one family. It
 * replaces the transcript entirely: there is no input while a gate is up.
 */
const CopilotStateShell = ({
  action,
  body,
  glyph,
  headline,
}: {
  action?: ReactNode;
  body: string;
  glyph: ReactNode;
  headline: string;
}) => (
  <Stack gap="md" p="md">
    <Group justify="center">
      <ThemeIcon color="blue" radius="md" size="xl" variant="light">
        {glyph}
      </ThemeIcon>
    </Group>
    <Stack gap="xxs">
      <Title order={4} ta="center">
        {headline}
      </Title>
      <Text c="dimmed" ta="center">
        {body}
      </Text>
    </Stack>
    {action ? <Stack>{action}</Stack> : null}
  </Stack>
);

/**
 * CopilotStateNotice is the same statement where the assistant is one part of a surface rather
 * than the whole of a panel: the Camera step of the video wizard, under the styles it refines.
 *
 * An alert, as every notice of a wizard's section is, and not the panel's centred card: a
 * glyph on a tile above a headline is the opening of an empty panel, and under a list of
 * choices its tile reads as one more control, with nothing beside it to say what it does.
 * The title is the card's headline and the sentence the card's, so a reader meets one wording
 * for one state whichever surface says it.
 */
const CopilotStateNotice = ({
  action,
  body,
  color,
  glyph,
  headline,
}: {
  action?: ReactNode;
  body: string;
  color: "blue" | "gray";
  glyph: ReactNode;
  headline: string;
}) => (
  <Alert color={color} icon={glyph} title={headline}>
    <Stack align="flex-start" gap="xs">
      {body}
      {action}
    </Stack>
  </Alert>
);

/**
 * CopilotNoAccessCard is the body the co-pilot shows to a reader whose role in the resource's
 * organization does not write there: it says the co-pilot edits the map, and so is for an owner,
 * an admin or a contributor. It carries no action, since granting a role is an owner's or an
 * admin's task the reader cannot do themselves.
 *
 * The co-pilot panel shows it for a reader the co-pilot seam reads as not writable, and shows the
 * seam's `withheldNotice` instead wherever the viewer does not hold the `copilot` entitlement. A
 * role that does not write withholds that entitlement too, so a host whose organization's
 * agreement covers the co-pilot hands this card as `withheldNotice` for such a reader: what the
 * host would say about an agreement would be false for them, and this card says what is true.
 *
 * It reads the studio's copy, so it renders inside `MountayaStudioHost`, as the notice does.
 *
 * @example
 * ```tsx
 * import type { ReactNode } from "react";
 *
 * import { CopilotNoAccessCard } from "@mountaya/studio-react";
 *
 * // What your co-pilot seam knows of the organization the resource is in.
 * declare const readerHoldsCopilot: boolean;
 * declare const agreementCoversCopilot: boolean;
 * declare const agreementNotice: ReactNode;
 *
 * const withheldNotice = readerHoldsCopilot ? null : agreementCoversCopilot ? (
 *   <CopilotNoAccessCard />
 * ) : (
 *   agreementNotice
 * );
 * ```
 */
export const CopilotNoAccessCard = () => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <CopilotStateShell
      body={words.copilot.noAccess.body}
      glyph={<Glyph name="locked" size={iconSizes.lg} />}
      headline={words.copilot.noAccess.headline}
    />
  );
};

/**
 * CopilotNoAccessNotice is {@link CopilotNoAccessCard} as a notice: what the video wizard's
 * Camera step says, under its styles, to a reader whose role does not write in the itinerary's
 * organization.
 */
export const CopilotNoAccessNotice = () => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <CopilotStateNotice
      body={words.copilot.noAccess.body}
      color="gray"
      glyph={<Glyph name="locked" size={iconSizes.md} />}
      headline={words.copilot.noAccess.headline}
    />
  );
};

/** CopilotSetupCardProps carry what the setup card offers a reader who can fix the absence. */
interface CopilotSetupCardProps {
  /**
   * The host's own control for configuring a provider, for a reader it has somewhere to send.
   * Omitted, or stated as a node React draws nothing for (`false`, the empty string, an empty
   * list), the card shows the line that asks for an administrator.
   */
  readonly action?: ReactNode;
}

/**
 * CopilotSetupCard is the body the co-pilot shows when the resource's organization
 * has no AI provider configured. A reader who can fix it gets the host's own control for
 * doing so; everyone else gets the "ask an admin" line. The two are one prop rather than a
 * flag and a destination, because they answer one question: the host hands back a control
 * when there is somewhere to send THIS reader, and nothing when there is not, which covers a
 * role that may not configure, a host with no configuration surface, and no organization in
 * scope, all of which want the same sentence. It is the panel counterpart of the editor's
 * setup affordance, reached when a run start returns 409 or the config is cleared while the
 * panel is open.
 */
export const CopilotSetupCard = ({ action }: CopilotSetupCardProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <CopilotStateShell
      action={
        drawsNothing(action) ? (
          <Text c="dimmed" ta="center">
            {words.copilot.setup.askAdmin}
          </Text>
        ) : (
          action
        )
      }
      body={words.copilot.setup.body}
      glyph={<Glyph name="api-key" size={iconSizes.lg} />}
      headline={words.copilot.setup.headline}
    />
  );
};

/**
 * CopilotSetupNotice is {@link CopilotSetupCard} as a notice: what the video wizard's Camera
 * step says, under its styles, while the itinerary's organization has no AI provider. It takes
 * the host's control as the card does, and asks for an administrator where there is none.
 */
export const CopilotSetupNotice = ({ action }: CopilotSetupCardProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <CopilotStateNotice
      action={
        drawsNothing(action) ? <Text c="dimmed">{words.copilot.setup.askAdmin}</Text> : action
      }
      body={words.copilot.setup.body}
      color="blue"
      glyph={<Glyph name="api-key" size={iconSizes.md} />}
      headline={words.copilot.setup.headline}
    />
  );
};

/**
 * CopilotNoResourceCard is the defensive body shown when the co-pilot panel is
 * open but no itinerary or zone is being edited (the resource was closed while the
 * panel stayed up). The co-pilot is editor-scoped, so it needs a resource to act
 * on; this prompts the user to open one.
 */
export const CopilotNoResourceCard = () => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <CopilotStateShell
      body={words.copilot.noResource.body}
      glyph={<Glyph name="agent" size={iconSizes.lg} />}
      headline={words.copilot.noResource.headline}
    />
  );
};

/**
 * CopilotPersonalResourceCard is the body the co-pilot shows over a personal itinerary or
 * zone. A run belongs to an organization, which brings the AI provider it runs on, so a
 * resource owned by no organization has no run to open. The card says so instead of asking
 * for a resource to be opened, which is what the reader has just done, and it carries no
 * action: nothing in the panel moves a resource into an organization.
 */
export const CopilotPersonalResourceCard = () => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <CopilotStateShell
      body={words.copilot.personalResource.body}
      glyph={<Glyph name="scope-personal" size={iconSizes.lg} />}
      headline={words.copilot.personalResource.headline}
    />
  );
};
