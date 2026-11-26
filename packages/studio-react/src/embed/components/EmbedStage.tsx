import { Box, Center, Loader } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { type CSSProperties, lazy, type ReactNode, Suspense, useMemo, useState } from "react";

import {
  buildEmbedSearch,
  buildEmbedSrc,
  buildEmbedViewHash,
  EMBED_IFRAME_RADIUS_PX,
  type EmbedConfig,
  type EmbedElement,
  type EmbedTableElement,
  type EmbedTableOptions,
  isEmbedTableElement,
} from "@mountaya/studio";
import type { PublicationState } from "@mountaya/studio/strings";

import { useStudioAppOrigin } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { EmptyState } from "../../primitives/components/EmptyState.js";
import { PublicationNotice } from "../../publication/components/PublicationNotice.js";
import { UnpublishedPanel } from "../../publication/components/UnpublishedPanel.js";
import { iconSizes } from "../../rules/sizing.js";
import type { DefaultView } from "./DefaultViewControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["embed", "publish"] as const;

/**
 * EmbedTablePreview is code-split: it mounts the published tables of
 * `@mountaya/elements-react`, which a publisher who embeds the map alone never draws. The
 * chunk loads the first time a table is the element shown; later renders read the module
 * cache. React.lazy needs a default export, so the named component is adapted here.
 */
const EmbedTablePreview = lazy(() =>
  import("./EmbedTablePreview.js").then((module) => ({ default: module.EmbedTablePreview })),
);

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
 * previewFrameStyle is the row that holds the preview iframe. The row GROWS to fill the
 * stage's height (the Box carries flex:1 + min-height:0), so the preview uses the room the
 * wizard gives its stage. It only centers the iframe horizontally and clips any overflow; the
 * vertical fill comes from the iframe's own 100% height. Hoisted as a stable reference; Mantine
 * has no horizontal-center + clip prop combination.
 */
const previewFrameStyle = {
  display: "flex",
  justifyContent: "center",
  overflow: "hidden",
} satisfies CSSProperties;

/**
 * previewIframeStyle is the preview iframe's own box: the full width a pasted embed takes and a
 * 100% height so it fills the grown preview row, each clamped to the centered slot
 * (maxWidth/maxHeight 100%) so it never overflows. The iframe carries a zeroed border with
 * the snippet's rounded corners, sharing EMBED_IFRAME_RADIUS_PX so the preview frames the
 * embed as the published iframe renders it. The published snippet keeps its own fixed height;
 * only the preview fills. Hoisted as a stable reference.
 */
const previewIframeStyle = {
  border: 0,
  borderRadius: EMBED_IFRAME_RADIUS_PX,
  height: "100%",
  maxHeight: "100%",
  maxWidth: "100%",
  width: "100%",
} satisfies CSSProperties;

/** The map's preview stays mounted while a table is shown, and is then not drawn. */
const hiddenStyle = { display: "none" } satisfies CSSProperties;

/**
 * EmbedMapPreviewProps drive the hosted map's live preview: the live config and the resolved
 * defaults (the preview's address diffs config against defaults), the content the embed renders
 * (an itinerary, a collection, or a collection framed on an itinerary) and its name (the
 * iframe's accessible title), the owning organization id and the selected publishable key.
 */
interface EmbedMapPreviewProps {
  /**
   * collectionId scopes the embed to a collection (null = standalone itinerary). When
   * set it rides the preview as collection_id so the embed can layer the collection's content.
   */
  collectionId: string | null;
  config: EmbedConfig;
  /**
   * defaultView is the per-embed default camera (all-null = no default), encoded as
   * MapLibre's `#view` URL hash (`hash:"view"` reads it on load). It is re-applied to the
   * preview src on a config-driven reload, and is never itself a reload trigger: a param change
   * reloads the preview WITH the framed camera instead of snapping back to fit-to-route, while
   * capturing or resetting the view alone never reloads the live preview (the publisher framed
   * it there by hand). All-null emits no hash (the plain fit).
   */
  defaultView: DefaultView;
  defaults: EmbedConfig;
  /**
   * dirty pins the publication caveat above the preview: the iframe renders the
   * published surface, so once the draft moves ahead the preview and the snippet both
   * describe an itinerary the publisher has already changed. It rides on the stage
   * rather than the settings rail because the preview is the thing that is stale.
   */
  dirty: boolean;
  /**
   * itineraryId is the itinerary the embed renders, null when the target is a whole
   * collection. Alongside a collectionId it frames the collection on that itinerary.
   */
  itineraryId: string | null;
  /** name titles the preview iframe's accessible name. */
  name: string;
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
   * unpublished replaces the preview with the panel that offers to publish. The preview reads
   * the published surface, so before a publication exists it would render an empty map.
   */
  unpublished: boolean;
}

/**
 * EmbedMapPreview is the hosted map as a visitor meets it, drawn for its publisher: an
 * `<iframe>` to the real public /studio/embed route.
 *
 * It is OWNER-TRUTHFUL. It points at the studio's app origin (the page's own wherever the two
 * are served together) with a `preview` flag the embed route reads to authenticate the
 * surface's data and tile reads with the publisher's OWN session cookie (not the publishable
 * key). So the publisher always sees their own itinerary render (tiles, fit-bounds, elevation)
 * whether or not a key is selected. The preview search also carries the organization's
 * publishable key (for the org/CSP resolution), and never a session token: the owner's session
 * is what the preview reads under, so a token would change nothing it shows. A change that is
 * one step, a toggle or a pick, navigates the frame at once. The segments' colour moves per
 * pointer move, so the frame follows it once it has rested for `PREVIEW_REST_MS`, and never
 * per move.
 *
 * It reads the PUBLISHED itinerary, so before there is a publication it shows the panel that
 * offers to publish, which is the only thing that turns the preview into something real.
 */
const EmbedMapPreview = ({
  collectionId,
  config,
  defaultView,
  defaults,
  dirty,
  itineraryId,
  name,
  onPreviewWindow,
  organizationId,
  publishableKey,
  unpublished,
}: EmbedMapPreviewProps): ReactNode => {
  const appOrigin = useStudioAppOrigin();
  const words = useStudioScopedStrings(SECTIONS);

  // The captured default view, encoded as MapLibre's `#view` URL hash. The embed map is
  // `hash:"view"`, so it reads `#view=<zoom>/<lat>/<lng>/<bearing>/<pitch>` on load and frames
  // itself there: the anchor rides the URL fragment, NOT search params. It is re-applied to the
  // preview src whenever a config change rebuilds it, so a param change reloads the preview WITH
  // the framed camera rather than snapping back to fit-to-route. A bare capture/reset only
  // changes this hash, which alone rebuilds no preview src, so it never reloads the live preview
  // the publisher framed by hand. Empty until a view is captured (and again after a reset),
  // which drops the `#view` so the embed opens at its plain fit-to-route.
  const viewHash = useMemo(() => buildEmbedViewHash(defaultView), [defaultView]);

  // The colour a reader moves by hand, as the preview shows it: once it has rested for
  // PREVIEW_REST_MS, or at once when another key moves with it.
  const previewColor = usePreviewColor(config);
  const previewConfig = useMemo(
    () => ({ ...config, segmentsColor: previewColor }),
    [config, previewColor],
  );

  // The preview search drives the iframe: the publishable key (empty string when none
  // is selected, since the preview needs none) and the itinerary. It carries no session token:
  // the preview reads over the owner's session cookie, so a token would change nothing it
  // shows. A one-step change of the configuration reaches it in the render that brings it, and
  // the colour once it has rested. It carries no camera at all: the captured camera rides the
  // `#view` hash fragment (re-applied to previewSrc as it rebuilds, never a search param), so
  // this search never depends on the default view, and a bare capture/reset leaves it unchanged
  // and never reloads the live preview the publisher framed by hand. The `preview=true`
  // flag and the organization id are appended LAST and only here: the flag marks the preview
  // iframe as owner-truthful (its data and tile reads authenticate the owner via the session
  // cookie, not the publishable key), and organization_id lets the route resolve the
  // organization over that session without a key, so the publisher's own itinerary renders
  // whether or not a key is selected. This is the ONLY place the preview flag and the
  // organization id ride; the copyable snippet receives neither, so it stays visitor-gated and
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

  // Nothing published means nothing to preview: the panel takes the whole stage rather than
  // framing an empty map. Placed after every hook so the branch never changes the hook order.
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

      {/* mantine:exempt (see previewFrameStyle): the row grows to fill the stage's height and
          centers the preview iframe horizontally. */}
      <Box flex={1} mih={0} pt={dirty && itineraryId !== null ? "sm" : 0} style={previewFrameStyle}>
        {/* The preview is an iframe to the real public /studio/embed route, carrying
            the `preview` flag so the iframe authenticates the owner's
            session and renders the publisher's own itinerary (the owner-truthful
            preview). Its box is the row's full width and height (previewIframeStyle). */}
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
    </>
  );
};

/**
 * EmbedTableStageProps carry the table to preview, the itinerary it reads (null where the
 * wizard is open on a collection that holds none) and where its publication stands, the
 * organization that owns it, and what the publisher set for the tables.
 */
interface EmbedTableStageProps {
  readonly element: EmbedTableElement;
  readonly itineraryId: string | null;
  readonly language: EmbedConfig["preferredLanguage"];
  readonly length: EmbedConfig["preferredUnitLength"];
  readonly options: EmbedTableOptions;
  readonly organizationId: string;
  /** Where the publication of the table's itinerary stands, as its DRAFT reports it. */
  readonly publication: PublicationState;
}

/**
 * EmbedTableStage is a table's side of the stage: the element itself, over whatever its
 * itinerary's publication allows.
 *
 * A table reads the PUBLISHED itinerary, as the hosted map does, so it answers the same way to
 * the same states. Nothing published yet shows the panel that offers to publish, since a table
 * of nothing is no preview. A draft ahead of its publication raises the notice above the
 * table, so the gap between the editor and the preview is stated rather than mistaken for a
 * bug. The wizard reads the state off the DRAFT, the only record that can say the editor has
 * moved on: the itinerary it was opened on, or the one of its collection the publisher chose.
 *
 * A collection that holds no itinerary has no table to draw, and says so, once its listing has
 * landed: until then the stage waits.
 */
const EmbedTableStage = ({
  element,
  itineraryId,
  language,
  length,
  options,
  organizationId,
  publication,
}: EmbedTableStageProps): ReactNode => {
  const words = useStudioScopedStrings(SECTIONS);

  // A wait comes first: while a collection's listing is on its way there is no itinerary to
  // name yet, and that is no empty collection.
  if (publication === "loading") {
    return (
      <Center flex={1} p="xl">
        <Loader />
      </Center>
    );
  }

  if (itineraryId === null) {
    return (
      <Center flex={1} p="xl">
        <EmptyState
          icon={<Glyph name="itinerary" size={iconSizes.lg} />}
          title={words.embed.itinerary.pickerEmpty}
        />
      </Center>
    );
  }

  if (publication === "unpublished") {
    return <UnpublishedPanel itineraryId={itineraryId} organizationId={organizationId} />;
  }

  return (
    <Box className="mtya-embed-table-stage">
      <Box className="mtya-embed-table-frame">
        {publication === "dirty" ? (
          <Box mb="sm">
            <PublicationNotice
              itineraryId={itineraryId}
              organizationId={organizationId}
              state="dirty"
            />
          </Box>
        ) : null}
        {/* The preview's chunk is on its way: the same wait the preview itself draws while
            the published itinerary is, so the stage does not move when one gives way to the
            other. */}
        <Suspense
          fallback={
            <Center flex={1} p="xl">
              <Loader />
            </Center>
          }
        >
          <EmbedTablePreview
            element={element}
            itineraryId={itineraryId}
            language={language}
            length={length}
            options={options}
          />
        </Suspense>
      </Box>
    </Box>
  );
};

/**
 * EmbedStageProps drive the wizard's stage: the element being embedded, what the hosted map's
 * preview reads ({@link EmbedMapPreviewProps}), and what a table's does.
 */
interface EmbedStageProps extends EmbedMapPreviewProps {
  /** The element the wizard is open on, which decides the preview that is drawn. */
  element: EmbedElement;
  /**
   * The itinerary a table reads: the one the wizard was opened on, or the one of its collection
   * the publisher chose. Null where a collection holds none.
   */
  tableItineraryId: string | null;
  /** Where the publication of a table's itinerary stands, as its draft reports it. */
  tablePublication: PublicationState;
  /** What the publisher set for the tables. */
  tables: EmbedTableOptions;
}

/**
 * EmbedStage is the wizard's stage: the live preview of the element being embedded.
 *
 * For the hosted map it is the embed's own page in an iframe ({@link EmbedMapPreview}). For a
 * table it is the element itself ({@link EmbedTableStage}). Either way it shows the PUBLISHED
 * itinerary, which is what a visitor is served.
 *
 * The map's preview stays mounted while a table is shown, and is simply not drawn: a
 * publisher who framed the map by hand and looks at a table finds the map as they left it,
 * rather than loaded again at its plain fit.
 *
 * The copyable code is not here. It is the wizard's last section, where each step of putting
 * the element on a site is read in order.
 */
export const EmbedStage = ({
  element,
  tableItineraryId,
  tablePublication,
  tables,
  ...map
}: EmbedStageProps) => (
  <>
    {/* mantine:exempt (see hiddenStyle): the stage's padded column, which Box has no direction
        prop for, hidden whole while a table is the element shown. */}
    <Box
      className="mtya-fullscreen-stage"
      flex={1}
      p="md"
      style={isEmbedTableElement(element) ? hiddenStyle : undefined}
    >
      <EmbedMapPreview {...map} />
    </Box>

    {isEmbedTableElement(element) ? (
      <EmbedTableStage
        element={element}
        itineraryId={tableItineraryId}
        language={map.config.preferredLanguage}
        length={map.config.preferredUnitLength}
        options={tables}
        organizationId={map.organizationId}
        publication={tablePublication}
      />
    ) : null}
  </>
);
