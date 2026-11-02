import { Box, Group, Loader, Stack, Text } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { type CSSProperties, lazy, type ReactNode, Suspense, useMemo, useState } from "react";

import {
  buildEmbedIframe,
  buildEmbedSearch,
  buildEmbedSessionScript,
  buildEmbedSrc,
  buildEmbedViewHash,
  EMBED_IFRAME_RADIUS_PX,
  type EmbedConfig,
} from "@mountaya/studio";

import { useStudioAppOrigin } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { PublicationNotice } from "../../publication/components/PublicationNotice.js";
import { UnpublishedPanel } from "../../publication/components/UnpublishedPanel.js";
import { iconSizes } from "../../rules/sizing.js";
import type { DefaultView } from "./DefaultViewControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["embed", "publish"] as const;

/**
 * EmbedSnippetCode is code-split: it pulls @mantine/code-highlight plus the shiki
 * highlighter (resolved behind the adapter's own dynamic import), a meaningful slice
 * of the bundle that only matters once a publisher reaches the snippet. The chunk
 * loads on first render of an ungated stage; subsequent renders read from the module
 * cache. React.lazy needs a default export, so the named component is adapted here.
 */
const EmbedSnippetCode = lazy(() =>
  import("./EmbedSnippetCode.js").then((module) => ({ default: module.EmbedSnippetCode })),
);

/**
 * SNIPPET_DEBOUNCE_MS holds the snippet's rebuild back briefly so dragging a control
 * or typing into one does not rebuild the copyable HTML on every move or keystroke; it
 * settles once the config does.
 */
const SNIPPET_DEBOUNCE_MS = 300;

/**
 * PREVIEW_REST_MS is how long a value its reader moves by hand holds still before the preview
 * follows it, in milliseconds.
 *
 * The segments' colour, dragged across its picker, moves per pointer move. An iframe navigates
 * each time its address changes, so following the colour as it moves would load the embed again
 * per move. The span is short enough that the preview still reads as following the hand, and
 * long enough to outlast the gap between one move of a drag and the next. Every other change is
 * one step, a toggle or a pick, and the preview follows it in the render that brings it.
 */
const PREVIEW_REST_MS = 300;

/**
 * movedBesideColor answers whether a key of the configuration other than the segments' colour
 * differs between `previous` and `next`, each compared by identity, as a patch leaves the keys
 * it does not name.
 */
const movedBesideColor = (previous: EmbedConfig, next: EmbedConfig): boolean => {
  const { segmentsColor: _before, ...before } = previous;
  const { segmentsColor: _after, ...after } = next;
  // Each value is compared by identity alone, whatever it holds.
  const held = new Map<string, unknown>(Object.entries(before));
  const entries = Object.entries(after);

  return (
    entries.length !== held.size ||
    entries.some(([key, value]) => !held.has(key) || !Object.is(held.get(key), value))
  );
};

/**
 * PreviewColor is the segments' colour the preview shows, with the configuration and the rested
 * colour it was last decided from.
 */
interface PreviewColor {
  readonly color: EmbedConfig["segmentsColor"];
  readonly config: EmbedConfig;
  readonly rested: EmbedConfig["segmentsColor"];
}

/**
 * usePreviewColor answers the segments' colour the preview shows: the colour once it has rested
 * for `PREVIEW_REST_MS`, and the configuration's own colour at once whenever another key changes
 * with it, so a patch of several keys (a section reset) navigates the preview once, and the rest
 * that follows lands on the same address.
 */
const usePreviewColor = (config: EmbedConfig): EmbedConfig["segmentsColor"] => {
  const [rested] = useDebouncedValue(config.segmentsColor, PREVIEW_REST_MS);
  const [shown, setShown] = useState<PreviewColor>(() => ({
    color: config.segmentsColor,
    config,
    rested,
  }));

  if (shown.config === config && shown.rested === rested) {
    return shown.color;
  }

  // Decided in the render that brings the change, as React's state from a previous render is.
  const color =
    shown.config !== config && movedBesideColor(shown.config, config)
      ? config.segmentsColor
      : shown.rested !== rested
        ? rested
        : shown.color;
  setShown({ color, config, rested });

  return color;
};

/**
 * embedIframeSize is the box the copyable snippet emits: full width and a comfortable
 * default height. The size is not a wizard control: a publisher tunes it directly in the
 * pasted iframe HTML (where it reads as the width/height attributes), so the wizard ships
 * one sensible default rather than a size editor. The live preview shares this width but
 * fills the modal's available height (it is NOT pinned to this height), so the preview grows
 * to use the room while the pasted embed keeps its own default. A bare number is treated as
 * px by toCssLength; "100%" passes through.
 */
const embedIframeSize = { height: "480", width: "100%" };

/**
 * previewFrameStyle is the row that holds the preview iframe. The row GROWS to fill the
 * stage's remaining height (the Box carries flex:1 + min-height:0) so the preview uses the
 * room under the header while the copyable snippet stays pinned to the bottom, instead of a
 * fixed-height preview that leaves an empty band below. It only centers the iframe
 * horizontally and clips any overflow; the vertical fill comes from the iframe's own 100%
 * height. Hoisted as a stable reference; Mantine has no horizontal-center + clip prop
 * combination.
 */
const previewFrameStyle = {
  display: "flex",
  justifyContent: "center",
  overflow: "hidden",
} satisfies CSSProperties;

/**
 * toCssLength normalizes a size string into a CSS length: a bare number
 * string (e.g. "640") becomes px ("640px"); a value that already carries a unit or
 * a percent (e.g. "100%", "480px", "40rem") is passed through. Empty/whitespace
 * resolves to undefined, so the caller falls back to its own default.
 */
const toCssLength = (value: string): string | undefined => {
  const trimmed = value.trim();
  if (trimmed === "") {
    return undefined;
  }

  return /^\d+$/.test(trimmed) ? `${trimmed}px` : trimmed;
};

/**
 * previewIframeStyle is the preview iframe's own box: the shared full width and a 100%
 * height so it fills the grown preview row, each clamped to the centered slot
 * (maxWidth/maxHeight 100%) so it never overflows. The iframe carries a zeroed border with
 * the snippet's rounded corners, sharing EMBED_IFRAME_RADIUS_PX so the preview frames the
 * embed as the published iframe renders it. The published snippet keeps its own fixed height
 * (embedIframeSize); only the preview fills. Hoisted as a stable reference.
 */
const previewIframeStyle = {
  border: 0,
  borderRadius: EMBED_IFRAME_RADIUS_PX,
  height: "100%",
  maxHeight: "100%",
  maxWidth: "100%",
  width: toCssLength(embedIframeSize.width) ?? "100%",
} satisfies CSSProperties;

/**
 * EmbedStageProps drive the right stage: the live config and the resolved defaults (the snippet
 * diffs config against defaults), the content the embed renders (an itinerary, a collection, or a
 * collection framed on an itinerary) and its name (the snippet title and the iframe's accessible
 * title), the owning organization id, the selected publishable key, and the gated reason. The
 * iframe size is a fixed default and is not threaded.
 *
 * The live preview iframe always renders. It points at the real public /studio/embed route at the
 * studio's app origin (the page's own wherever the two are served together) and is OWNER-TRUTHFUL:
 * the preview carries a `preview` flag plus the organization id, so the route resolves the
 * organization over the owner's session (no key required) and authenticates the publisher's own
 * session, and the publisher sees their own itinerary (tiles, fit-bounds and elevation) regardless
 * of privacy.
 *
 * `gated` governs only the copyable SNIPPET, which stays visitor-truthful: a missing key
 * replaces the snippet with the reason. organizationId is preview-only and never rides the
 * snippet.
 */
interface EmbedStageProps {
  /**
   * collectionId scopes the embed to a collection (null = standalone itinerary). When
   * set it rides both the preview and the snippet as collection_id so the embed can
   * layer the collection's content.
   */
  collectionId: string | null;
  config: EmbedConfig;
  /**
   * defaultView is the per-embed default camera (all-null = no default), encoded as
   * MapLibre's `#view` URL hash (`hash:"view"` reads it on load). It always rides the
   * SNIPPET, and is ALSO re-applied to the preview src on a config-driven reload. It is read
   * from a ref there, so it is never itself a reload trigger: a param change reloads the
   * preview WITH the framed camera instead of snapping back to fit-to-route, while
   * capturing or resetting the view alone never reloads the live preview (the publisher
   * framed it there by hand). All-null emits no hash (the plain fit).
   */
  defaultView: DefaultView;
  defaults: EmbedConfig;
  gated: { description: string; title: string } | null;
  /**
   * itineraryId is the itinerary the embed renders, null when the target is a whole
   * collection. Alongside a collectionId it frames the collection on that itinerary.
   */
  itineraryId: string | null;
  /** name titles the snippet and the preview iframe's accessible name. */
  name: string;
  /**
   * dirty pins the publication caveat above the preview: the iframe renders the
   * published surface, so once the draft moves ahead the preview and the snippet both
   * describe an itinerary the publisher has already changed. It rides on the stage
   * rather than the settings rail because the preview is the thing that is stale.
   */
  dirty: boolean;
  /**
   * onPreviewWindow hands up the preview iframe's contentWindow as the frame mounts, and null
   * as it is torn down, so the "Set current view as default" capture can post a camera
   * request to it. A handle handed up and not a controlled value: the stage takes no window
   * back, which is why the name carries no `Change`.
   */
  onPreviewWindow: (win: Window | null) => void;
  organizationId: string;
  publishableKey: string | null;
  /**
   * requireSessionToken adds the session script to the snippet, for an organization whose hosted
   * embed carries a session token on every read: the embed asks its page for one when it loads
   * and a minute before each expires, and the script answers from the publisher's own endpoint.
   */
  requireSessionToken: boolean;
  /**
   * unpublished replaces the whole stage, preview AND snippet, with the panel that
   * offers to publish. Both halves are meaningless before a publication exists: the
   * preview reads the published surface, so it would render an empty map, and the
   * snippet would be copy-pasteable HTML for that same empty embed.
   */
  unpublished: boolean;
}

/**
 * GatedSnippet replaces the copyable snippet with a centered lock and the gated reason
 * (no publishable key selected), so the stage explains why there is no snippet to copy
 * yet, while the owner-truthful preview iframe above it keeps rendering the publisher's
 * own itinerary.
 */
const GatedSnippet = ({ description, title }: { description: string; title: string }) => (
  <Stack align="center" mt="md" p="lg">
    <Glyph name="locked" size={iconSizes.lg} />
    <Text fw={500}>{title}</Text>
    <Text c="dimmed" ta="center">
      {description}
    </Text>
  </Stack>
);

/**
 * EmbedStage is the wizard's right column: the live preview iframe on top and the
 * copy-paste snippet below. The two are deliberately split:
 *
 * - The PREVIEW is OWNER-TRUTHFUL. It is an `<iframe>` to the real public /studio/embed route at
 *   the studio's app origin (the page's own wherever the two are served together), with a `preview`
 *   flag the embed route reads to authenticate the surface's data and tile reads with the
 *   publisher's OWN session cookie (not the publishable key). So the publisher always sees their
 *   own itinerary render (tiles, fit-bounds, elevation) regardless of privacy, which is the common
 *   case (most itineraries are private). The preview search also carries the organization's
 *   publishable key (for the org/CSP resolution), and never a session token: the owner's session
 *   is what the preview reads under, so a token would change nothing it shows. A change that is
 *   one step, a toggle or a pick, navigates the frame at once. The segments' colour moves per
 *   pointer move, so the frame follows it once it has rested for `PREVIEW_REST_MS`, and never
 *   per move.
 * - The SNIPPET is VISITOR-TRUTHFUL. It is the buildEmbedIframe HTML built from the
 *   PUBLIC app origin (the absolute origin a publisher pastes into their own site),
 *   shown in a Code block with a copy button, debounced so dragging a control rebuilds
 *   it only once it settles. It carries NEITHER the preview flag NOR a session token.
 *   For an organization that requires a session token it carries the session script
 *   (buildEmbedSessionScript) instead: the embed asks its page for a token when it loads
 *   and a minute before each expires, and the script answers from the publisher's own
 *   endpoint, as the session-token alert says. It is what an anonymous third-party visitor loads
 *   through the publishable key, so it is gated: a missing key replaces the snippet with
 *   the reason rather than offering HTML that would not authorize cross-site. A private
 *   itinerary keeps its snippet, which renders blank for a visitor until it is public.
 *
 * Both halves read the PUBLISHED itinerary, so before there is a publication the
 * stage shows neither: `unpublished` replaces it with the panel that offers to
 * publish, which is the only thing that turns either half into something real.
 */
export const EmbedStage = ({
  collectionId,
  config,
  defaultView,
  defaults,
  dirty,
  gated,
  itineraryId,
  name,
  onPreviewWindow,
  organizationId,
  publishableKey,
  requireSessionToken,
  unpublished,
}: EmbedStageProps): ReactNode => {
  const appOrigin = useStudioAppOrigin();
  const words = useStudioScopedStrings(SECTIONS);

  // The captured default view, encoded as MapLibre's `#view` URL hash. The embed map is
  // `hash:"view"`, so it reads `#view=<zoom>/<lat>/<lng>/<bearing>/<pitch>` on load and frames
  // itself there: the anchor rides the URL fragment, NOT search params. It always rides the SNIPPET
  // src, and is ALSO re-applied to the preview src whenever a config change rebuilds it, so a param
  // change reloads the preview WITH the framed camera rather than snapping back to fit-to-route. A
  // bare capture/reset only changes this hash, which alone rebuilds no preview src, so it never
  // reloads the live preview the publisher framed by hand. Empty until a view is captured (and
  // again after a reset), which drops the `#view` so the embed opens at its plain fit-to-route.
  const viewHash = useMemo(() => buildEmbedViewHash(defaultView), [defaultView]);

  // The colour a reader moves by hand, as the preview shows it: once it has rested for
  // PREVIEW_REST_MS, or at once when another key moves with it. The snippet reads the colour
  // through its own debounce.
  const previewColor = usePreviewColor(config);
  const previewConfig = useMemo(
    () => ({ ...config, segmentsColor: previewColor }),
    [config, previewColor],
  );

  // The preview search drives the iframe: the publishable key (empty string when none
  // is selected, since the preview needs none) and the itinerary. It carries no session token:
  // the preview reads over the owner's session cookie, so a token would change nothing it
  // shows. A one-step change of the configuration reaches it in the render that brings it, and
  // the colour once it has rested. It carries no camera at all: the captured camera rides the `#view` hash
  // fragment (re-applied to previewSrc as it rebuilds, never a search param), so this
  // search never depends on the default view, and a bare capture/reset leaves it unchanged
  // and never reloads the live preview the publisher framed by hand. The `preview=true`
  // flag and the organization id are appended LAST and only here: the flag marks the preview iframe
  // as owner-truthful (its data and tile reads authenticate the owner via the session
  // cookie, not the publishable key), and organization_id lets the route resolve the organization
  // over that session without a key, so the publisher's own itinerary renders whether or
  // not a key is selected. This is the ONLY place the preview flag and the organization id ride;
  // the snippet search below receives neither, so the copyable snippet stays visitor-gated and
  // key-based.
  const previewSearch = useMemo(() => {
    const base = buildEmbedSearch({
      collectionId: collectionId ?? undefined,
      config: previewConfig,
      defaults,
      itineraryId: itineraryId ?? undefined,
      publishableKey: publishableKey ?? "",
    });

    return [
      ...base,
      // `preview` MUST serialize as "true", the urlBoolean vocabulary the route's
      // embedSearchSchema parses. "1" (or any other token) is dropped to undefined,
      // which drops the surface to visitor (publishable-key) auth and 403s a private
      // itinerary instead of authenticating the owner's session.
      ["preview", "true"] satisfies [string, string],
      ["organization_id", organizationId] satisfies [string, string],
    ];
  }, [collectionId, defaults, itineraryId, organizationId, previewConfig, publishableKey]);
  // The preview src is rebuilt when its search or the origin changes, with the view hash that
  // stands then; a hash that changes alone rebuilds nothing.
  const [preview, setPreview] = useState(() => ({
    appOrigin,
    search: previewSearch,
    src: buildEmbedSrc(appOrigin, previewSearch, viewHash),
  }));
  let previewSrc = preview.src;
  if (preview.search !== previewSearch || preview.appOrigin !== appOrigin) {
    previewSrc = buildEmbedSrc(appOrigin, previewSearch, viewHash);
    setPreview({ appOrigin, search: previewSearch, src: previewSrc });
  }

  // The snippet search is token-free + camera-free (the camera rides the `#view` hash)
  // and debounced so a control drag rebuilds the HTML only once it settles. Keyed off the
  // publishable key (empty string when gated, in which case the snippet is not rendered
  // anyway).
  const snippetSearch = useMemo(
    () =>
      buildEmbedSearch({
        collectionId: collectionId ?? undefined,
        config,
        defaults,
        itineraryId: itineraryId ?? undefined,
        publishableKey: publishableKey ?? "",
      }),
    [collectionId, config, defaults, itineraryId, publishableKey],
  );
  const [debouncedSnippetSearch] = useDebouncedValue(snippetSearch, SNIPPET_DEBOUNCE_MS);

  const snippet = useMemo(() => {
    const iframe = buildEmbedIframe({
      height: embedIframeSize.height,
      // The captured default view rides the `#view` hash fragment (MapLibre reads it on
      // load); the search params carry the config + key only.
      src: buildEmbedSrc(appOrigin, debouncedSnippetSearch, viewHash),
      // The iframe's accessible title brands the embed: the itinerary name followed
      // by " - Mountaya" (the locale supplies the suffix).
      title: words.embed.code.iframeTitle(name),
      width: embedIframeSize.width,
    });

    // The token is the page's to hand over, never the snippet's to carry: one pasted into the
    // HTML would be spent minutes after the page was written.
    return requireSessionToken ? `${iframe}\n${buildEmbedSessionScript({ appOrigin })}` : iframe;
  }, [appOrigin, words, debouncedSnippetSearch, name, requireSessionToken, viewHash]);

  // Nothing published means nothing to preview and nothing worth copying: the panel
  // takes the whole stage rather than framing an empty map over pasteable HTML for it.
  // Placed after every hook so the branch never changes the hook order.
  //
  // Both publication states are ITINERARY answers: a collection has no publication, so
  // the wizard reports it as published and neither flag can be set for one. The id check
  // states that invariant rather than asserting it away.
  if (unpublished && itineraryId !== null) {
    return <UnpublishedPanel itineraryId={itineraryId} organizationId={organizationId} />;
  }

  return (
    <>
      {/* The publication caveat sits directly above the preview it qualifies, taking
          its own row so it never covers the frame the publisher is checking. */}
      {dirty && itineraryId !== null ? (
        <PublicationNotice
          itineraryId={itineraryId}
          organizationId={organizationId}
          state="dirty"
        />
      ) : null}

      {/* mantine:exempt (see previewFrameStyle): the row grows to fill the stage's
          remaining height and centers the preview iframe horizontally, so the preview uses
          the room under the header while the snippet stays pinned to the bottom. */}
      <Box flex={1} mih={0} pt="sm" style={previewFrameStyle}>
        {/* The preview is an iframe to the real public /studio/embed route, carrying
            the `preview` flag so the iframe authenticates the owner's
            session and renders the publisher's own itinerary (the owner-truthful
            preview). Its box is the snippet's width and the row's full height
            (previewIframeStyle). */}
        <iframe
          ref={(el) => {
            // Register the preview's contentWindow with the wizard so the capture can
            // post a camera request to it; clear it on unmount. The window is a handle
            // to post to whatever origin the preview is served from, and the capture
            // addresses it to that origin.
            onPreviewWindow(el?.contentWindow ?? null);
          }}
          src={previewSrc}
          style={previewIframeStyle}
          title={words.embed.preview.title(name)}
        />
      </Box>

      {gated ? (
        <GatedSnippet description={gated.description} title={gated.title} />
      ) : (
        <Stack gap="xxs" miw={0} mt="md">
          <Suspense
            fallback={
              <Group justify="center" p="md">
                <Loader size="sm" />
              </Group>
            }
          >
            <EmbedSnippetCode
              ariaLabel={words.embed.code.copy}
              code={snippet}
              copiedLabel={words.embed.code.copied}
              copyLabel={words.embed.code.copy}
            />
          </Suspense>
        </Stack>
      )}
    </>
  );
};
