import { createElement, useId, useMemo } from "react";

import type { MountayaMap, MountayaMapOptions } from "@mountaya/elements";
import { parseGlyph, watermarkArtwork } from "@mountaya/elements/icons";
import { organizationWatermark, type WatermarkPage } from "@mountaya/elements/style";

import { useMountayaOrganization } from "../headless/hooks/useMountayaOrganization.js";
import { useMountayaLanguage } from "../headless/providers/MountayaElementsProvider.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../hooks/useMountayaScopedStrings.js";
import { reactAttributes } from "../primitives/components/Glyph.js";

/** The sections these words come from. */
const SECTIONS = ["watermark"] as const;

/**
 * The props of {@link MapWatermark}: the client the map draws with, the map where it holds one, and
 * an override of the label it carries. None of them takes the mark off.
 */
interface MapWatermarkProps {
  readonly client: MountayaMapOptions["client"] | null | undefined;
  readonly map?: MountayaMap | null | undefined;
  /** Overrides the label the mark carries for a reader who hears it. */
  readonly strings?: ScopedElementStrings<(typeof SECTIONS)[number]> | undefined;
}

/**
 * The browser document the map is drawn in: its origin, and whether no frame holds it. Outside a
 * browser there is none.
 */
const browserPage = (): WatermarkPage | null =>
  typeof window === "undefined"
    ? null
    : { origin: window.location.origin, topLevel: window.self === window.top };

/**
 * MapWatermark is the Mountaya mark a map draws over its canvas, as the hosted embed does
 * (`geo.organization.watermark`): drawn unless the map's organization holds white label, and on
 * no top-level page of Mountaya's own. Nothing turns it off: it takes no prop that would.
 *
 * It is the contract's drawing, from its path data, its gradients, its opacity and its shadow,
 * 180 logical pixels wide at four pixels past the map's top-left corner, so the margin the drawing
 * keeps round the mark falls outside the map. It stands above the canvas and beneath the map's
 * panels and its readout. A press opens Mountaya's site in a new browsing context that cannot
 * reach the page, in the reader's language where the site has a page in it.
 */
export const MapWatermark = ({ client, map, strings }: MapWatermarkProps) => {
  const { read, organization } = useMountayaOrganization(client, map);
  const { watermark } = useMountayaScopedStrings(SECTIONS, strings);
  const language = useMountayaLanguage();
  const id = useId();
  const shapes = useMemo(
    () => watermarkArtwork.shapes.map((shape) => ({ elements: parseGlyph(shape.markup), shape })),
    [],
  );

  const placement = organizationWatermark(read, organization?.white_label, language, browserPage());
  if (placement === null) {
    return null;
  }

  const { frame } = placement;
  const { shadow } = watermarkArtwork;
  const filterId = `${id}-shadow`;

  return (
    <a
      className="mtya-watermark"
      href={placement.href}
      rel="noopener noreferrer"
      style={{ height: frame.height, left: frame.x, top: frame.y, width: frame.width }}
      target="_blank"
    >
      {/* The mark's name for a reader who hears it: the drawing itself is hidden. */}
      <span className="mtya-visually-hidden">{watermark.label}</span>
      <svg
        aria-hidden="true"
        focusable="false"
        height="100%"
        viewBox={watermarkArtwork.viewBox.join(" ")}
        width="100%"
      >
        <defs>
          <filter colorInterpolationFilters="sRGB" id={filterId}>
            <feDropShadow
              dx={shadow.dx}
              dy={shadow.dy}
              floodColor={shadow.hex}
              floodOpacity={shadow.opacity}
              stdDeviation={shadow.blur / 2}
            />
          </filter>
          {shapes.map(({ shape }, index) =>
            shape.fill.linear === undefined ? null : (
              <linearGradient
                gradientUnits="userSpaceOnUse"
                id={`${id}-fill-${index}`}
                key={index}
                x1={shape.fill.linear.from[0]}
                x2={shape.fill.linear.to[0]}
                y1={shape.fill.linear.from[1]}
                y2={shape.fill.linear.to[1]}
              >
                {shape.fill.linear.stops.map((stop) => (
                  <stop
                    key={stop.offset}
                    offset={stop.offset}
                    stopColor={stop.hex}
                    stopOpacity={stop.opacity ?? 1}
                  />
                ))}
              </linearGradient>
            ),
          )}
        </defs>
        <g filter={`url(#${filterId})`} opacity={watermarkArtwork.opacity}>
          {shapes.flatMap(({ elements, shape }, index) =>
            elements.map((element, part) =>
              createElement(element.tag, {
                ...reactAttributes(element.attributes),
                fill:
                  shape.fill.linear === undefined ? shape.fill.hex : `url(#${id}-fill-${index})`,
                key: `${index}-${part}`,
              }),
            ),
          )}
        </g>
      </svg>
    </a>
  );
};
