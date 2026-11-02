import { buildShareSrc, type ShareLinkTarget } from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioAppOrigin } from "../../headless/providers/studio.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { useItinerarySubject } from "../../itinerary/hooks/useItinerarySubject.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { ShareSheet } from "./ShareSheet.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "share"] as const;

/** An override of the words {@link ShareViewModal} says. */
export type ShareViewModalStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * ShareLinkIcon is the share-a-LINK glyph, read from the registry the control that
 * opens this dialog reads, so the trigger and the header cannot drift apart.
 */
const ShareLinkIcon = menuActionIcons.shareLink;

/**
 * ShareViewModalProps carry the visitor dialog's inputs: the shared target and its
 * name, the share token (both read straight off the link the visitor already
 * followed), plus the controlled open state and close handler owned by the share nav.
 */
export interface ShareViewModalProps {
  name: string;
  onClose: () => void;
  opened: boolean;
  shareToken: string;
  target: ShareLinkTarget;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: ShareViewModalStrings | undefined;
}

/**
 * ShareViewModal is the visitor-facing share dialog on the read-only /studio/share surface. It
 * reads and creates nothing: the visitor already holds the link, so it issues no mutation and
 * dispatches no tool. It rebuilds the copyable link from the target and token that rode the URL, and presents it
 * read-only; it offers nothing else to act on, and the corner close is its one way out. The open
 * state and close handler are the caller's, because studio.share.open is authenticated-only and
 * denied here, so a bus dispatch would no-op.
 *
 * An ITINERARY link additionally carries the social destinations, whose caption is
 * composed from the one active itinerary in the store, and names that itinerary in the
 * header through the shared subject line. A COLLECTION link carries neither: a collection
 * has no single distance or ascent a caption could boast, so its header simply names
 * the collection and the body is the link alone.
 */
export const ShareViewModal = ({
  name,
  onClose,
  opened,
  shareToken,
  strings,
  target,
}: ShareViewModalProps) => {
  const appOrigin = useStudioAppOrigin();
  const words = useStudioScopedStrings(SECTIONS, strings);

  const isCollection = target.kind === "collection";
  const activeItinerary = useUiStore((state) => state.activeItinerary);
  const itinerary = isCollection ? null : activeItinerary;

  const link = buildShareSrc(
    appOrigin,
    isCollection ? { collectionId: target.id, shareToken } : { itineraryId: target.id, shareToken },
  );

  // The visitor names the itinerary the share token served them. The share token reads the
  // activity catalog too, so the subject carries its glyph; while the catalog has not landed
  // the name and measurements stand alone.
  const subject = useItinerarySubject(itinerary);

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <AppModal
        closeLabel={words.actions.close}
        description={
          isCollection ? (
            <DialogSubject name={name} />
          ) : subject ? (
            <DialogSubject {...subject} />
          ) : (
            // The VISITOR's fallback, not the owner's. `share.description` describes the link
            // an owner reads and creates, on a dialog that creates nothing and belongs to
            // someone who already followed the link.
            words.share.viewDescription
          )
        }
        icon={<ShareLinkIcon size={iconSizes.md} />}
        onClose={onClose}
        opened={opened}
        size="lg"
        title={isCollection ? words.share.collectionTitle : words.share.title}
      >
        {/* The visitor's note, not the sender's: this dialog is opened by someone who
            already followed the link, so it describes what they are looking at rather
            than what handing the link out would do. BOTH kinds pass one, since omitting
            the itinerary's would fall through to ShareSheet's default, which is the sender's
            sentence about what handing the link out exposes. */}
        <ShareSheet.Link
          link={link}
          note={isCollection ? words.share.collectionViewNote : words.share.viewNote}
        />
        {itinerary ? (
          <ShareSheet.Social
            ascent={itinerary.ascent}
            distance={itinerary.distance}
            link={link}
            name={itinerary.name}
          />
        ) : null}
      </AppModal>
    </StudioStringsScope>
  );
};
