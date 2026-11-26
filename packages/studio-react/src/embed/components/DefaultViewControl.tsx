import { Button, Group, Stack, Text } from "@mantine/core";
import { useCallback, useState } from "react";

import { formatLngLat } from "@mountaya/elements/geo";

import { useStudioFormatters } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["embed"] as const;

/**
 * DefaultView is the per-embed default camera the publisher captured: the `center` ([lng, lat], the
 * coordinate the view is framed on), the `zoom`, the `bearing` (degrees, 0 is north) and the
 * `pitch` (degrees). Each is null when unset, and the embedded studio then keeps that channel at
 * its fit-to-route default; all four null is "no default view", and the embed opens on the plain
 * fit. It is the wizard's own presentation state, threaded down to this control, and the
 * snippet/preview read its non-null channels. The center makes the captured view the full anchor:
 * the embed opens on exactly the coordinate the publisher framed, not on the route's own center.
 */
export interface DefaultView {
  bearing: number | null;
  center: [number, number] | null;
  pitch: number | null;
  zoom: number | null;
}

/**
 * emptyDefaultView is the all-null default view the wizard starts at and the Reset
 * action returns to: no default, so the embed opens on the plain fit-to-route.
 */
export const emptyDefaultView: DefaultView = {
  bearing: null,
  center: null,
  pitch: null,
  zoom: null,
};

/**
 * UNSET_READOUT is the placeholder a camera readout shows for an unset channel (before a
 * capture), so each row reads as empty rather than blank: an en dash, the typographic mark of
 * an empty cell.
 */
const UNSET_READOUT = "\u2013";

/**
 * zoomDigits is the one place a zoom is rounded for reading.
 *
 * The coordinate beside it is not rounded here at all: it is written by `formatLngLat`, the one
 * spelling of a position a person reads (latitude first, each with its hemisphere), so this
 * readout and the right-click menu's always print one place the same way.
 */
const zoomDigits: Intl.NumberFormatOptions = { maximumFractionDigits: 1 };

/**
 * DefaultViewControlProps drive the default-view section: the captured view (or
 * all-null) and the capture action. The capture reads the live preview camera and
 * writes the resulting view through the wizard (or leaves it unchanged when the
 * preview is not ready). The control owns no view state: the wizard holds it and
 * threads it down, so the preview, the snippet, and this control read one view. The
 * section's heading owns the reset that clears the view.
 */
interface DefaultViewControlProps {
  /**
   * onCapture reads the live preview camera and writes the captured view (center +
   * zoom + bearing + pitch), or leaves the view unchanged when the preview is not
   * ready. The wizard wires it to the preview-iframe round-trip; it resolves once the
   * round-trip settles, so the button can show progress while it is in flight.
   */
  onCapture: () => Promise<void>;
  /** view is the captured default view (all-null = no default). */
  view: DefaultView;
}

/**
 * DefaultViewControl is the embed's "Default view" body: one "Set current view as default"
 * capture button over a read-only readout of the captured camera. The publisher pans, zooms
 * and pitches the live preview, clicks the button to capture the full anchor (center, zoom,
 * bearing and pitch), and the readouts then reflect it; the section header says how, and its
 * reset clears the view back to the plain fit. It is read-only on purpose (the camera is framed in the preview, not
 * dialed on inputs here), so the values are confirmation, not controls. The capture button
 * shows a pending state while the preview round-trip is in flight. With no view captured
 * every channel reads a dash. Every camera read goes through the preview round-trip the
 * wizard owns; this control never touches a map.
 */
export const DefaultViewControl = ({ onCapture, view }: DefaultViewControlProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { formatNumber } = useStudioFormatters();

  // The capture round-trip is async (a postMessage to the preview iframe that resolves
  // within a frame, or a short timeout); a pending flag drives the button's loader so
  // the click has immediate feedback and a second click cannot stack a capture.
  const [capturing, setCapturing] = useState(false);

  const handleCapture = useCallback(async () => {
    setCapturing(true);
    try {
      await onCapture();
    } finally {
      setCapturing(false);
    }
  }, [onCapture]);

  const hasView =
    view.zoom !== null || view.bearing !== null || view.pitch !== null || view.center !== null;

  // The read-only camera readouts in capture order (zoom, bearing, pitch, center): each
  // formatted from its channel, or a dash before a capture. Derived during render: the
  // values are pure functions of the view, never effects.
  const readouts: { label: string; value: string }[] = [
    {
      label: words.embed.defaultView.zoomLabel,
      value: view.zoom === null ? UNSET_READOUT : formatNumber(view.zoom, zoomDigits),
    },
    {
      label: words.embed.defaultView.bearingLabel,
      value: view.bearing === null ? UNSET_READOUT : `${Math.round(view.bearing)}°`,
    },
    {
      label: words.embed.defaultView.pitchLabel,
      value: view.pitch === null ? UNSET_READOUT : `${Math.round(view.pitch)}°`,
    },
    {
      label: words.embed.defaultView.centerLabel,
      // A centre that names no place states nothing, as no centre does.
      value: (view.center === null ? null : formatLngLat(view.center)) ?? UNSET_READOUT,
    },
  ];

  return (
    <Stack gap="sm">
      <Button
        leftSection={<Glyph name="action-capture-view" size={iconSizes.sm} />}
        loading={capturing}
        onClick={() => {
          void handleCapture();
        }}
        variant="light"
      >
        {words.embed.defaultView.capture}
      </Button>

      <Stack gap="xxs">
        {readouts.map((readout) => (
          <Group justify="space-between" key={readout.label}>
            <Text c="dimmed" size="xs">
              {readout.label}
            </Text>
            <Text c={hasView ? undefined : "dimmed"} fw={600}>
              {readout.value}
            </Text>
          </Group>
        ))}
      </Stack>
    </Stack>
  );
};
