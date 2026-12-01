import { describe, expect, test } from "vite-plus/test";

import { buildShareText, SOCIAL_SHARE_TARGETS, type SocialShareTargetId } from "./targets.js";

// A link carrying a share token plus reserved characters, so the encoding assertions
// prove the whole URL rides in one query parameter rather than leaking structure.
const LINK = "https://app.mountaya.com/studio/share?itinerary_id=abc&share_token=share_deadbeef";
const TEXT = "Rugged Loop · 42.9 km · 3,680 m";

const targetsById = new Map<SocialShareTargetId, (typeof SOCIAL_SHARE_TARGETS)[number]>(
  SOCIAL_SHARE_TARGETS.map((target) => [target.id, target]),
);

const hrefFor = (id: SocialShareTargetId): string => {
  const target = targetsById.get(id);
  if (!target) {
    throw new Error(`missing share target ${id}`);
  }

  return target.buildHref(LINK, TEXT);
};

describe("buildShareText", () => {
  test("joins the name and formatted meta with an interpunct", () => {
    expect(buildShareText("Rugged Loop", "42.9 km · 3,680 m")).toBe(
      "Rugged Loop · 42.9 km · 3,680 m",
    );
  });

  test("falls back to the bare name when no meta is present", () => {
    expect(buildShareText("Rugged Loop", null)).toBe("Rugged Loop");
    expect(buildShareText("Rugged Loop", "")).toBe("Rugged Loop");
  });
});

describe("SOCIAL_SHARE_TARGETS", () => {
  test("every target carries the full, percent-encoded link", () => {
    const encodedLink = encodeURIComponent(LINK);

    for (const target of SOCIAL_SHARE_TARGETS) {
      const href = target.buildHref(LINK, TEXT);

      // The link is present exactly as an encoded value, never raw, so its `?`/`&`
      // can never be read as part of the intent URL's own query.
      expect(href).toContain(encodedLink);
      expect(href).not.toContain(`=${LINK}`);
    }
  });

  test("the id set is exactly the seven desktop-reachable destinations", () => {
    expect(SOCIAL_SHARE_TARGETS.map((target) => target.id).sort()).toEqual(
      ["email", "facebook", "linkedin", "reddit", "telegram", "whatsapp", "x"].sort(),
    );
  });

  test("X carries the caption and the link as separate encoded params", () => {
    const href = hrefFor("x");
    expect(href).toContain(`text=${encodeURIComponent(TEXT)}`);
    expect(href).toContain(`url=${encodeURIComponent(LINK)}`);
    expect(href.startsWith("https://twitter.com/intent/tweet?")).toBe(true);
  });

  test("Facebook and LinkedIn share the URL alone (their crawlers read the caption)", () => {
    expect(hrefFor("facebook")).toBe(
      `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(LINK)}`,
    );
    expect(hrefFor("linkedin")).toBe(
      `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(LINK)}`,
    );
  });

  test("WhatsApp folds the caption and link into its single text field", () => {
    expect(hrefFor("whatsapp")).toBe(
      `https://wa.me/?text=${encodeURIComponent(`${TEXT} ${LINK}`)}`,
    );
  });

  test("email opens a mailto with the caption as subject and the link as body", () => {
    const href = hrefFor("email");
    expect(href.startsWith("mailto:?")).toBe(true);
    expect(href).toContain(`subject=${encodeURIComponent(TEXT)}`);
    expect(href).toContain(`body=${encodeURIComponent(LINK)}`);
  });
});
