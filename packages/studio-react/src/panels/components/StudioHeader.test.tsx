// @vitest-environment happy-dom
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import type {
  StudioViewer,
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { viewerWith } from "../../testing/viewer.js";
import type { StudioHeaderOverride } from "../rules/studioHeader.js";
import { StudioHeader } from "./StudioHeader.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

const wrapper = ({ children }: { children: ReactNode }) => (
  <MantineProvider>{children}</MantineProvider>
);

/**
 * Mounts the header under a studio configured with a header override and a viewer.
 *
 * Both halves on ONE provider, because a nested provider replaces the context rather than
 * merging into it, so the override and the entitlement have to arrive together or the second
 * one wins alone.
 *
 * `header` is passed as a property of an object rather than as an argument with a default,
 * because `undefined` and `null` are different answers on this seam and a defaulted parameter
 * cannot tell them apart.
 */
const renderHeader = ({
  entitlements = [],
  header,
}: {
  readonly entitlements?: readonly "white-label"[];
  readonly header?: StudioHeaderOverride;
}) => {
  const viewer: StudioViewer = viewerWith({ entitlements });
  const context: ToolBusContext & { viewer: StudioViewer } = {
    capabilities: new Set<ToolCapability>(["editor"]),
    viewer,
  };

  return render(
    <StudioProvider
      appearance={{ header }}
      data={{ bus: {} as ToolBusDispatch<ToolBusContext>, context }}
    >
      <StudioHeader />
    </StudioProvider>,
    { wrapper },
  );
};

test("draws the Mountaya lockup when the host configured nothing", () => {
  const { container } = renderHeader({});

  expect(screen.getByText("Mountaya")).not.toBeNull();
  expect(screen.getByText("Map Studio")).not.toBeNull();

  // The mark is inline artwork, and decorative: the wordmark beside it carries the name.
  const mark = container.querySelector("svg");
  expect(mark).not.toBeNull();
  expect(mark?.getAttribute("aria-hidden")).toBe("true");
});

test("renders a node override for a viewer holding white-label", () => {
  renderHeader({
    entitlements: ["white-label"],
    header: <span data-testid="own-lockup">Acme Trails</span>,
  });

  expect(screen.getByTestId("own-lockup")).not.toBeNull();
  // The whole default goes, mark and all, not the wordmark with the mark left beside it.
  expect(screen.queryByText("Mountaya")).toBeNull();
  expect(screen.queryByText("Map Studio")).toBeNull();
});

test("renders a composed brand override in the package's own treatment", () => {
  const { container } = renderHeader({
    entitlements: ["white-label"],
    header: {
      baseline: "Trail Planner",
      icon: <span data-testid="own-mark">◆</span>,
      title: "Acme",
    },
  });

  // The host's parts, in the studio's stack: their mark, their name in the wordmark treatment,
  // their second line under it.
  expect(screen.getByTestId("own-mark")).not.toBeNull();
  expect(screen.getByText("Acme")).not.toBeNull();
  expect(screen.getByText("Trail Planner")).not.toBeNull();
  expect(container.querySelector(".mtya-studio-header-title")?.textContent).toBe("Acme");
  expect(screen.queryByText("Mountaya")).toBeNull();
});

test("REFUSES the override for a viewer who does not hold white-label", () => {
  // The case that makes the gate real. Everything else here would pass with no entitlement read
  // at all: this is the one that fails if the override is honoured unconditionally.
  renderHeader({ header: { title: "Acme" } });

  expect(screen.queryByText("Acme")).toBeNull();
  expect(screen.getByText("Mountaya")).not.toBeNull();
  expect(screen.getByText("Map Studio")).not.toBeNull();
});

test("null hides the header for a viewer holding white-label, and only for them", () => {
  const { container } = renderHeader({ entitlements: ["white-label"], header: null });

  expect(container.querySelector(".mtya-studio-header")).toBeNull();
  expect(screen.queryByText("Mountaya")).toBeNull();

  cleanup();

  // Without the entitlement `null` is refused like any other override, so the default stands
  // rather than the header vanishing: a studio cannot hide the mark its agreement does not cover.
  renderHeader({ header: null });
  expect(screen.getByText("Mountaya")).not.toBeNull();
});

test("draws the default outside any studio provider", () => {
  // The inert viewer holds nothing, so an unconfigured mount keeps the Mountaya lockup rather
  // than throwing, which is what lets this render in a story, a print view or a consumer's own
  // list with no host around it.
  render(<StudioHeader />, { wrapper });

  expect(screen.getByText("Mountaya")).not.toBeNull();
  expect(screen.getByText("Map Studio")).not.toBeNull();
});
