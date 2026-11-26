/**
 * What a map takes from its organization: the Mountaya watermark, unless the organization holds
 * white label. Nothing else a map shows follows its organization: every other setting is its
 * host's, else the SDK's own.
 *
 * The rule reads the organization as the map's read of it answered (`map.organization.read`). It
 * does not read the organization itself: the map does, once per publishable key.
 */
import { watermarkArtwork } from "../../icons/rules/artwork.gen.js";
import { elementsLayout } from "./layout.gen.js";

/**
 * Where a map's read of its organization stands: answered, waiting, failed, past the transport's
 * own time budget, or never made, for a client holding no publishable key.
 */
export type OrganizationReadState = "answered" | "failed" | "no-key" | "timed-out" | "waiting";

/** The browser document a map is drawn in: its serialized origin, and whether no frame holds it. */
export interface WatermarkPage {
  readonly origin: string;
  readonly topLevel: boolean;
}

/** The watermark a map draws: its drawing, its frame from the map's top-left corner, its link. */
export interface WatermarkPlacement {
  readonly drawing: "watermark";
  readonly frame: {
    readonly height: number;
    readonly width: number;
    readonly x: number;
    readonly y: number;
  };
  readonly href: string;
  /** The word of the elements' copy the mark is labelled by for assistive technology. */
  readonly label: "watermark.label";
}

/**
 * Mountaya's own origins, compared whole. A top-level page on one of them omits the mark, since
 * its visitor is already on Mountaya; the hosted embed an integrator frames is served from the
 * first, so a framed page keeps it.
 */
const FIRST_PARTY_ORIGINS: readonly string[] = [
  "https://app.mountaya.com",
  "https://mountaya.com",
  "https://www.mountaya.com",
];

/** The page the mark links to, by the language of the elements' words. */
const watermarkLinks: Readonly<Record<string, string>> = {
  en: "https://www.mountaya.com/en/",
  fr: "https://www.mountaya.com/fr/",
};

/** The page the mark links to in every other language. */
const WATERMARK_ROOT = "https://www.mountaya.com/";

/**
 * organizationWatermark answers whether a map draws the Mountaya watermark, and where.
 *
 * While the read of the map's organization is waiting, no mark; once it answers, the mark unless
 * `white_label` is true. A read that failed or reached the transport's time budget draws it, and
 * so does a client holding no publishable key, which reads nothing. One other case omits it: a
 * top-level browser page on one of Mountaya's own origins. Nothing else does, and no element
 * offers a way to.
 *
 * @param read Where the read of the organization stands.
 * @param whiteLabel The organization's `white_label`, read where the read answered.
 * @param language The language the elements' words are in.
 * @param page The browser document the map is drawn in, or `null` outside a browser.
 * @returns The mark's placement, or `null` where none is drawn.
 */
export const organizationWatermark = (
  read: OrganizationReadState,
  whiteLabel: boolean | undefined,
  language: string,
  page: WatermarkPage | null,
): WatermarkPlacement | null => {
  if (read === "waiting" || (read === "answered" && whiteLabel === true)) {
    return null;
  }
  if (page?.topLevel === true && FIRST_PARTY_ORIGINS.includes(page.origin)) {
    return null;
  }

  const [, , boxWidth, boxHeight] = watermarkArtwork.viewBox;
  const width = elementsLayout["watermark-width"];
  const inset = elementsLayout["watermark-inset"];

  return {
    drawing: "watermark",
    frame: { height: (width * boxHeight) / boxWidth, width, x: inset, y: inset },
    href: watermarkLinks[language] ?? WATERMARK_ROOT,
    label: "watermark.label",
  };
};
