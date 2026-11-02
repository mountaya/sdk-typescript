import { Box, Image, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { createContext, type ReactNode, use, useEffect, useMemo } from "react";

import { EMPTY_SEGMENTS, importSegmentCounts, selectImportSession } from "@mountaya/studio";

import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioStorage } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { iconSizes } from "../../rules/sizing.js";
import type { ImportRoutingGuidePictures } from "../rules/routingGuidePictures.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "import"] as const;

/**
 * ILLUSTRATED_SECTIONS are the two arguments the guide makes in pictures, each a
 * before/after of the SAME ground so the only variable is what matching did to it:
 * first the line the reader gets, then the points they will have to move to change
 * it. Everything else the guide says is prose, because it has nothing to show.
 *
 * Each entry names its i18n stem (`<key>Title` and `<key>Body` under `import.guide`),
 * so a section is a row here rather than another block of near-identical JSX, and the
 * copy and the pictures stay declared side by side. A side is the picture's name in
 * {@link ImportRoutingGuidePictures}, which is also the stem of its caption and its alt text.
 */
const ILLUSTRATED_SECTIONS = [
  { key: "precision", sides: ["recorded", "matched"] },
  { key: "editable", sides: ["manyPoints", "fewPoints"] },
] as const;

/** One side of a comparison the host supplied: the picture's name and where it is served. */
interface SuppliedSide {
  readonly name: keyof ImportRoutingGuidePictures;
  readonly src: string;
}

/**
 * suppliedSides answers a comparison's two pictures when the host supplied both, and none
 * otherwise: a comparison is shown whole or not at all.
 */
const suppliedSides = (
  names: readonly (keyof ImportRoutingGuidePictures)[],
  pictures: ImportRoutingGuidePictures,
): readonly SuppliedSide[] => {
  const sides = names.flatMap((name) => {
    const src = pictures[name];

    return src === undefined || src === "" ? [] : [{ name, src }];
  });

  return sides.length === names.length ? sides : [];
};

/**
 * TEXT_SECTIONS are the arguments that have nothing to photograph. One survives:
 * when keeping the recording is the right answer. Same i18n stem convention as the
 * illustrated ones, and a list rather than a single block so a second one is a word
 * here.
 */
const TEXT_SECTIONS = ["exact"] as const;

/**
 * ImportRoutingGuideModalProps carry the controlled disclosure plus, once a preview
 * has resolved, the two counts that make the explanation the reader's own: how many
 * of their segments could be matched to the trail network, out of how many. Both are
 * optional because the guide also introduces itself at the dropzone step, where
 * there is no file yet and a zero would be a statement about nothing.
 */
interface ImportRoutingGuideModalProps {
  matchedCount?: number | undefined;
  onClose: () => void;
  opened: boolean;
  /**
   * The pictures the two comparisons are drawn from, as the host serves them.
   *
   * @default {} No picture: both arguments are made in words.
   */
  pictures?: ImportRoutingGuidePictures | undefined;
  totalCount?: number | undefined;
}

/**
 * ImportRoutingGuideModal answers the question the import is built around: what
 * matching a recorded track to the trail network actually buys, and when keeping the
 * recording is the right answer instead.
 *
 * It argues in pictures twice, because both differences are visual ones no paragraph
 * lands in the time a reader gives a dialog. First the LINE: a GPS trace cutting
 * across the ground beside the same stretch drawn on the trail. Then the POINTS,
 * which is the argument that decides whether the import is usable at all: a matched
 * segment is a handful of draggable points over tens of kilometers, while the same
 * stretch as recorded is thousands of them. One is an itinerary someone will edit;
 * the other is a line they will only ever look at.
 *
 * The prose that follows covers the one thing that cannot be shown (when the
 * recording should be kept), and it closes on the reader's own file when there is
 * one, because "9 of 11 segments could be matched" settles the choice faster than
 * any amount of general argument.
 *
 * A read-only reference dialog: it holds no state, dispatches nothing, and its open
 * flag is ImportRoutingGuideProvider's.
 */
export const ImportRoutingGuideModal = ({
  matchedCount,
  onClose,
  opened,
  pictures = noPictures,
  totalCount,
}: ImportRoutingGuideModalProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <AppModal
      closeLabel={words.actions.close}
      description={words.import.guide.description}
      // The glyph the links that open this wear. NOT the route glyph the snapped
      // segment control carries: the action registry owns that one for "change
      // engine", and a header borrowing it would name this dialog with a menu verb's
      // picture. NOT the activity guide's books either: two reference dialogs a
      // click apart that wear the same glyph are the confusion this one exists to end.
      icon={<Glyph name="help" size={iconSizes.md} />}
      onClose={onClose}
      opened={opened}
      // Wider than a form dialog: the captures are the argument, and at the default
      // width they shrink to thumbnails that show a squiggle rather than a route.
      size="lg"
      title={words.import.guide.title}
    >
      <Stack gap="md">
        {ILLUSTRATED_SECTIONS.map((section) => {
          const sides = suppliedSides(section.sides, pictures);

          return (
            <Stack gap="xs" key={section.key}>
              <Text variant="section-label">{words.import.guide[`${section.key}Title`]}</Text>

              {/* Side by side in anything but the narrowest studio: the comparison IS the
                  adjacency, and stacked they read as two unrelated pictures. A comparison
                  the host supplied no pictures for leaves the section its words. */}
              {sides.length === 0 ? null : (
                <Box className={"mtya-routing-guide-pair"}>
                  {sides.map((side) => (
                    <div className={"mtya-routing-guide-frame"} key={side.name}>
                      <Image
                        alt={words.import.guide.comparison[`${side.name}Alt`]}
                        className={"mtya-routing-guide-comparison"}
                        radius="md"
                        src={side.src}
                      />
                      <Text className={"mtya-routing-guide-caption"} size="xs">
                        {words.import.guide.comparison[`${side.name}Caption`]}
                      </Text>
                    </div>
                  ))}
                </Box>
              )}

              <Text c="dimmed" size="xs">
                {words.import.guide[`${section.key}Body`]}
              </Text>
            </Stack>
          );
        })}

        {TEXT_SECTIONS.map((key) => (
          <Stack gap="xxs" key={key}>
            <Text variant="section-label">{words.import.guide[`${key}Title`]}</Text>
            <Text c="dimmed" size="xs">
              {words.import.guide[`${key}Body`]}
            </Text>
          </Stack>
        ))}

        {/* The reader's own file, last: the sections above are the argument, and this
            is the only line that says how much of it applies to what they dropped. It
            is absent at the dropzone step, where there is nothing to count yet. */}
        {matchedCount === undefined || totalCount === undefined ? null : (
          <Stack gap="xxs">
            <Text variant="section-label">{words.import.guide.yourFile}</Text>
            <Text c="dimmed" size="xs">
              {words.import.guide.yourFileMatched(matchedCount, totalCount)}
            </Text>
          </Stack>
        )}
      </Stack>
    </AppModal>
  );
};

/** No picture, as one object: the dialog a host handed none draws from it on every render. */
const noPictures: ImportRoutingGuidePictures = {};

/**
 * SEEN is the stored marker. The key's presence is the fact; the value is a readable stamp.
 *
 * The key itself is `import.routingGuideSeen` on the storage seam: a member of a closed vocabulary
 * rather than a string composed here, so a host can see what this studio keeps, and the seam
 * namespaces where it lands. Going through the seam rather than `localStorage` is what lets a kiosk
 * deployment say "remember nothing", and keeps the read a private-mode Safari window throws on out
 * of a component body.
 */
const SEEN = "1";

/**
 * ImportRoutingGuideControls is what a surface needs in order to send a reader to
 * the guide: the opener, and nothing else. The dialog is read-only reference
 * material, so no caller has any reason to close it or to know whether it is open.
 */
export interface ImportRoutingGuideControls {
  open: () => void;
}

/**
 * ImportRoutingGuideContext carries the opener. The default is a no-op so a
 * component rendered outside the provider (a unit test mounting one control in
 * isolation) simply offers a link that does nothing, rather than throwing.
 */
const ImportRoutingGuideContext = createContext<ImportRoutingGuideControls>({ open: () => {} });

/**
 * useImportRoutingGuide returns the guide's opener. Both halves of the import flow
 * reach it: the dropzone step, where the reader has not yet seen what matching a
 * recording to the trail network does, and the staging list, where the per-segment
 * toggles act on it.
 */
export const useImportRoutingGuide = (): ImportRoutingGuideControls =>
  use(ImportRoutingGuideContext);

/**
 * ImportRoutingGuideProviderProps carry the subtree that may open the guide, and the pictures
 * the guide argues with.
 */
export interface ImportRoutingGuideProviderProps {
  children: ReactNode;
  /**
   * The pictures the guide's two comparisons are drawn from, each as a URL the host serves.
   * The package ships none, so a host that supplies none gets both arguments in words.
   *
   * @default {} No picture.
   */
  pictures?: ImportRoutingGuidePictures | undefined;
}

/**
 * ImportRoutingGuideProvider owns the routing guide's open flag and renders the one
 * dialog for the whole studio.
 *
 * A flag local to the import fork makes that fork the only door, so
 * the explanation of the feature the import is built around is reachable only
 * AFTER the decision has been framed, and only from one surface.
 * It introduces itself instead: the first time a browser opens the import surface the
 * dialog opens with it, and after that the link on the dropzone step and the one
 * beside the segment list reopen it on demand.
 *
 * Once per BROWSER, not once per session. A reader importing their fifth GPX is not
 * asking to be taught; a dialog that reappears every time becomes a thing to dismiss
 * rather than read, which costs exactly the attention it was added to win.
 *
 * It stays out of the tool bus deliberately, exactly as the activity guide does.
 * This is panel state (which reference material is on screen), not a mutation of
 * the itinerary, and the tool bus is the mutation surface.
 */
export const ImportRoutingGuideProvider = ({
  children,
  pictures,
}: ImportRoutingGuideProviderProps) => {
  const [opened, { close, open }] = useDisclosure(false);
  const storage = useStudioStorage();

  // Whether the import surface is up, plus this file's own counts once a preview has
  // resolved. One shallow selector: the provider re-renders when the surface opens
  // and when the draft's segments change, and on nothing else the store carries.
  const { importOpen, matchedCount, totalCount } = useUiStoreShallow((state) => {
    const segments = selectImportSession(state)?.draft?.segments ?? EMPTY_SEGMENTS;

    return {
      importOpen: state.openContent === "import",
      matchedCount: importSegmentCounts(segments).routable,
      totalCount: segments.length,
    };
  });

  // Introduce the guide the first time this browser reaches the import surface. The
  // marker is written on open rather than on dismiss: a reader who closes the tab
  // mid-dialog has still been shown it, and re-opening it for them would read as the
  // dialog not remembering.
  //
  // A storage that remembers nothing (a kiosk, a shared terminal, a preview render) shows the
  // guide every time, which is the right behaviour there and needs no branch: the seam answers
  // null and the read below is already written for it.
  useEffect(() => {
    if (!importOpen || storage.read("import.routingGuideSeen") === SEEN) {
      return;
    }

    storage.write("import.routingGuideSeen", SEEN);
    open();
  }, [importOpen, open, storage]);

  const controls = useMemo(() => ({ open }), [open]);

  return (
    <ImportRoutingGuideContext value={controls}>
      {children}
      {/* The counts are the reader's own file, and there is none at the dropzone
          step: the modal drops that section rather than quoting a zero. */}
      <ImportRoutingGuideModal
        matchedCount={totalCount > 0 ? matchedCount : undefined}
        onClose={close}
        opened={opened}
        pictures={pictures}
        totalCount={totalCount > 0 ? totalCount : undefined}
      />
    </ImportRoutingGuideContext>
  );
};
