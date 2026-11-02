import { useCallback, useMemo, useState } from "react";

import { useCollection } from "@mountaya/client-react";
import {
  buildShareSrc,
  canEditCollection,
  type ShareLinkTarget,
  shareLinkScope,
  type ToolResult,
} from "@mountaya/studio";
import { mapToolError } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioOrganizations } from "../../headless/providers/organizations.js";
import { useStudioAppOrigin } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { ErrorAlert } from "../../primitives/components/ErrorAlert.js";
import { ShareLinkManage } from "../../share/components/ShareLinkManage.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "formError", "share"] as const;

/**
 * ShareCollectionModalBody is the open share-link dialog for a known collection. It
 * hands the whole link lifecycle (read on open, create, rotate, disable, and the confirms
 * around the last two) to the shared ShareLinkManage shell, the same one the
 * itinerary share dialog uses, and supplies the two things that are about a
 * COLLECTION: the header names it, and the note under the link says what the link
 * actually hands over, which is more than one route. It also tells the shell whether the
 * collection can hold a link at all, which a personal collection cannot.
 *
 * There is no publication notice and no social caption here, unlike the itinerary
 * dialog: a collection is never published, and a collection of routes has no single
 * distance or ascent a caption could boast. The one thing that does ride below the
 * link is a notice for a collection record that failed to load, because that is what
 * decides the management controls. Closing dispatches `studio.share.close`, so the modal exits
 * through the single mutation surface.
 */
const ShareCollectionModalBody = ({ collectionId }: { collectionId: string }) => {
  const appOrigin = useStudioAppOrigin();
  // The `studio` namespace, not `layout`: the visitor's share dialog reads the same
  // two strings from `share.collection*`, and a collection that says one thing to its
  // owner and another to the person opening the link is the drift a second copy
  // invites. One pair, one namespace, both dialogs.
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  // The link's token: the one the read on open found, or the one a create or a reset issued;
  // null until one is known, and while the resource has none. Kept in local state because the
  // token is no query: the dialog's engine reads it once and takes each write's answer as the
  // link that stands, so nothing is invalidated and no cache entry holds it.
  const [token, setToken] = useState<string | null>(null);

  // Who may share this collection by link at all: reading, creating, resetting and revoking it all
  // take the edit grant, a write role in the organization that owns it. The answer comes from
  // the collection's own record rather than from the seed the menu dispatched: a capability
  // asserted by the opener could be asserted by anything that dispatches the tool, including
  // the agent.
  //
  // The record answers it directly: the by-id read carries the caller's role in the
  // owning organization, floored for a caller with no grant, so the shared predicate
  // reads the server's own answer instead of re-deriving it from an author id and a
  // membership list. Absent while the record loads and after a failed read, which is
  // the right default: the controls appear once the answer is known.
  const { data: collection, isError } = useCollection(collectionId);
  const canManage = collection !== undefined && canEditCollection(collection.role);

  // Whether the collection can hold a link at all. A share link belongs to an organization,
  // so a PERSONAL collection gets none: the dialog reads and creates nothing for it, offers no reset, and
  // keeps Disable, which its author's `owner` role reaches, for a link made before that rule.
  // The same record answers this, and the read waits for it. A failed read leaves the
  // question to the API, as an unknown organization does everywhere in the studio. The rule
  // is the studio's, one for an itinerary and a collection, asked with the host's own word
  // for personal scope.
  const { isPersonalScope } = useStudioOrganizations();
  const scope = shareLinkScope({ failed: isError, isPersonalScope, record: collection });

  const target = useMemo<ShareLinkTarget>(
    () => ({ id: collectionId, kind: "collection" }),
    [collectionId],
  );

  const close = useCallback(() => {
    void dispatch("studio.share.close", {});
  }, [dispatch]);

  // The opener names the collection by id alone, so the subject is the record's: until it
  // loads, and after a failed read, the header states no subject rather than an empty one.
  const subject = collection?.name;

  // The wording for a refused read or create, most specific first: the server's own already-localized
  // sentence, then the shared copy for the classified code, then the action's own line for a
  // failure carrying no code at all. No resource is named: a link has no name to be taken, so a
  // conflict reads the shared line, as the shell's reset and disable do.
  const resolveLinkError = useCallback(
    (result: Extract<ToolResult, { ok: false }>) =>
      result.detail ||
      (result.code ? mapToolError(result, { copy: words.formError }) : words.share.error),
    [words],
  );

  const link = token !== null ? buildShareSrc(appOrigin, { collectionId, shareToken: token }) : "";

  return (
    <ShareLinkManage
      canManage={canManage}
      // WHICH collection is being shared, in the header's subject slot rather than
      // interpolated into the title.
      description={subject === undefined ? undefined : <DialogSubject name={subject} />}
      link={link}
      // A collection link is wider than an itinerary link: it carries everything
      // inside the collection. That is the one thing a sender has to know before they
      // paste it somewhere, so it rides directly under the URL it qualifies rather
      // than the itinerary rule the field otherwise states.
      note={words.share.collectionNote}
      onClose={close}
      onError={resolveLinkError}
      onToken={setToken}
      // canManage is false while the record is loading AND when the read failed, and a viewer
      // without the grant is sent no read of the link, so a failed read shows no link. The shell would
      // state the write-role rule in its place, a reason that may have nothing to do with why:
      // saying the record could not be read replaces a confident wrong answer with the true
      // one, and points at the fix.
      refusalNote={isError ? <ErrorAlert>{words.share.manageUnknown}</ErrorAlert> : undefined}
      scope={scope}
      target={target}
      title={words.share.collectionTitle}
      token={token}
    />
  );
};

/**
 * ShareCollectionModal mounts the share-link dialog at the studio level whenever the share slot
 * holds a collection: the target `studio.share.open` writes for one (its id). Reading the slot
 * with a narrow selector keeps the rest of the studio from re-rendering as it opens and closes.
 * Keying the body on the collection id resets its token and confirm state for each fresh target.
 */
export const ShareCollectionModal = () => {
  const collectionId = useUiStore((state) =>
    state.share?.kind === "collection" ? state.share.id : null,
  );
  if (collectionId === null) {
    return null;
  }

  return <ShareCollectionModalBody collectionId={collectionId} key={collectionId} />;
};
