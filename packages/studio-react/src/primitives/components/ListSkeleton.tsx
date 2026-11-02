import { Skeleton, Stack } from "@mantine/core";

/**
 * DEFAULT_ROWS is the placeholder row count: three stripes telegraph "content is
 * coming" without dominating a panel.
 */
const DEFAULT_ROWS = 3;

/**
 * DEFAULT_HEIGHT is the per-row stripe height, matching a list row's resting
 * height so the skeleton holds the same vertical space the rows will.
 */
const DEFAULT_HEIGHT = 44;

/**
 * ListSkeletonProps tune the placeholder list. A caller that wants the standard placeholder, a
 * short list of row-height stripes, passes nothing.
 */
export interface ListSkeletonProps {
  /**
   * Each stripe's height, in pixels: a list row's resting height, so the skeleton holds the space
   * the rows will.
   *
   * @default 44
   */
  height?: number | undefined;
  /**
   * How many stripes to draw.
   *
   * @default 3
   */
  rows?: number | undefined;
}

/**
 * stripeKeys builds the stable per-stripe key list for a given row count. The
 * stripes are identity-less placeholders that never reorder, so a key derived from
 * the position is stable; building the keys up front keeps the position out of the
 * rendered key prop.
 */
const stripeKeys = (rows: number): string[] =>
  Array.from({ length: rows }, (_, index) => `stripe-${index}`);

/**
 * ListSkeleton renders a vertical stack of skeleton stripes shown while a list
 * loads. It standardizes the loading placeholder so every list-backed surface
 * telegraphs pending state the same way; callers that need a different row count or
 * height pass `rows` / `height`.
 *
 * Reach for it when the pending content is a LIST whose row shape the placeholder can mirror.
 * Where the shape is unknown or is not a list, a centred block loader reserving a height is the
 * better answer: a stripe list promises rows, and a surface that then renders a form has told
 * the reader something untrue for the length of a request.
 */
export const ListSkeleton = ({
  height = DEFAULT_HEIGHT,
  rows = DEFAULT_ROWS,
}: ListSkeletonProps) => (
  <Stack>
    {stripeKeys(rows).map((key) => (
      <Skeleton height={height} key={key} radius="sm" />
    ))}
  </Stack>
);
