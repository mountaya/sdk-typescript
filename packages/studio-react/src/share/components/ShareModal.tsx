import { useCallback, useMemo, useState } from "react";

import {
  buildShareSrc,
  type ShareLinkTarget,
  selectShare,
  shareLinkScope,
  type ToolResult,
} from "@mountaya/studio";
import { mapToolError } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioOrganizations } from "../../headless/providers/organizations.js";
import { useStudioAppOrigin } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useItinerarySubject } from "../../itinerary/hooks/useItinerarySubject.js";
import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { ErrorAlert } from "../../primitives/components/ErrorAlert.js";
import { PublicationNotice } from "../../publication/components/PublicationNotice.js";
import { usePublishedItinerary } from "../../publication/hooks/usePublishedItinerary.js";
import { useCanManageShareLink } from "../hooks/useCanManageShareLink.js";
import { ShareLinkManage } from "./ShareLinkManage.js";
import { ShareSheet } from "./ShareSheet.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "formError", "publish", "share"] as const;

/**
 * ShareManageController is the owner's share-link modal for a known itinerary. It
 * hands the whole link lifecycle (read on open, create, rotate, disable, and the confirms
 * around the last two) to the shared ShareLinkManage shell, and supplies the three
 * things that are about an ITINERARY rather than about a link: the header names the
 * publication the link serves, the body warns when the editor has moved past it, and
 * a row of social destinations carries the caption a recipient would post. The token
 * is held here rather than in the shell because both the URL and that caption are
 * derived from it. Split from the mount guard so a fresh itinerary remounts with
 * clean state. It also tells the shell whether the itinerary can hold a link at all,
 * which a personal itinerary cannot.
 */
const ShareManageController = ({ itineraryId }: { itineraryId: string }) => {
  const appOrigin = useStudioAppOrigin();
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  // The PUBLISHED itinerary powers the social caption, because that is what the
  // recipient of this link opens: a caption boasting the distance the editor reached
  // this morning would describe a route nobody else can see yet. Share can open from any
  // row's menu (not only the active itinerary), so this reads it by id rather than the
  // store. The hook also reports how far the draft has moved past the publication, which
  // is what the notice below is rendered from.
  const { itinerary, publication } = usePublishedItinerary(itineraryId);

  // Who may share this itinerary by link at all: reading, creating, resetting and revoking it all
  // take the edit grant. The DRAFT answers it (the publication snapshot is a different row, and
  // its author and organization are not the permission-bearing ones), and the read above
  // already holds that record, so this rides its cache entry rather than a second request.
  const { data: draft, isError: draftFailed } = useStudioItinerary(itineraryId);
  const canManage = useCanManageShareLink(
    draft ? { createdById: draft.created_by.id, organizationId: draft.organization_id } : null,
  );

  // Whether the itinerary can hold a link at all. A share link belongs to an organization, so
  // a PERSONAL itinerary gets none: the dialog reads and creates nothing for it, offers no reset, and
  // keeps Disable for a link made before that rule. The draft answers this as it answers the
  // capability, and the read waits for it. A failed read leaves the question to the API, as
  // an unknown organization does everywhere in the studio. The rule is the studio's, one for
  // an itinerary and a collection, asked with the host's own word for personal scope.
  const { isPersonalScope } = useStudioOrganizations();
  const scope = shareLinkScope({ failed: draftFailed, isPersonalScope, record: draft });

  // The header names the publication the link serves, not a sentence restating the
  // title. An itinerary with none has nothing to name, so the header falls back to the
  // sentence there. A personal itinerary has no link to serve and the sentence would claim
  // one, so its header names the draft instead.
  const subject = useItinerarySubject(scope === "personal" ? draft : itinerary);

  // The link's token: the one the read on open found, or the one a create or a reset issued;
  // null until one is known, and while the resource has none. Kept in local state because the
  // token is no query: the dialog's engine reads it once and takes each write's answer as the
  // link that stands, so nothing is invalidated and no cache entry holds it.
  const [token, setToken] = useState<string | null>(null);

  const target = useMemo<ShareLinkTarget>(
    () => ({ id: itineraryId, kind: "itinerary" }),
    [itineraryId],
  );

  const close = useCallback(() => {
    void dispatch("studio.share.close", {});
  }, [dispatch]);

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

  const link = token !== null ? buildShareSrc(appOrigin, { itineraryId, shareToken: token }) : "";

  return (
    <ShareLinkManage
      canManage={canManage}
      // WHAT the link will hand over: the publication, which is what a visitor sees
      // whatever the editor has moved on to. The dialog's own note below states the
      // rule; this line states the object.
      description={subject ? <DialogSubject {...subject} /> : words.share.description}
      link={link}
      note={words.share.note}
      onClose={close}
      onError={resolveLinkError}
      onToken={setToken}
      // A failed read of the draft answers no grant, so the link is not read; the reader is told the
      // record could not be read rather than a rule that may not be why.
      refusalNote={draftFailed ? <ErrorAlert>{words.share.manageUnknown}</ErrorAlert> : undefined}
      scope={scope}
      target={target}
      title={words.share.title}
      token={token}
    >
      {/* The caveat rides directly above the destinations it qualifies, in the same
          words and with the same publish button every other surface uses. Unlike the
          file, the print, the embed frame and the recording, a link is worth handing
          out before there is anything behind it: the URL is a promise about a page, it
          stays valid across a later publish, and the visitor who follows it early is
          told the same thing this line says. So share warns where the others block. */}
      {publication === "dirty" || publication === "unpublished" ? (
        <PublicationNotice
          itineraryId={itineraryId}
          organizationId={draft?.organization_id}
          state={publication}
        />
      ) : null}

      {/* The caption describes what the recipient opens, so it exists only once
          there is something published to describe. */}
      {itinerary ? (
        <ShareSheet.Social
          ascent={itinerary.ascent}
          distance={itinerary.distance}
          link={link}
          name={itinerary.name}
        />
      ) : null}
    </ShareLinkManage>
  );
};

/**
 * ShareManageMount mounts the owner's share-link modal at the studio level whenever the
 * UI store holds an open itinerary share target. Reading the slot with a narrow selector keeps the
 * rest of the studio from re-rendering as it opens and closes; keying the controller on
 * the itinerary id resets its token/confirm/mutation state for each fresh open, the same
 * mount-guard shape the export and embed modals use. The chunk is code-split at the
 * studio mount site, so it only loads once a share is opened.
 */
const ShareManageMount = () => {
  const share = useUiStore(selectShare);
  if (share?.kind !== "itinerary") {
    return null;
  }

  return <ShareManageController itineraryId={share.id} key={share.id} />;
};

/**
 * ShareModal is the OWNER's share dialog: it mounts when the UI store holds an open
 * share target, reads the itinerary's link, and creates, rotates or disables it through the
 * bus when its reader asks. The visitor's read-only counterpart is a separate component
 * (ShareViewModal), not a variant of this one: a visitor already holds the link they followed
 * and has nothing to create, and the read on open this surface runs would answer 403 in their
 * session.
 * The capability split is therefore a split of components rather than of branches
 * inside one.
 */
export const ShareModal = () => <ShareManageMount />;
