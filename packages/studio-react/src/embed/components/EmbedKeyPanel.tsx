import { Alert, Anchor, Select, Stack } from "@mantine/core";
import { useEffect, useMemo } from "react";

import { type PublishableKeySeam, truncateKey } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { WarningAlert } from "../../primitives/components/WarningAlert.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["embed"] as const;

/**
 * EmbedKeyPanelProps drive the publishable-key picker: the key seam, the selected key value,
 * the change callback, and whether the organization requires a session token (which raises an
 * alert-only nudge). The selected key is the bare key string the snippet carries; null until one
 * is chosen.
 */
interface EmbedKeyPanelProps {
  keys: PublishableKeySeam;
  onChange: (key: string | null) => void;
  requireSessionToken: boolean;
  value: string | null;
}

/**
 * EmbedKeyPanel is the publishable-key section of the wizard rail: a Select of the keys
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
 */
export const EmbedKeyPanel = ({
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

  // Auto-select the first embeddable key once the list resolves and nothing is
  // chosen yet, so a publisher with a key sees the live preview and snippet
  // immediately rather than starting in the gated "select a key" state. Only seeds
  // an empty selection: a key the publisher has already chosen is never overridden.
  const firstKey = options[0]?.value ?? null;

  useEffect(() => {
    if (!value && firstKey) {
      onChange(firstKey);
    }
  }, [firstKey, onChange, value]);

  return (
    <Stack>
      {options.length > 0 ? (
        // The chosen key is not clicked away: an embed carries one key, and an emptied selection
        // would be refilled by the seeding effect above with a key the publisher never chose.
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
        <Alert color="blue" icon={<Glyph name="info" size={iconSizes.sm} />}>
          <Stack gap="xxs">
            {words.embed.key.sessionToken}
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
