import { Anchor, Box, Group, Loader, Stack, Text, VisuallyHidden } from "@mantine/core";
import { lazy, type ReactNode, Suspense } from "react";

import {
  EMBED_TABLE_INSTALL_COMMAND,
  type EmbedElement,
  isEmbedTableElement,
  isLoopbackDomain,
  type PublishableKeySeam,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { WarningAlert } from "../../primitives/components/WarningAlert.js";
import { iconSizes } from "../../rules/sizing.js";
import { SectionCard } from "../../sections/components/SectionCard.js";
import { SectionHead } from "../../sections/components/SectionHead.js";
import type { EmbedCode } from "../hooks/useEmbedCode.js";
import { EmbedKeyPanel } from "./EmbedKeyPanel.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["embed"] as const;

/**
 * EmbedSnippetCode is code-split: it pulls @mantine/code-highlight plus the shiki
 * highlighter (resolved behind the adapter's own dynamic import), a meaningful slice
 * of the bundle that only matters once a publisher reaches the code. The chunk
 * loads on the first render of this section; subsequent renders read from the module
 * cache. React.lazy needs a default export, so the named component is adapted here.
 */
const EmbedSnippetCode = lazy(() =>
  import("./EmbedSnippetCode.js").then((module) => ({ default: module.EmbedSnippetCode })),
);

/** EmbedCodeStepProps carry one step: its place in the list, what it asks, and its content. */
interface EmbedCodeStepProps {
  readonly children: ReactNode;
  /** The sentence under the step's title, where the step needs one. */
  readonly description?: string | undefined;
  /** The step's place in the list, counted from one. */
  readonly position: number;
  readonly title: string;
}

/**
 * EmbedCodeStep is one step of putting an element on a site: a card headed by the step's place
 * in the list and what it asks.
 *
 * The place is drawn as a figure in a disc and read as "Step 2" by a reader who does not see
 * it, so the list reads in order either way. A step that needs no sentence of its own leaves
 * its heading on the title alone.
 */
const EmbedCodeStep = ({ children, description, position, title }: EmbedCodeStepProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <SectionCard>
      <Stack gap="md">
        <Group align="flex-start" gap="sm" wrap="nowrap">
          <span aria-hidden className="mtya-embed-step-mark">
            {position}
          </span>
          <Stack gap="xxs">
            <h4 className="mtya-section-card-title">
              <VisuallyHidden>{words.embed.code.step(position)} </VisuallyHidden>
              {title}
            </h4>
            {description === undefined ? null : <Text c="dimmed">{description}</Text>}
          </Stack>
        </Group>
        {children}
      </Stack>
    </SectionCard>
  );
};

/** EmbedCodeBlockProps carry the code to show, its language and the name of its copy button. */
interface EmbedCodeBlockProps {
  readonly code: string;
  readonly copyLabel: string;
  readonly language: "html" | "text" | "tsx";
}

/** EmbedCodeBlock is one copyable block of code, behind the highlighter's own chunk. */
const EmbedCodeBlock = ({ code, copyLabel, language }: EmbedCodeBlockProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Suspense
      fallback={
        <Group justify="center" p="md">
          <Loader size="sm" />
        </Group>
      }
    >
      <EmbedSnippetCode
        ariaLabel={copyLabel}
        code={code}
        copiedLabel={words.embed.code.copied}
        copyLabel={copyLabel}
        language={language}
      />
    </Suspense>
  );
};

/** EmbedDomainsNoteProps carry the element, the allowed domains and where they are kept. */
interface EmbedDomainsNoteProps {
  /**
   * The organization's allowed domains, or undefined where the host says nothing about them.
   * An empty list is an answer: the organization lists none.
   */
  readonly domains: readonly string[] | undefined;
  readonly element: EmbedElement;
  /** Where the publisher lists the sites that may use the key, where the host has such a page. */
  readonly href: string | undefined;
}

/**
 * EmbedDomainsNote states what the organization's allowed domains mean for the element at
 * hand, and where to change them.
 *
 * The list answers two questions, and the note follows the element, since each is held to the
 * list its own way. An embedded map is FRAMED only by a site the list names. A table calls the
 * API from the page with the publishable key, which the API accepts only from a site the list
 * names.
 *
 * **An empty list is a warning over either element**, since it stops the element from working on
 * any of the publisher's sites: the map is framed nowhere, and the table's calls are refused.
 * So is a list of local addresses alone (isLoopbackDomain), which works on the developer's own
 * machine and on no live site: the warning names the local addresses, so the publisher sees them
 * working for development. Each is worded for its element, and both end on the same act: telling
 * us each site.
 *
 * A list that names sites is a fact to read, with the sites named, so a publisher sees whether
 * theirs is among them: the wizard cannot know which site the code is pasted into. A host that
 * says nothing about the list gets the rule itself, in place of a state the wizard cannot read.
 *
 * The link opens a new tab, because the wizard holds unsaved configuration.
 */
const EmbedDomainsNote = ({ domains, element, href }: EmbedDomainsNoteProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const copy = words.embed.domains;
  const table = isEmbedTableElement(element);

  const link =
    href === undefined ? null : (
      <Anchor href={href} rel="noreferrer" target="_blank">
        {copy.manage}
      </Anchor>
    );

  // Local addresses alone: the element works on the developer's machine and on no live site,
  // which is a warning too, naming what is listed.
  if (
    domains !== undefined &&
    domains.length > 0 &&
    domains.every((entry) => isLoopbackDomain(entry))
  ) {
    const listedLocal = domains.join(copy.separator);
    const localOnly = table
      ? { body: copy.tableLocalOnly.body(listedLocal), title: copy.tableLocalOnly.title }
      : { body: copy.embedLocalOnly.body(listedLocal), title: copy.embedLocalOnly.title };

    return (
      <WarningAlert title={localOnly.title}>
        <Stack gap="xxs">
          {localOnly.body}
          {link}
        </Stack>
      </WarningAlert>
    );
  }

  // No site listed: the element works on none of the publisher's sites, which is a warning.
  if (domains !== undefined && domains.length === 0) {
    return (
      <WarningAlert title={table ? copy.tableNone.title : copy.embedNone.title}>
        <Stack gap="xxs">
          {table ? copy.tableNone.body : copy.embedNone.body}
          {link}
        </Stack>
      </WarningAlert>
    );
  }

  const listed = domains === undefined ? "" : domains.join(copy.separator);
  const sentence =
    domains === undefined
      ? table
        ? copy.tableUnknown
        : copy.embedUnknown
      : table
        ? copy.tableListed(listed)
        : copy.embedListed(listed);

  return (
    <Stack gap="xxs">
      <Text>{sentence}</Text>
      {link}
    </Stack>
  );
};

/**
 * EmbedCodeSectionProps carry the element, its code (null while there is none to hand over) and
 * why there is none, the publishable-key step's inputs, and what the host says about the
 * organization's allowed domains.
 */
interface EmbedCodeSectionProps {
  readonly code: EmbedCode | null;
  readonly domains: readonly string[] | undefined;
  readonly element: EmbedElement;
  readonly keys: PublishableKeySeam;
  readonly onPublishableKeyChange: (key: string | null) => void;
  readonly publishableKey: string | null;
  readonly requireSessionToken: boolean;
  /**
   * What stands between the reader and the code, as the wizard's footer says it: nothing
   * published to show, no key to serve it through, or no itinerary for a table to list. Null
   * while the code is there to copy.
   */
  readonly withheld: string | null;
}

/**
 * EmbedCodeSection is the wizard's last section: what it takes to put the element on a site,
 * as the steps a developer follows in order.
 *
 * **A key, then the code, then the sites.** Every element starts on the publishable key that
 * authorizes it and ends on the organization's allowed domains, since those are the two things
 * that decide where a pasted snippet shows anything. Between them, the hosted map is one block
 * of HTML to paste. A table is a React component, so it takes a step more: the packages to
 * install, then the module that renders it.
 *
 * **The code is the visitor's, not the publisher's.** It is built on the public origin and the
 * publishable key ({@link EmbedCode}), and is withheld while no key is selected: code is served
 * to an anonymous visitor through one, so without it there is nothing honest to copy. It is
 * withheld with the preview too, while the itinerary has nothing published to show. The step
 * then says what is missing, in the place the code would stand.
 *
 * It reads as a page, at a page's width, since a line of code is longer than a field: the
 * wizard draws no preview beside it.
 */
export const EmbedCodeSection = ({
  code,
  domains,
  element,
  keys,
  onPublishableKeyChange,
  publishableKey,
  requireSessionToken,
  withheld,
}: EmbedCodeSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const copy = words.embed.code;
  const table = isEmbedTableElement(element);
  // A table takes the install step, so every step after the key moves down by one.
  const codeStep = table ? 3 : 2;

  return (
    <Stack className="mtya-wizard-page" gap="lg">
      <SectionHead
        description={table ? words.embed.sectionHelp.codeTable : words.embed.sectionHelp.code}
        title={words.embed.sections.code}
      />

      <EmbedCodeStep position={1} title={copy.keyTitle}>
        <EmbedKeyPanel
          element={element}
          keys={keys}
          onChange={onPublishableKeyChange}
          requireSessionToken={requireSessionToken}
          value={publishableKey}
        />
      </EmbedCodeStep>

      {table ? (
        <EmbedCodeStep
          description={copy.install.description}
          position={2}
          title={copy.install.title}
        >
          <EmbedCodeBlock
            code={EMBED_TABLE_INSTALL_COMMAND}
            copyLabel={copy.copyCommand}
            language="text"
          />
        </EmbedCodeStep>
      ) : null}

      <EmbedCodeStep
        description={table ? copy.component.description : copy.iframe.description}
        position={codeStep}
        title={table ? copy.component.title : copy.iframe.title}
      >
        {code === null ? (
          // No code to hand over: the step says what is missing where the code would stand. A
          // key missing is the one the step before this answers, so it is said as an
          // instruction. Any other reason is the sentence the wizard's footer says.
          <Group align="flex-start" gap="sm" wrap="nowrap">
            <Box c="dimmed" mt="xxs">
              <Glyph name="locked" size={iconSizes.md} />
            </Box>
            {publishableKey === null ? (
              <Stack gap="xxs">
                <Text fw={500}>{words.embed.gated.noKey.title}</Text>
                <Text c="dimmed">{words.embed.gated.noKey.description}</Text>
              </Stack>
            ) : (
              <Text c="dimmed">{withheld}</Text>
            )}
          </Group>
        ) : (
          <EmbedCodeBlock code={code.code} copyLabel={copy.copy} language={code.language} />
        )}
        {table ? (
          <Text c="dimmed" size="xs">
            {copy.otherFrameworks}
          </Text>
        ) : null}
      </EmbedCodeStep>

      <EmbedCodeStep position={codeStep + 1} title={copy.domainsTitle}>
        <EmbedDomainsNote domains={domains} element={element} href={keys.allowedDomainsHref} />
      </EmbedCodeStep>
    </Stack>
  );
};
