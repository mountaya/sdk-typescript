import { useDebouncedValue } from "@mantine/hooks";
import { useMemo } from "react";

import {
  buildEmbedIframe,
  buildEmbedSearch,
  buildEmbedSessionScript,
  buildEmbedSrc,
  buildEmbedTableCode,
  buildEmbedViewHash,
  type EmbedConfig,
  type EmbedElement,
  type EmbedTableOptions,
  type EmbedViewAnchor,
  embedTableColumns,
  isEmbedTableElement,
} from "@mountaya/studio";

import { useStudioAppOrigin } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from. */
const SECTIONS = ["embed"] as const;

/**
 * CODE_DEBOUNCE_MS holds the code's rebuild back briefly so dragging a control or typing into
 * one does not rebuild the copyable code on every move or keystroke; it settles once the
 * configuration does.
 */
const CODE_DEBOUNCE_MS = 300;

/**
 * The box the hosted map's snippet emits: full width and a comfortable default height. The
 * size is not a wizard control: a publisher tunes it directly in the pasted iframe HTML (where
 * it reads as the width and height attributes), so the wizard ships one sensible default
 * rather than a size editor.
 */
const IFRAME_WIDTH = "100%";
const IFRAME_HEIGHT = "480";

/** EmbedCode is the code that puts an element on a site, and the language it is written in. */
export interface EmbedCode {
  readonly code: string;
  /** The hosted map's HTML fragment, or a table's React module. */
  readonly language: "html" | "tsx";
}

/** UseEmbedCodeInput is what the code of the open element is written from. */
export interface UseEmbedCodeInput {
  /** The collection the hosted map is scoped to, or null for a standalone itinerary. */
  readonly collectionId: string | null;
  readonly config: EmbedConfig;
  /** The captured default camera, which rides the hosted map's address as its `#view` hash. */
  readonly defaultView: EmbedViewAnchor;
  readonly defaults: EmbedConfig;
  readonly element: EmbedElement;
  /** The itinerary the hosted map renders, null where it renders a whole collection. */
  readonly itineraryId: string | null;
  /** The name the hosted map's iframe is titled with. */
  readonly name: string;
  /** The selected publishable key, or null while none is. */
  readonly publishableKey: string | null;
  readonly requireSessionToken: boolean;
  /** The itinerary a table reads, null where a collection holds none. */
  readonly tableItineraryId: string | null;
  readonly tables: EmbedTableOptions;
}

/**
 * useEmbedCode writes the code of the element the wizard is open on: the hosted map's iframe,
 * or a table's React module.
 *
 * It is VISITOR-TRUTHFUL, where the preview beside it is owner-truthful. It is built from the
 * PUBLIC app origin (the absolute origin a publisher pastes into their own site) and the
 * organization's publishable key, and carries neither the preview flag nor a session token.
 * For an organization that requires a session token the hosted map's snippet carries the
 * session script, and a table's module a session engine: the token is the page's to hand
 * over, never the code's to carry, since one pasted into it would be spent minutes after the
 * page was written.
 *
 * The configuration is read through a debounce, so a control dragged across its range rebuilds
 * the code once, when it rests.
 *
 * @param input The element, its content, the key and what the publisher set.
 * @returns The code, or null while there is none to hand over: no key is selected, since code
 *   is served to an anonymous visitor through one, or a table has no itinerary to read.
 */
export const useEmbedCode = ({
  collectionId,
  config,
  defaultView,
  defaults,
  element,
  itineraryId,
  name,
  publishableKey,
  requireSessionToken,
  tableItineraryId,
  tables,
}: UseEmbedCodeInput): EmbedCode | null => {
  const appOrigin = useStudioAppOrigin();
  const words = useStudioScopedStrings(SECTIONS);
  const [settled] = useDebouncedValue(config, CODE_DEBOUNCE_MS);

  // The captured default view rides the `#view` hash fragment (MapLibre reads it on load); the
  // search params carry the configuration and the key only.
  const viewHash = useMemo(() => buildEmbedViewHash(defaultView), [defaultView]);
  // The iframe's accessible title brands the embed: the itinerary name followed by
  // " - Mountaya" (the locale supplies the suffix).
  const iframeTitle = words.embed.code.iframeTitle(name);

  return useMemo(() => {
    if (!publishableKey) {
      return null;
    }

    if (isEmbedTableElement(element)) {
      return tableItineraryId === null
        ? null
        : {
            code: buildEmbedTableCode({
              columns: embedTableColumns(element, tables),
              element,
              itineraryId: tableItineraryId,
              language: settled.preferredLanguage,
              length: settled.preferredUnitLength,
              publishableKey,
              requireSessionToken,
              serviceFilter: tables.serviceFilter,
            }),
            language: "tsx",
          };
    }

    const iframe = buildEmbedIframe({
      height: IFRAME_HEIGHT,
      src: buildEmbedSrc(
        appOrigin,
        buildEmbedSearch({
          collectionId: collectionId ?? undefined,
          config: settled,
          defaults,
          itineraryId: itineraryId ?? undefined,
          publishableKey,
        }),
        viewHash,
      ),
      title: iframeTitle,
      width: IFRAME_WIDTH,
    });

    return {
      code: requireSessionToken ? `${iframe}\n${buildEmbedSessionScript({ appOrigin })}` : iframe,
      language: "html",
    };
  }, [
    appOrigin,
    collectionId,
    defaults,
    element,
    iframeTitle,
    itineraryId,
    publishableKey,
    requireSessionToken,
    settled,
    tableItineraryId,
    tables,
    viewHash,
  ]);
};
