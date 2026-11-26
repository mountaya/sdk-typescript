import { Alert, Anchor, Select, Stack } from "@mantine/core";
import { useMemo } from "react";

import {
  type EmbedElement,
  isEmbedTableElement,
  type PublishableKeySeam,
  truncateKey,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { WarningAlert } from "../../primitives/components/WarningAlert.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["embed"] as const;

/**
 * EmbedKeyPanelProps drive the publishable-key picker: the element the key is chosen for, the
 * key seam, the selected key value, the change callback, and whether the organization requires
 * a session token (which raises an alert-only nudge). The selected key is the bare key string
 * the snippet carries; null only where the seam offers none.
 */
interface EmbedKeyPanelProps {
  /**
   * The element the key is chosen for, which words the session-token nudge: the hosted map's
   * snippet answers the embed with a script, a table's code keeps the token itself.
   */
  element: EmbedElement;
  keys: PublishableKeySeam;
  onChange: (key: string | null) => void;
  requireSessionToken: boolean;
  value: string | null;
}

/**
 * EmbedKeyPanel is the publishable-key step of the wizard's code: a Select of the keys
 * the host's seam offers (each labelled by its name, with the abbreviated key value as
 * the option description), plus two alert-only nudges. When the seam offers no key (the
 * host denies this reader its keys, the organization has no key carrying `publishing`, or the list is
 * still in flight), the Select is replaced by an access-neutral alert: it asks an organization
 * admin to create a key, and offers the host's own destination for doing so when there is
 * one (admins can act on it; a member just reads the note, and a host with nowhere to send
 * them gets the note alone). It never raises a toast or surfaces a raw error, and it never
 * blocks the wizard: the preview is decoupled from the key, so a member still previews
 * their itinerary, and only the copyable snippet stays key-gated upstream. When the organization
 * requires a session token for embeds, a second alert states it and links to the host's
 * destination for that rule when there is one (the wizard never changes the rule, it only
 * surfaces the requirement and where to change it).
 *
 * It asks for no session token: the preview reads over the publisher's own session, so a token
 * changes nothing it shows, and a credential the preview's address carried is one more place it
 * could be read from. The panel reads the key list off the `keys` seam it is handed, which keeps
 * the wizard body lean.
 *
 * The panel is fully controlled and seeds nothing: which key stands selected before the
 * publisher chooses is the wizard's to say, since the code is built on it whether or not this
 * panel is on screen.
 *
 * The same panel serves every element: the hosted map and the tables are authorized by the same
 * key, and only the sentence about the session token differs, since each element's code answers
 * the requirement its own way.
 */
export const EmbedKeyPanel = ({
  element,
  keys,
  onChange,
  requireSessionToken,
  value,
}: EmbedKeyPanelProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // The seam has already answered whether there is anything to offer, and one empty list covers
  // a denied member, a keyless organization and a list still in flight. The panel degrades to the
  // access-neutral alert below for all three rather than distinguishing them.
  const options = useMemo(
    () =>
      keys.keys.map((key) => ({
        description: truncateKey(key.key),
        label: key.name,
        value: key.key,
      })),
    [keys],
  );

  return (
    <Stack>
      {options.length > 0 ? (
        // The chosen key is not clicked away: an embed carries one key, and the wizard would
        // answer an emptied selection with the first key offered, one the publisher never chose.
        <Select
          allowDeselect={false}
          data={options}
          description={words.embed.key.description}
          label={words.embed.key.label}
          leftSection={<Glyph name="api-key" size={iconSizes.sm} />}
          onChange={onChange}
          placeholder={words.embed.key.placeholder}
          required
          value={value}
          withAsterisk
        />
      ) : (
        // No embeddable key available: the list is empty, or this reader is denied it. The
        // access-neutral note asks an admin to create one and links to the host's destination
        // for it when there is one; an admin can act on the link, a member just reads it.
        <WarningAlert title={words.embed.key.label}>
          <Stack gap="xxs">
            {words.embed.key.empty}
            {/* A new tab, because the wizard holds unsaved configuration: sending a publisher
                to key management in place would lose everything they have set up here. */}
            {keys.createKeyHref === undefined ? null : (
              <Anchor href={keys.createKeyHref} rel="noreferrer" target="_blank">
                {words.embed.key.createCta}
              </Anchor>
            )}
          </Stack>
        </WarningAlert>
      )}

      {requireSessionToken ? (
        <Alert color="blue" icon={<Glyph name="info" size={iconSizes.md} />}>
          <Stack gap="xxs">
            {isEmbedTableElement(element)
              ? words.embed.key.sessionTokenTable
              : words.embed.key.sessionToken}
            {keys.sessionTokenHref === undefined ? null : (
              <Anchor href={keys.sessionTokenHref} rel="noreferrer" target="_blank">
                {words.embed.key.sessionTokenLink}
              </Anchor>
            )}
          </Stack>
        </Alert>
      ) : null}
    </Stack>
  );
};
