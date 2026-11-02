import { Box, Loader, Stack, Text } from "@mantine/core";
import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { MountayaMapOptions } from "@mountaya/elements";
import { aspectRatio, type CameraPlan } from "@mountaya/elements/camera";
import type { MapClient, TileRequestTransform } from "@mountaya/elements/editor";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { UnpublishedPanel } from "../../publication/components/UnpublishedPanel.js";
import type { VideoRouteState } from "../hooks/useVideoRouteReady.js";
import { PreviewControls } from "./PreviewControls.js";
import { PreviewSurface } from "./PreviewSurface.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["publish", "video"] as const;

/**
 * stageBackdropStyle makes the stage a column flex container so the dark frame
 * area grows to fill the height above the body-surfaced transport. Hoisted so the
 * object is a stable reference.
 */
const stageBackdropStyle = {
  display: "flex",
  flexDirection: "column",
} satisfies CSSProperties;

/**
 * frameBackdropStyle centers the aspect-true frame in the dark area above the
 * transport. Hoisted so the object is a stable reference; Mantine's flex props
 * could express this, but the surrounding fit-contain framing already lives in
 * hand-authored style, so the centering stays beside it for one cohesive block.
 */
const frameBackdropStyle = {
  alignItems: "center",
  display: "flex",
  flex: 1,
  justifyContent: "center",
  minHeight: 0,
  overflow: "hidden",
} satisfies CSSProperties;

/**
 * frameBaseStyle is the static part of the fit-contain aspect frame: it fills the
 * backdrop's height and lets its width follow the aspect ratio, capped at the
 * backdrop width so a wide ratio never overflows. The per-plan `aspectRatio` is
 * merged in at render (the only field that varies by aspect). Hoisted so the static
 * fields are a stable reference; Mantine has no aspect-ratio/object-fit props.
 */
const frameBaseStyle: CSSProperties = {
  height: "100%",
  maxWidth: "100%",
  width: "auto",
};

/**
 * FrameSize is the pixel box the aspect-true frame renders at once the stage has been
 * measured: the largest box of the output aspect that fits inside the backdrop.
 */
interface FrameSize {
  height: number;
  width: number;
}

/**
 * containedFrameSize returns the largest box of the given aspect `ratio`
 * (width / height) that fits inside an `outerWidth` x `outerHeight` backdrop: a
 * letterbox "contain" fit. It binds to the backdrop height when the backdrop is
 * relatively wider than the target and to the width otherwise, so every output aspect
 * (a tall 9:16, a wide 16:9, a square 1:1) renders at its exact ratio rather than
 * being clipped to the backdrop's own shape. Returns null when the backdrop has no
 * area yet (pre-layout, or a test with no layout engine) so the caller falls back to
 * a CSS aspect-ratio frame, and for any side or ratio that is no positive finite number:
 * there is no box to answer, and one with a NaN or a zero side is none to render at.
 * Pure, so the fit math is unit-tested with no DOM.
 */
export const containedFrameSize = (
  outerWidth: number,
  outerHeight: number,
  ratio: number,
): FrameSize | null => {
  // Written as what each number must be: a comparison with NaN is false either way, so the
  // same guard written as `<= 0` lets NaN through.
  const measurable = [outerWidth, outerHeight, ratio].every(
    (value) => Number.isFinite(value) && value > 0,
  );
  if (!measurable) {
    return null;
  }

  if (outerWidth / outerHeight > ratio) {
    // The backdrop is wider than the target ratio: the frame is as tall as the
    // backdrop and its width follows the ratio.
    return { height: outerHeight, width: outerHeight * ratio };
  }

  // The backdrop is narrower than the target ratio: the frame spans the backdrop
  // width and its height follows the ratio.
  const width = outerWidth;

  return { height: width / ratio, width };
};

/**
 * routeStateCoverStyle floats the loading/empty readout over the aspect frame
 * without displacing it (the frame and its map must stay mounted beneath, so the
 * one-mount invariant holds while the detail loads). Hoisted for a stable
 * reference; Mantine has no position/inset props on Stack.
 */
const routeStateCoverStyle = {
  alignItems: "center",
  display: "flex",
  inset: 0,
  justifyContent: "center",
  pointerEvents: "none",
  position: "absolute",
} satisfies CSSProperties;

/**
 * UnpublishedStage is what the wizard mounts in the preview stage's place while the
 * exported itinerary has never been published: the same sized column, holding the
 * publish panel instead of a map.
 *
 * It is a sibling of PreviewStage rather than a flag on it because the two share no
 * behaviour: there is no frame to size, no flight to scrub, and no client to hand
 * up. Keeping the preview map out of the tree here is the point: it would paint an
 * empty published surface behind a panel explaining that the surface is empty, and
 * hold a WebGL context to do it. Publishing from the panel mounts the real stage, so
 * the preview map still mounts exactly once per wizard open.
 */
export const UnpublishedStage = ({
  itineraryId,
  organizationId,
}: {
  itineraryId: string;
  organizationId?: string | null | undefined;
}) => (
  // mantine:exempt (see stageBackdropStyle): the same column box the preview stage
  // occupies, so the rail beside it keeps its width and the panel centers in the room
  // the preview would have taken.
  <Box className={"mtya-preview-stage"} miw={0} pos="relative" style={stageBackdropStyle}>
    <UnpublishedPanel itineraryId={itineraryId} organizationId={organizationId} />
  </Box>
);

/**
 * PreviewStageProps carry the live wizard MapClient (threaded to the preview surface), the
 * `directing` flag the transport reads to go inert while the director drives the camera, the
 * `recording` flag that locks the transport while a capture runs (a play or seek mid-record would
 * fight the frame-stepped capture), the optional directing `indicator` the wizard anchors over
 * the whole stage, the callback the surface hands its client up through on ready and destroy, the
 * plan whose output aspect sizes the frame (and whose duration the transport reads), the optional
 * `notice` pinned above the frame (the wizard passes the publication caveat when the draft has
 * moved past what is live, so it is on screen for every step rather than only the last one), and
 * the flight's `routeState`: while it is loading or empty the stage overlays the readout and the
 * transport disables, so a bare dark map never reads as broken.
 */
interface PreviewStageProps {
  client: MapClient | null;
  directing?: boolean | undefined;
  indicator?: ReactNode;
  /** Passed straight to {@link PreviewSurface}, which states why the host answers both. */
  mapClient: MountayaMapOptions["client"];
  notice?: ReactNode;
  onClient: (client: MapClient | null) => void;
  plan: CameraPlan;
  recording?: boolean | undefined;
  routeState?: VideoRouteState | undefined;
  transformRequest?: TileRequestTransform | undefined;
}

/**
 * PreviewStage is the persistent right pane of the editor-style wizard: a dark
 * backdrop centering an aspect-true frame that fits the plan's output ratio, with
 * the play/scrub transport on the body surface beneath it. It is rendered on every
 * step (the shell mounts it unconditionally with no key) so the preview map mounts
 * exactly once per wizard open and survives every step change, the one
 * unforgivable regression this layout guards against. The frame is sized to the
 * exact contained box for the plan's output aspect (measured from the backdrop), so
 * a preset or Custom matrix change reshapes it live and MapLibre's container
 * ResizeObserver repaints the map at the new size.
 * The whole stage is the positioned ancestor for the organization directing
 * indicator the wizard passes in, so its Stop dims the frame AND the transport
 * together. On a narrow viewport the stage takes a fixed height and sits above the
 * settings rail; from the medium breakpoint it fills the column beside the rail.
 */
export const PreviewStage = ({
  client,
  directing,
  indicator,
  mapClient,
  notice,
  onClient,
  plan,
  recording,
  routeState = "ready",
  transformRequest,
}: PreviewStageProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const ratio = aspectRatio(plan.output.aspect);

  // The backdrop is measured so the frame can be sized to the exact contained box for
  // the output aspect. A flex item sized purely by `aspect-ratio` does not reliably
  // reshape across aspects (a ratio wider than the backdrop stays clipped to the
  // backdrop's shape), so the frame's pixel size is computed from the measured
  // backdrop instead, recomputed on an aspect change and on any backdrop resize.
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const [frameSize, setFrameSize] = useState<FrameSize | null>(null);

  useLayoutEffect(() => {
    const backdrop = backdropRef.current;
    if (!backdrop) {
      return;
    }

    const measure = () => {
      const rect = backdrop.getBoundingClientRect();
      setFrameSize(containedFrameSize(rect.width, rect.height, ratio));
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(measure);
    observer.observe(backdrop);

    return () => observer.disconnect();
  }, [ratio]);

  // Once the stage has laid out, the measured pixel box is the source of truth; before
  // that (and in a test with no layout engine) the frame falls back to the CSS
  // aspect-ratio box so it still renders sensibly.
  const frameStyle = useMemo<CSSProperties>(
    () =>
      frameSize
        ? { height: frameSize.height, width: frameSize.width }
        : { ...frameBaseStyle, aspectRatio: ratio },
    [frameSize, ratio],
  );

  return (
    // mantine:exempt (see stageBackdropStyle): the stage is a flex column, and Box takes
    // no prop for a direction. Its `pos` makes it the ancestor the directing indicator
    // Overlay fills: the whole stage, the aspect frame's backdrop and the transport bar,
    // so a single Stop dims the entire preview region.
    <Box
      bg="dark.8"
      className={"mtya-preview-stage"}
      miw={0}
      pos="relative"
      style={stageBackdropStyle}
    >
      {/* The publication caveat, above the frame it is about. It takes its own row
          rather than floating over the frame so it never covers the shot the user is
          composing, and it sits inside the stage so every step shows it. */}
      {notice === undefined ? null : (
        <Box p="xs" pb={0}>
          {notice}
        </Box>
      )}

      {/* mantine:exempt (see frameBackdropStyle): centers the fit-contain frame in
          the dark area above the transport. */}
      <Box ref={backdropRef} style={frameBackdropStyle}>
        {/* mantine:exempt (see frameBaseStyle): the aspect-true fit-contain frame the
            preview surface fills; Mantine has no aspect-ratio prop. */}
        <Box data-testid="preview-frame" style={frameStyle}>
          <PreviewSurface
            client={client}
            mapClient={mapClient}
            onClient={onClient}
            plan={plan}
            transformRequest={transformRequest}
          />
        </Box>

        {/* mantine:exempt (see routeStateCoverStyle): the readout floats over the
            frame so the map beneath stays mounted (the one-mount invariant) while
            the detail loads or the itinerary has nothing to fly. */}
        {routeState === "ready" ? null : (
          <Stack align="center" gap="xs" style={routeStateCoverStyle}>
            {routeState === "loading" ? (
              <>
                <Loader size="sm" />
                <Text c="dimmed" size="sm">
                  {words.video.preview.loading}
                </Text>
              </>
            ) : (
              // An empty itinerary and a refused fetch both end the wait, and each
              // says which one it was: the cover must never be a spinner that cannot
              // resolve.
              <Text c="dimmed" size="sm">
                {routeState === "error" ? words.video.preview.error : words.video.preview.empty}
              </Text>
            )}
          </Stack>
        )}
      </Box>

      <Box bg="var(--mantine-color-body)" px="md" py="xs">
        {/* The transport also locks while a capture runs: a play or seek
            mid-record would fight the frame-stepped capture for the camera. */}
        <PreviewControls disabled={directing || recording || routeState !== "ready"} plan={plan} />
      </Box>

      {indicator}
    </Box>
  );
};
