/**
 * SocialShareTargetId names a social destination the share sheet can post an itinerary
 * link to from a desktop browser. The set is bounded to the networks that expose a
 * documented web share-intent URL. Instagram, TikTok, and Strava are deliberately
 * absent, as they offer no web intent and are reachable only through the mobile OS
 * share sheet (navigator.share), which desktop does not surface.
 */
export type SocialShareTargetId =
  | "x"
  | "facebook"
  | "whatsapp"
  | "telegram"
  | "reddit"
  | "linkedin"
  | "email";

/**
 * SocialShareTarget is one destination in the share sheet: its stable id (which keys
 * both the localized label and the brand glyph in the web layer) and a pure builder
 * that composes the destination's web share-intent URL from the itinerary link and a
 * short message. buildHref percent-encodes every value it interpolates, so a link
 * carrying a share token (or a name with reserved characters) can never break out of
 * its query parameter.
 */
export interface SocialShareTarget {
  buildHref: (url: string, text: string) => string;
  id: SocialShareTargetId;
}

/**
 * buildShareText composes the message a social post leads with: the itinerary name,
 * followed by its already-formatted distance/ascent readout when present. The meta
 * is formatted in the viewer's units by the caller (this module stays locale- and
 * unit-agnostic), so an absent readout yields just the name rather than a dangling
 * separator. The destination link rides separately in each target's URL, so the text
 * is the caption alone.
 *
 * @param name The itinerary's name.
 * @param meta The formatted readout, or null when there is none to show.
 *
 * @example
 * ```ts
 * const text = buildShareText("Tour du Mont Blanc", "170 km");
 * // text is "Tour du Mont Blanc · 170 km"
 * ```
 */
export const buildShareText = (name: string, meta: string | null): string =>
  meta ? `${name} · ${meta}` : name;

/**
 * SOCIAL_SHARE_TARGETS is the ordered set of desktop share destinations the sheet renders,
 * each a pure link builder. Facebook and LinkedIn read only the URL (their crawlers
 * derive the caption from the page), while X, WhatsApp, Telegram, Reddit, and email
 * carry the composed message alongside the link. WhatsApp accepts a single `text`
 * field, so the link is appended to the caption there. Ordered by how an outdoor
 * itinerary is most commonly shared; the array order is the render order.
 */
export const SOCIAL_SHARE_TARGETS: readonly SocialShareTarget[] = [
  {
    buildHref: (url, text) => `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`,
    id: "whatsapp",
  },
  {
    buildHref: (url, text) =>
      `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`,
    id: "x",
  },
  {
    buildHref: (url, text) =>
      `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`,
    id: "telegram",
  },
  {
    buildHref: (url) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
    id: "facebook",
  },
  {
    buildHref: (url, text) =>
      `https://www.reddit.com/submit?url=${encodeURIComponent(url)}&title=${encodeURIComponent(text)}`,
    id: "reddit",
  },
  {
    buildHref: (url) =>
      `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`,
    id: "linkedin",
  },
  {
    buildHref: (url, text) =>
      `mailto:?subject=${encodeURIComponent(text)}&body=${encodeURIComponent(url)}`,
    id: "email",
  },
];
