import { Input, Loader, Paper, Stack, Text } from "@mantine/core";
import type { FileRejection, FileWithPath } from "@mantine/dropzone";
import { type DragEvent, lazy, Suspense, useCallback, useMemo, useState } from "react";

import { convertDataSize } from "@mountaya/elements/units";
import {
  detectFileProvider,
  IMPORT_FILE_FORMATS,
  IMPORT_FILE_MAX_SIZE,
  selectImportSession,
} from "@mountaya/studio";
import type { StudioStrings } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { ErrorAlert } from "../../primitives/components/ErrorAlert.js";

/**
 * LazyFileDropzone is `FileDropzone` behind a chunk of its own: the target holds Mantine's
 * dropzone and the file picker under it, which a studio needs only once an import panel mounts.
 * This module is on the eager graph of the `./import` entry, so a static import of the target
 * would put the picker in the first request of every consumer of that entry. The named export is
 * adapted to a default here, at the single lazy mount site.
 */
const LazyFileDropzone = lazy(() =>
  import("./FileDropzone.js").then((module) => ({ default: module.FileDropzone })),
);

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["import"] as const;

/**
 * PROMPT_MIN_HEIGHT is the height the drop prompt keeps, in pixels. The drop target and the
 * stand-in shown while its chunk loads both read it, so the panel does not move when one
 * replaces the other.
 */
const PROMPT_MIN_HEIGHT = 160;

/**
 * swallowDrop keeps a file dragged over or dropped on the stand-in from reaching the browser,
 * which answers a drop nothing handles by replacing the page with the file.
 */
const swallowDrop = (event: DragEvent<HTMLElement>): void => {
  event.preventDefault();
};

/**
 * BlockedReason names which gate is holding the dropzone shut. blockedCopy names the line the
 * prompt shows in place of the drop invitation for each, so the two gates read as the different
 * problems they are: one is a step the user has not taken yet, the other is the agreement's
 * itinerary limit, which nothing in the panel moves.
 */
type BlockedReason = "activity" | "limit";

const blockedCopy = {
  activity: "blockedActivity",
  limit: "blockedLimit",
} as const satisfies Record<BlockedReason, keyof StudioStrings["import"]["dropzone"]>;

/**
 * FileDropInputProps drive the file dropzone: the `accept` map and the `maxSize`
 * cap the file-format table advertises, plus whether the activity gate is open (the
 * dropzone is disabled until an activity is chosen, since the preview resolves
 * against the activity). `disabled` is an extra gate the panel closes independently
 * of the activity (the agreement's itinerary limit), so the dropzone is inert whenever
 * either gate holds. The provider is NOT a prop: the panel renders the dropzone
 * directly and the format is detected from the dropped file's extension, so no chosen
 * provider is threaded in.
 *
 * `accept` is the file-format table's accept map: each mime type a browser may report,
 * keyed to the extensions it stands for, which is the shape the dropzone reads. The
 * extension stays the source of truth and the mime types only widen the match, since
 * browsers report them inconsistently (a FIT file often arrives with no type at all).
 */
interface FileDropInputProps {
  accept?: Readonly<Record<string, readonly string[]>> | undefined;
  activityChosen: boolean;
  disabled?: boolean | undefined;
  maxSize?: number | undefined;
}

/**
 * FileDropInput is the import panel's file input: a single always-mounted Mantine
 * `<Dropzone>` that captures one track file and dispatches the
 * file-branch import preview. There is no source chooser: the format is detected
 * from the dropped file's extension through detectFileProvider, so the panel shows
 * the dropzone alone and the file decides its own provider. The dropzone is
 * disabled until an activity is chosen (the preview resolves against the activity)
 * or while the panel's `disabled` gate holds (the agreement's itinerary limit), and
 * shows a loading overlay while a preview is pending: settling after a change of an option
 * a preview of the held file depends on, or in flight (`status.kind` `settling` or
 * `previewing`). A dropped file resolves its provider from the
 * name and dispatches `studio.itinerary.import.submitPreview` with the picked File,
 * the detected provider, the resolved activity, and the current granularity, all
 * through the bus, the one mutation surface. A drop whose extension matches no file
 * provider (or that the dropzone itself rejects: too large, more than one file)
 * surfaces a local error Alert rather than silently dropping the file. The Dropzone
 * is wrapped in a Mantine `Input.Wrapper` so it carries a "File" label styled like
 * the activity/name fields.
 *
 * The drop target loads in a chunk of its own the first time a panel mounts. Until it
 * has, a stand-in holds its place under the same label: a box of the same size, marked
 * `aria-busy`, showing a loader over the same prompt lines, so the panel keeps its layout
 * and its reader the limits. The stand-in takes a drop and does nothing with it, which
 * keeps the browser from opening the file in place of the studio.
 */
export const FileDropInput = ({
  accept,
  activityChosen,
  disabled,
  maxSize,
}: FileDropInputProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  const acceptMap = accept ?? {};

  // The accepted formats and the size cap are stated in the copy, so they are
  // interpolated from the same table the dropzone enforces rather than written out in
  // each locale, where they would drift the moment a format is added. The format names
  // come from the provider labels so each reads as it is spelled ("GeoJSON", not
  // "GEOJSON").
  //
  // The cap is bytes and the copy says megabytes, 1,000,000 bytes each, which is the unit the
  // word names and the one the cap is declared in. Rounded down, so a cap that is not a whole
  // number of megabytes never reads as a file the dropzone then refuses.
  const limits = useMemo(
    () => ({
      formats: IMPORT_FILE_FORMATS.map((format) => words.import.providers[format.provider]).join(
        ", ",
      ),
      size: Math.floor(convertDataSize(maxSize ?? IMPORT_FILE_MAX_SIZE, "byte", "megabyte")),
    }),
    [words, maxSize],
  );

  // Narrow selectors: the input re-renders when the activity gate or the
  // submission status flips, not on every other store mutation. The granularity
  // is read here (rather than in a callback) because a granularity change must
  // re-arm the drop with the new value.
  const { activityId, granularity, previewFailure, previewFailureReason, previewing } =
    useUiStoreShallow((state) => {
      const session = selectImportSession(state);

      return {
        activityId: session?.activityId ?? null,
        granularity: session?.granularity ?? "single",
        // A refused preview produces no draft, so the staging form that renders
        // this message never mounts and the failure lands nowhere. Reading it here
        // is what puts it in front of the user, at the step they are still on.
        previewFailure: session?.status.kind === "error" ? session.status.message : null,
        previewFailureReason: session?.status.kind === "error" ? session.status.reason : undefined,
        // A change of activity previews the held file again once it settles, and the wait shows
        // from the change, as the request's does.
        previewing: session?.status.kind === "settling" || session?.status.kind === "previewing",
      };
    });

  const [rejected, setRejected] = useState(false);

  // Which gate is holding the dropzone shut, or null when it is open. An inert
  // dropzone still reading "drop a track or click" is the whole defect: the drop
  // is swallowed, no request fires, and nothing on screen says why. Naming the
  // gate in the prompt is what turns a dead affordance into a stated one.
  let blockedReason: BlockedReason | null = null;
  if (!activityChosen) {
    blockedReason = "activity";
  } else if (disabled) {
    blockedReason = "limit";
  }

  const onDrop = useCallback(
    (files: FileWithPath[]) => {
      const file = files[0];
      if (!file) {
        return;
      }

      // Detect the format from the file's own extension: the panel has no source
      // chooser, so the dropped file decides which provider branch the preview
      // runs. A name whose extension matches no file provider is rejected the same
      // way the dropzone rejects an oversized or multi-file drop.
      const provider = detectFileProvider(file.name);
      if (provider === null) {
        setRejected(true);

        return;
      }

      setRejected(false);
      void dispatch("studio.itinerary.import.submitPreview", {
        activityId,
        file,
        granularity,
        provider,
      });
    },
    [activityId, dispatch, granularity],
  );

  const onReject = useCallback((_rejections: FileRejection[]) => {
    setRejected(true);
  }, []);

  // The prompt's lines, under the glyph: the idle title or the gate holding the dropzone shut,
  // then the dimmed accepted-formats hint. One node, so the stand-in and the drop target that
  // replaces it say the same thing.
  const prompt = (
    <>
      <Text c={blockedReason ? "dimmed" : undefined}>
        {blockedReason
          ? words.import.dropzone[blockedCopy[blockedReason]]
          : words.import.dropzone.idle}
      </Text>
      <Text c="dimmed" size="xs">
        {words.import.dropzone.hint(limits.formats, limits.size)}
      </Text>
    </>
  );

  return (
    <Stack>
      <Input.Wrapper label={words.import.fileLabel} required>
        <Suspense
          fallback={
            // The dropzone's own box: a border and the padding its root carries, around a
            // prompt of the same height.
            <Paper aria-busy onDragOver={swallowDrop} onDrop={swallowDrop} p="md" withBorder>
              <Stack align="center" justify="center" mih={PROMPT_MIN_HEIGHT}>
                <Loader size="sm" />
                {prompt}
              </Stack>
            </Paper>
          }
        >
          <LazyFileDropzone
            accept={acceptMap}
            disabled={!activityChosen || Boolean(disabled)}
            loading={previewing}
            maxSize={maxSize}
            minHeight={PROMPT_MIN_HEIGHT}
            onDrop={onDrop}
            onReject={onReject}
          >
            {prompt}
          </LazyFileDropzone>
        </Suspense>
      </Input.Wrapper>

      {rejected ? (
        <ErrorAlert>{words.import.dropzone.rejected(limits.formats, limits.size)}</ErrorAlert>
      ) : null}
      {previewFailure ? (
        <ErrorAlert>
          {previewFailureReason === "timeout" ? words.import.dropzone.timeout : previewFailure}
        </ErrorAlert>
      ) : null}
    </Stack>
  );
};
