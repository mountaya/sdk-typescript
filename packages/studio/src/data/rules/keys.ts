/**
 * StudioPublishableKey is one key an embed snippet may carry: the value it writes into the
 * snippet, and the name a publisher recognises it by.
 *
 * Deliberately two strings and not the key RECORD. A publishable key's full shape (its scopes,
 * its revocation stamp, its usage) belongs to key management, the contract's `management`
 * operations, which ask for an administrator's session the wizard's reader may not hold. The
 * wizard's job is to put one string in a snippet, so that is what it is handed, and a host that
 * later reads more of its key records changes nothing here.
 */
export interface StudioPublishableKey {
  key: string;
  name: string;
}

/**
 * PublishableKeySeam hands the embed wizard the keys it may offer, and nothing else.
 *
 * The wizard needs a key to write into the snippet it produces, and getting one is entirely the
 * host's business: which organization the keys belong to, whether this reader may even list
 * them, and what makes a key USABLE for an embed, the `publishing` scope it carries and a
 * revocation it has not met. That last rule reads key management, which only an administrator's
 * session reaches, so the host applies it and hands back the keys that survive. A seam that
 * returned every key and asked the wizard to filter would have the wizard read key management
 * under a reader who may hold no role there.
 *
 * DATA rather than a resolver or a hook, unlike the seams on the tool context. Those exist
 * because a handler must ask at dispatch time, when only the host knows the answer; this one is
 * read during a render, in one place, and a value is what the wizard actually needs. It also
 * keeps the seam speakable from a runtime that has no React, which a `use*` member would not
 * be.
 *
 * `keys` empty covers all three ways of having nothing to offer: still loading, not permitted
 * to look, and genuinely keyless. The wizard treats them identically, with one access-neutral
 * note; distinguishing them would be a distinction no surface makes, and telling a member that
 * keys exist but are not theirs to see is a worse answer than asking an admin to make one.
 *
 * An INTERFACE around one field, which is the point rather than an accident: the wizard needs
 * somewhere to send a publisher who has nothing to select, and where that is depends entirely
 * on the host's own routing. Naming the seam is what leaves room for that answer
 * ({@link PublishableKeySeam.createKeyHref}) without every surface downstream growing a second
 * prop.
 *
 * The whole seam is optional wherever it is accepted. Without it the wizard's key panel asks
 * the publisher to supply a key rather than offering a picker, and everything else (the
 * preview, the configuration, the snippet's other fields) still works.
 */
export interface PublishableKeySeam {
  /**
   * Where a publisher goes to list the sites that may use the key: the host's own page for the
   * organization's allowed domains.
   *
   * A hosted embed loads only on a site that list names, and a key called from a browser is
   * refused on a site it leaves out, so the wizard states the list and sends a publisher to
   * it. An href for the reason {@link PublishableKeySeam.createKeyHref} is one: the wizard
   * holds unsaved configuration, and a link that opens a new tab keeps it where it stands.
   *
   * Omitted, the wizard states what the list holds and sends the publisher nowhere.
   */
  allowedDomainsHref?: string | undefined;
  /**
   * Where a publisher goes to MAKE a key, when the list has nothing to offer.
   *
   * The wizard has to send a publisher with no key somewhere, and where that is depends entirely
   * on the host's own routing. It is an href rather than a control because the wizard holds
   * unsaved configuration: a link that opens a new tab keeps the wizard where it was, which an
   * in-app navigation would not.
   *
   * Omitted, the note still reads: it asks an admin to create a key and stops, which is the
   * right sentence for a host whose key management is somewhere this wizard cannot name.
   */
  createKeyHref?: string | undefined;
  /** The keys the wizard may offer this reader; empty when there is none to offer. */
  keys: readonly StudioPublishableKey[];
  /**
   * Where a publisher goes to change whether embeds require a session token, when the host's
   * own rule says they do.
   *
   * The wizard never mutates that rule (it surfaces the requirement and where to change it),
   * so a destination is the whole of what it needs. Omitted, the requirement is stated and the
   * publisher is not sent anywhere.
   */
  sessionTokenHref?: string | undefined;
}

/**
 * KEY_PREFIX_LENGTH / KEY_SUFFIX_LENGTH bound the visible head and tail of an abbreviated key.
 *
 * A publishable key is safe to display in full and too long to read at a glance: it is `pk_`
 * followed by 32 lowercase hex characters, with nothing between the two that names an
 * environment. So the head keeps the prefix, which says what kind of key it is, and the first
 * few characters after it, and the tail keeps enough to tell two keys apart.
 */
const KEY_PREFIX_LENGTH = 7;
const KEY_SUFFIX_LENGTH = 4;

/**
 * truncateKey middle-ellipsizes a key for display.
 *
 * A key short enough that the head and the tail would overlap is returned unchanged, so the
 * abbreviation never invents characters or reads longer than the value it stands for.
 */
export const truncateKey = (key: string): string =>
  key.length <= KEY_PREFIX_LENGTH + KEY_SUFFIX_LENGTH + 1
    ? key
    : `${key.slice(0, KEY_PREFIX_LENGTH)}…${key.slice(-KEY_SUFFIX_LENGTH)}`;
