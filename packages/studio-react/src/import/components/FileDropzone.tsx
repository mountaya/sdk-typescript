// The one module here that imports `@mantine/dropzone` as a value, and it is reached through
// `import()` alone: `FileDropInput` mounts it behind a `lazy()` boundary, so the file picker loads
// when an import panel first mounts. `lazyPeers.test.ts` holds both halves, in the source and in
// the built graph.
//
// `@mantine/dropzone` has a stylesheet of its own, and that sheet is the consumer's to import,
// the same contract Mantine states for each of its extras. Importing it from this module would
// make a studio that never shows an import panel download a dropzone's rules.
import { Stack } from "@mantine/core";
import { Dropzone, type FileRejection, type FileWithPath } from "@mantine/dropzone";
import type { CSSProperties, ReactNode } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * promptStyle lets the drag prompt fall through to the Dropzone root so drag
 * events reach the dropzone rather than the prompt (Mantine's documented pattern).
 * Hoisted so the object is a stable reference rather than rebuilt each render; no
 * Mantine prop expresses pointer-events.
 */
const promptStyle = { pointerEvents: "none" } satisfies CSSProperties;

/**
 * FileDropzoneProps are what the import panel's drop target is told: what it admits, whether it
 * is open, and where a drop goes.
 */
interface FileDropzoneProps {
  /**
   * Each mime type a browser may report for an accepted file, keyed to the extensions it stands
   * for. The extension decides: the mime types only widen the match, since browsers report them
   * inconsistently.
   */
  accept: Readonly<Record<string, readonly string[]>>;
  /** The lines of the prompt, shown under the glyph that follows the drag. */
  children: ReactNode;
  /** True holds the target shut: it takes no drop and opens no file dialog. */
  disabled: boolean;
  /** True covers the target with a loader, while a preview request is in flight. */
  loading: boolean;
  /** The largest file the target admits, in bytes. Absent, the target holds no size cap. */
  maxSize?: number | undefined;
  /** The height the prompt keeps, in pixels, which the stand-in shown before this loads shares. */
  minHeight: number;
  /** Receives the one file a drop or a pick admitted. */
  onDrop: (files: FileWithPath[]) => void;
  /** Receives what the target refused: a file over the cap, or more than one file. */
  onReject: (rejections: FileRejection[]) => void;
}

/**
 * FileDropzone is the drop target half of `FileDropInput`: a Mantine `<Dropzone>` that takes one
 * file, by a drop or through the file dialog a click opens.
 *
 * It decides nothing about the file: what a drop means, which words the prompt says and whether
 * the target is open are its caller's. What it owns is the glyph above the prompt, which the
 * compound `Dropzone.Accept`, `Dropzone.Reject` and `Dropzone.Idle` parts swap by drag state.
 */
export const FileDropzone = ({
  accept,
  children,
  disabled,
  loading,
  maxSize,
  minHeight,
  onDrop,
  onReject,
}: FileDropzoneProps) => (
  <Dropzone
    accept={accept}
    disabled={disabled}
    loading={loading}
    maxFiles={1}
    maxSize={maxSize}
    multiple={false}
    onDrop={onDrop}
    onReject={onReject}
  >
    {/* mantine:exempt, see promptStyle: pointer-events:none lets drag events fall through the
        prompt to the Dropzone root (Mantine's documented pattern); no shortcut prop expresses
        pointer-events. The canonical vertically-centered dropzone layout: the drag-state glyph
        on top, then the prompt's lines. */}
    <Stack align="center" justify="center" mih={minHeight} style={promptStyle}>
      <Dropzone.Accept>
        <Glyph name="upload" size={iconSizes.lg} />
      </Dropzone.Accept>
      <Dropzone.Reject>
        <Glyph name="rejected" size={iconSizes.lg} />
      </Dropzone.Reject>
      <Dropzone.Idle>
        <Glyph name="import" size={iconSizes.lg} />
      </Dropzone.Idle>

      {children}
    </Stack>
  </Dropzone>
);
