import { MantineProvider, Tooltip } from "@mantine/core";
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import type { PublicationState } from "@mountaya/studio/strings";

import { PublicationBadge } from "./PublicationBadge.js";

const wrap = (children: ReactNode) => render(<MantineProvider>{children}</MantineProvider>);

afterEach(cleanup);

test("each publication state is named in one word", () => {
  // A badge is a glance: the sentence explaining the state belongs in the copy beside
  // it, and a long label is what truncated the previous strip into unreadability.
  const labels: Array<[PublicationState, string]> = [
    ["dirty", "Modified"],
    ["error", "Unavailable"],
    ["loading", "Loading"],
    ["published", "Published"],
    ["unpublished", "Draft"],
  ];

  for (const [state, label] of labels) {
    const view = wrap(<PublicationBadge state={state} />);
    expect(screen.getByText(label)).not.toBeNull();
    view.unmount();
  }
});

test("a failed read is the one state painted as a fault", () => {
  // Grey for never published, orange for behind, teal for current: all stages of a
  // publication. Red is reserved for the state that is not a stage at all.
  wrap(<PublicationBadge state="error" />);

  // The label is a span inside the badge root, which is where the colour lands.
  const root = screen.getByText("Unavailable").parentElement as HTMLElement;
  expect(root.getAttribute("style")).toContain("--mantine-color-red");
});

test("a Tooltip placed straight on the badge never fires, which is why callers shim it", async () => {
  // The badge is a leaf: it takes one prop and forwards neither ref nor rest props, so
  // Mantine's cloned handlers land on nothing. This pins the reason every call site
  // wraps it: a silent regression otherwise, because the badge still renders.
  const view = wrap(
    <Tooltip label="The publication sentence">
      <PublicationBadge state="published" />
    </Tooltip>,
  );

  // The badge root is the element the Tooltip cloned onto, so it is where the hover
  // handlers would have been, and it has none.
  fireEvent.mouseEnter(screen.getByText("Published").parentElement as HTMLElement);
  expect(screen.queryByText("The publication sentence")).toBeNull();
  view.unmount();

  // Wrapped, the shim is the cloned target and the sentence becomes reachable.
  const { findAllByText } = wrap(
    <Tooltip label="The publication sentence">
      <div data-testid="shim">
        <PublicationBadge state="published" />
      </div>
    </Tooltip>,
  );

  fireEvent.mouseEnter(screen.getByTestId("shim"));
  expect((await findAllByText("The publication sentence")).length).toBeGreaterThan(0);
});
