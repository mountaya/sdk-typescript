// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { memo, type ReactNode, useEffect, useState } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { PanelControl } from "@mountaya/elements-react";
import { createUiStore } from "@mountaya/studio";
import { createInertStudioSeams, memoryStudioStorage } from "@mountaya/studio/seams";

import {
  StudioProvider,
  useStudioClock,
  useStudioControlAnchors,
  useStudioLinks,
  useStudioStorage,
} from "./studio.js";

/**
 * What a host wires into the studio from outside it, held to the two things a type cannot say.
 *
 * The seams are folded onto the browser defaults rather than replacing them, so a host who turns
 * one off keeps the others, and a `seams` prop that replaced the set wholesale would leave a
 * studio with no clock the moment somebody supplied only a storage.
 *
 * The anchor registry is per PROVIDER. A `document.querySelector` would find the first matching
 * button in the document, so two studios on one page would exempt each other's toggle, and
 * neither would find anything across a shadow root.
 */

afterEach(cleanup);

const wrap =
  (props: Parameters<typeof StudioProvider>[0]) =>
  ({ children }: { children: ReactNode }) => (
    <MantineProvider env="test">
      <StudioProvider {...props}>{children}</StudioProvider>
    </MantineProvider>
  );

const Links = () => (
  <span data-testid="link">{useStudioLinks().placeAt([6.88, 45.85]) ?? "none"}</span>
);

test("a host overriding one seam keeps the other three", () => {
  const remembered = memoryStudioStorage();

  render(<Links />, {
    wrapper: wrap({
      behavior: { seams: { storage: remembered } },
      children: null,
      data: { store: createUiStore() },
    }),
  });

  // The links seam is still the browser default: a `seams` prop that replaced the set would
  // have left this null, and a studio with no clock beside it.
  expect(screen.getByTestId("link").textContent).toContain("google.com/maps");
});

test("a seam stated as undefined keeps its default, as an omitted one does", () => {
  const Scheduled = () => {
    const clock = useStudioClock();

    return <span data-testid="clock">{typeof clock?.after}</span>;
  };

  render(
    <>
      <Links />
      <Scheduled />
    </>,
    {
      wrapper: wrap({
        // What a host that forwards a seam it may not hold writes: `storage: remember ? mine :
        // undefined`.
        behavior: { seams: { clock: undefined, links: undefined, storage: memoryStudioStorage() } },
        children: null,
        data: { store: createUiStore() },
      }),
    },
  );

  // A spread copies a member whose value is undefined: it replaces the default clock with
  // nothing, and the first surface that schedules on it throws.
  expect(screen.getByTestId("clock").textContent).toBe("function");
  expect(screen.getByTestId("link").textContent).toContain("google.com/maps");
});

test("the inert set turns every capability off at once", () => {
  render(<Links />, {
    wrapper: wrap({
      behavior: { seams: createInertStudioSeams() },
      children: null,
      data: { store: createUiStore() },
    }),
  });

  // Null rather than an empty string, and a surface that gets null renders no row: a link that
  // opens nothing is a worse affordance than one that was never offered.
  expect(screen.getByTestId("link").textContent).toBe("none");
});

const Toggle = () => {
  const anchors = useStudioControlAnchors();

  return (
    <PanelControl
      glyph="layers"
      kind="layers"
      label="Layers"
      onToggle={() => undefined}
      open={false}
      ref={(element) => anchors.register("layers", element)}
      tooltipDescription="Layers"
      tooltipTitle="Layers"
    />
  );
};

/**
 * The panel's own read, in the shape the panels do it: after the commit, not during the render.
 *
 * A ref attaches between the two, so a studio restored with a panel already open renders the
 * toggle and the panel in one pass, and a read during render would see nothing and exempt
 * nothing for the life of the panel.
 */
const Reader = () => {
  const anchors = useStudioControlAnchors();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setAnchor(anchors.anchorFor("layers"));
  }, [anchors]);

  return <span data-testid="anchor">{anchor === null ? "none" : anchor.className}</span>;
};

test("a control publishes its own element, and the panel beside it finds it", () => {
  render(
    <>
      <Toggle />
      <Reader />
    </>,
    { wrapper: wrap({ children: null, data: { store: createUiStore() } }) },
  );

  expect(screen.getByTestId("anchor").textContent).toContain("mtya-panel-anchor");
});

test("two studios on one page keep two registries", () => {
  // What a document-wide query gets wrong, stated as a test: `document.querySelector` answers
  // the first match in the DOCUMENT, so the second studio's panel would exempt the first
  // studio's button and close on every press of its own.
  render(
    <MantineProvider env="test">
      <StudioProvider data={{ store: createUiStore() }}>
        <Toggle />
      </StudioProvider>
      <StudioProvider data={{ store: createUiStore() }}>
        <Reader />
      </StudioProvider>
    </MantineProvider>,
  );

  expect(screen.getByTestId("anchor").textContent).toBe("none");
});

test("a control that unmounts stops being an anchor", () => {
  const view = render(
    <>
      <Toggle />
      <Reader />
    </>,
    { wrapper: wrap({ children: null, data: { store: createUiStore() } }) },
  );

  expect(screen.getByTestId("anchor").textContent).toContain("mtya-panel-anchor");

  // A stale anchor is an element no longer on the page, and a panel exempting one would stay
  // open on a press it should have closed on.
  view.rerender(
    <MantineProvider env="test">
      <StudioProvider data={{ store: createUiStore() }}>
        <Reader />
      </StudioProvider>
    </MantineProvider>,
  );

  expect(screen.getByTestId("anchor").textContent).toBe("none");
});

test("the clock a host supplies is the one the studio schedules on", () => {
  const after = vi.fn(() => () => undefined);

  const Clocked = () => {
    useStudioClock().after(1_000, () => undefined);

    return null;
  };

  render(<Clocked />, {
    wrapper: wrap({
      behavior: { seams: { clock: { after, now: () => 0 } } },
      children: null,
      data: { store: createUiStore() },
    }),
  });

  expect(after).toHaveBeenCalledWith(1_000, expect.any(Function));
});

test("a seams override written inline keeps the seams it folded, across the host's renders", () => {
  // `behavior={{ seams: { links } }}` is a new object at every render of the host and states
  // the same member each time. The default clock and the default storage each hold state, an
  // armed timer and what was remembered, so a set folded again per render would hand every
  // surface a new one and lose what the last one held.
  const clocks = new Set<unknown>();
  const storages = new Set<unknown>();
  let renders = 0;
  const SeamReader = memo(() => {
    renders += 1;
    clocks.add(useStudioClock());
    storages.add(useStudioStorage());

    return null;
  });
  const { links } = createInertStudioSeams();
  const store = createUiStore();
  const Host = ({ tick }: { readonly tick: number }) => (
    <StudioProvider behavior={{ seams: { links } }} data={{ store }}>
      <SeamReader />
      <span>{tick}</span>
    </StudioProvider>
  );

  const view = render(<Host tick={0} />);
  view.rerender(<Host tick={1} />);
  view.rerender(<Host tick={2} />);

  expect(clocks.size).toBe(1);
  expect(storages.size).toBe(1);
  expect(renders).toBe(1);
});

test("a seams override whose member moved is folded again", () => {
  // The control for the case above: the fold follows the members and is no constant.
  const seen: unknown[] = [];
  const StorageReader = () => {
    seen.push(useStudioStorage());

    return null;
  };
  const first = memoryStudioStorage();
  const second = memoryStudioStorage();
  const store = createUiStore();
  const tree = (storage: typeof first) => (
    <StudioProvider behavior={{ seams: { storage } }} data={{ store }}>
      <StorageReader />
    </StudioProvider>
  );

  const view = render(tree(first));
  view.rerender(tree(second));

  expect(seen.at(0)).toBe(first);
  expect(seen.at(-1)).toBe(second);
});
