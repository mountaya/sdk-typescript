/**
 * How a collaborator is NAMED, and the fallback for one who cannot be.
 *
 * Pure string logic with no React and no renderer in it, which is why it sits here rather than
 * beside the hook that reads a live organization: the resolver is a SEAM a host fills (a
 * directory of people is theirs, and there is no public read of one), so the type has to be
 * nameable from the render-free family that declares the other seams.
 */

/**
 * emailLocalPart returns the portion of an email address before the "@": the
 * friendly fallback label for a collaborator whose account has no display name set.
 * A value with no "@" is returned whole.
 */
export const emailLocalPart = (email: string): string => {
  const at = email.indexOf("@");

  return at === -1 ? email : email.slice(0, at);
};

// Hoisted so peerDraftInitials does not recompile the pattern on each call.
const peerLabelSegmentSplit = /[^a-zA-Z0-9]+/;
const peerLabelNonAlnum = /[^a-zA-Z0-9]/g;

/**
 * peerDraftInitials derives the short token painted at a peer ghost's endpoint when
 * the peer's display name is not (yet) resolvable from the organization's member
 * list: a member read still in flight, or an id absent from it. It reads as
 * initials: the first letter of the id's first two word-ish segments, upper-cased,
 * falling back to the id's first two alphanumerics. A resolved display name is
 * always preferred; this only keeps a ghost labeled rather than anonymous. It sits
 * beside {@link emailLocalPart} because both derive a friendly fallback label for a peer.
 */
export const peerDraftInitials = (userId: string): string => {
  const initials = userId
    .split(peerLabelSegmentSplit)
    .filter(Boolean)
    .slice(0, 2)
    .map((segment) => segment.charAt(0))
    .join("");
  const source = initials.length >= 2 ? initials : userId.replace(peerLabelNonAlnum, "");

  return source.slice(0, 2).toUpperCase() || "?";
};

/**
 * PeerNameResolver maps a collaborator user id to their display name, or null when
 * the id is not (yet) resolvable from the org member list. The caller supplies its
 * own localized fallback for the null case.
 */
export type PeerNameResolver = (userId: string) => string | null;
