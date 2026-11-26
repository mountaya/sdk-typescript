/**
 * webAddressShape is how a web address opens: `http` or `https` in lower case, a colon and two
 * slashes.
 *
 * It is the contract's own `pattern` on every web address a waypoint carries (a contact's
 * `website` and `booking_url`, a photo's and a link's `url`), and the API holds a value to it as
 * written: a scheme in capitals is refused there.
 */
export const webAddressShape = /^https?:\/\//;

/**
 * The host an address names, where the API reads it: what follows the two slashes, up to the first
 * `/`, `?` or `#`, with no white space and no backslash in it.
 *
 * Held beside the parser because the two read a host differently. The platform's URL parser skips
 * extra slashes, reads a backslash as one and trims the ends of the value, so it finds a host in
 * `https:///example.com` and in `https://example.com ` where the API finds none or refuses the
 * one it finds.
 */
const webAddressHostShape = /^[a-z]+:\/\/[^\s/\\?#]+(?:[/?#]|$)/;

/** A percent sign that two hexadecimal digits do not follow: an escape no parser can read. */
const malformedEscape = /%(?![0-9A-Fa-f]{2})/;

/** An escape that spells an ASCII character, which the API refuses in a host. */
const asciiEscape = /%[0-7][0-9A-Fa-f]/;

/** Reports an ASCII control character anywhere in `value`: U+0000 to U+001F, and U+007F. */
const holdsControlCharacter = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit < 0x20 || unit === 0x7f) {
      return true;
    }
  }

  return false;
};

/**
 * Reports an address whose characters the API's parser refuses where the platform's URL parser
 * keeps them: a control character anywhere, a malformed escape outside the query, and an escape
 * in the host that spells an ASCII character.
 *
 * The API reads the query as written, so a bare percent sign passes there and nowhere else.
 */
const holdsRefusedCharacters = (value: string): boolean => {
  if (holdsControlCharacter(value)) {
    return true;
  }

  const hash = value.indexOf("#");
  const beforeFragment = hash === -1 ? value : value.slice(0, hash);
  const fragment = hash === -1 ? "" : value.slice(hash + 1);
  const mark = beforeFragment.indexOf("?");
  const beforeQuery = mark === -1 ? beforeFragment : beforeFragment.slice(0, mark);
  if (malformedEscape.test(beforeQuery) || malformedEscape.test(fragment)) {
    return true;
  }

  const authority = beforeQuery.slice(beforeQuery.indexOf("//") + 2).split("/", 1)[0] ?? "";

  return asciiEscape.test(authority.slice(authority.lastIndexOf("@") + 1));
};

/**
 * Matches a host name that ends in a number written in another script's decimal digits than
 * ASCII's: `refuge.example.١٢`, in Arabic-Indic digits, for one.
 *
 * A URL parser reads a host that ends in a number as an IPv4 address and refuses one that is not
 * well formed, but it finds that number in ASCII digits alone, after its mapping, and what its
 * mapping makes of another script's digits is the Unicode version of the runtime's: Node 22
 * encodes Arabic-Indic digits into an ASCII label and keeps the address, Node 26 refuses it. The
 * rule is the contract's, so it is read here, as the native SDKs read it: a number ending a name,
 * in any script's decimal digits (Unicode's general category Nd), one of them at least not ASCII's.
 *
 * Read in order: the scheme and its slashes, the credentials if any, every label but the last, the
 * last label, a trailing dot, a port, then the end of the host. A host ending in ASCII digits is
 * left to the parser, which takes a well-formed IPv4 address and refuses any other, and so is an
 * address literal in brackets, whose `[` no label holds.
 */
const endsInAnotherScriptsNumber =
  /^[a-z]+:\/\/(?:[^\s/?#@]*@)?(?:[^\s/?#:.@[]*\.)*(?=\p{Nd}*(?!\d)\p{Nd})\p{Nd}+\.?(?::\d*)?(?:[/?#]|$)/u;

/**
 * isWebAddress reports an absolute `http` or `https` address the API accepts: the scheme in lower
 * case, two slashes, then a host, and no character the API's parser refuses.
 *
 * It is the one predicate for the rule. Every address a place records is drawn as something a
 * reader acts on (an anchor, an image source), so `javascript:` and `data:` are refused here, in
 * the API, and in the contract's own pattern, because a value reaches a renderer through any of
 * the three. A form shows its field error by it and a card anchors an address by it, so a value
 * with no error is a value the save takes and the card links.
 *
 * It answers by {@link webAddressShape}, then by where the host stands, then by the characters the
 * API's parser refuses (a control character, a percent sign that opens no escape outside the
 * query), then by a name ending in another script's decimal digits, which a runtime's parser reads
 * as its Unicode version does, then by the platform's URL parser, which is called in a `try`
 * because it throws on an address it cannot read.
 *
 * The value is read as written: white space at either end is no part of an address, and a caller
 * that reads a stored value trims it first.
 *
 * @param value The address, as written.
 * @returns `true` where a renderer may link `value` and the API takes it on a write.
 *
 * @example
 * ```ts
 * import { isWebAddress } from "@mountaya/elements/profile";
 *
 * isWebAddress("https://refuge.example/topo"); // true
 * isWebAddress("javascript:alert(1)"); // false
 * isWebAddress("https:refuge.example"); // false, no host after two slashes
 * ```
 */
export const isWebAddress = (value: string): boolean => {
  if (!webAddressShape.test(value) || !webAddressHostShape.test(value)) {
    return false;
  }

  if (holdsRefusedCharacters(value) || endsInAnotherScriptsNumber.test(value)) {
    return false;
  }

  try {
    return new URL(value).host !== "";
  } catch {
    return false;
  }
};
