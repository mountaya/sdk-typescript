// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { ListSkeleton, type ListSkeletonProps } from "./ListSkeleton.js";

/** The stripes a list shows while its rows load: how many, and how tall. */

afterEach(cleanup);

/** The height each stripe is drawn at, in the order they are drawn. */
const stripeHeights = (props: ListSkeletonProps = {}): string[] => {
  const { container } = render(
    <MantineProvider>
      <ListSkeleton {...props} />
    </MantineProvider>,
  );

  return [...container.querySelectorAll<HTMLElement>(".mantine-Skeleton-root")].map((stripe) =>
    stripe.style.getPropertyValue("--skeleton-height"),
  );
};

test("draws three stripes of 44 pixels with no props", () => {
  expect(stripeHeights()).toEqual([
    "calc(2.75rem * var(--mantine-scale))",
    "calc(2.75rem * var(--mantine-scale))",
    "calc(2.75rem * var(--mantine-scale))",
  ]);
});

test("draws as many stripes as it is told, each at the height it is told", () => {
  expect(stripeHeights({ height: 32, rows: 5 })).toEqual(
    Array.from({ length: 5 }, () => "calc(2rem * var(--mantine-scale))"),
  );
});

test("takes one of the two and keeps the default of the other", () => {
  expect(stripeHeights({ rows: 1 })).toEqual(["calc(2.75rem * var(--mantine-scale))"]);
  cleanup();
  expect(stripeHeights({ height: 16 })).toHaveLength(3);
});

test("draws no stripe for no row", () => {
  expect(stripeHeights({ rows: 0 })).toEqual([]);
});
