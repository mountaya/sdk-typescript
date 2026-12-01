// @vitest-environment happy-dom

import { MantineProvider, Menu, Tooltip, useMantineTheme } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { resolveStudioTheme, STUDIO_PORTAL_CLASS } from "../rules/mountayaStudioTheme.js";
import { StudioPortalScope } from "./StudioPortalScope.js";

afterEach(cleanup);

// Mantine's floating surfaces read matchMedia and ResizeObserver, which happy-dom omits.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

// No transition: a surface is in the document from the commit that opens it, and no timer of a
// transition outlives the case. Mantine's test environment is left off, since it draws every
// portalled surface in place.
const noTransition = { duration: 0 } as const;

/** One studio's root, as the host draws it: the scope around surfaces that portal. */
const Studio = ({ name }: { name: string }) => (
  <div data-studio={name}>
    <StudioPortalScope>
      <Tooltip label={`${name} tip`} opened transitionProps={noTransition}>
        <span>{`${name} anchor`}</span>
      </Tooltip>
      <Menu opened transitionProps={noTransition}>
        <Menu.Target>
          <button type="button">{`${name} menu`}</button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item>{`${name} rename`}</Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </StudioPortalScope>
  </div>
);

/** The studio root a node sits under, by the name the case gave it. */
const studioOf = (node: HTMLElement): string | null | undefined =>
  node.closest("[data-studio]")?.getAttribute("data-studio");

test("with two studios in one document, each studio's surfaces portal into its own root", () => {
  // The page a host with an editor and an embed preview draws. A selector for the whole
  // document finds the first studio's node, so the second's menus, tooltips and modals would be
  // drawn under the first's scheme and tokens.
  render(
    <MantineProvider theme={resolveStudioTheme()}>
      <Studio name="first" />
      <Studio name="second" />
    </MantineProvider>,
  );

  expect(studioOf(screen.getByText("first tip"))).toBe("first");
  expect(studioOf(screen.getByText("first rename"))).toBe("first");
  expect(studioOf(screen.getByText("second tip"))).toBe("second");
  expect(studioOf(screen.getByText("second rename"))).toBe("second");
});

test("a surface lands inside the node that carries the portal class, under StrictMode too", () => {
  render(
    <StrictMode>
      <MantineProvider theme={resolveStudioTheme()}>
        <Studio name="only" />
      </MantineProvider>
    </StrictMode>,
  );

  // One node holds the surfaces, and it is the one this studio's root carries.
  const node = screen.getByText("only tip").closest(`.${STUDIO_PORTAL_CLASS}`);
  expect(node).not.toBeNull();
  expect(screen.getByText("only rename").closest(`.${STUDIO_PORTAL_CLASS}`)).toBe(node);
  expect(document.querySelectorAll(`[data-studio="only"] .${STUDIO_PORTAL_CLASS}`)).toHaveLength(1);
});

test("a consumer's theme around the scope keeps what it states, and a density tier inside it keeps the node", () => {
  // The scope adds the one member it has to state. A theme nested inside it, as each density
  // tier is, changes sizes and leaves the surfaces in the scope's node.
  render(
    <MantineProvider theme={resolveStudioTheme({ primaryColor: "grape" }, "comfortable")}>
      <div data-studio="themed">
        <StudioPortalScope>
          <MantineProvider theme={{ fontSizes: { sm: "0.8rem" } }}>
            <Tooltip label="themed tip" opened transitionProps={noTransition}>
              <span>themed anchor</span>
            </Tooltip>
          </MantineProvider>
        </StudioPortalScope>
      </div>
      <Studio name="other" />
    </MantineProvider>,
  );

  expect(studioOf(screen.getByText("themed tip"))).toBe("themed");
  expect(studioOf(screen.getByText("other tip"))).toBe("other");
});

test("a theme nested inside the scope that states a Portal default of its own keeps the scope's node", () => {
  // Mantine folds a nested theme into the enclosing one member by member. The scope's node is
  // one member of the defaults it restates, so a default stated beside it is added to them and
  // takes nothing away.
  render(
    <MantineProvider theme={resolveStudioTheme()}>
      <div data-studio="nested">
        <StudioPortalScope>
          <MantineProvider theme={{ components: { Portal: { defaultProps: { id: "mine" } } } }}>
            <Tooltip label="nested tip" opened transitionProps={noTransition}>
              <span>nested anchor</span>
            </Tooltip>
          </MantineProvider>
        </StudioPortalScope>
      </div>
      <Studio name="other" />
    </MantineProvider>,
  );

  expect(studioOf(screen.getByText("nested tip"))).toBe("nested");
  expect(studioOf(screen.getByText("other tip"))).toBe("other");
});

test("a theme nested inside the scope that states a selector of its own is the one its surfaces follow", () => {
  // The innermost statement wins, as it does for any member of a theme: a host's own tree
  // inside the studio may send its surfaces to a node of its own.
  render(
    <MantineProvider theme={resolveStudioTheme()}>
      <div data-studio="redirected">
        <StudioPortalScope>
          <MantineProvider theme={{ components: { Portal: { defaultProps: { target: "#own" } } } }}>
            <Tooltip label="redirected tip" opened transitionProps={noTransition}>
              <span>redirected anchor</span>
            </Tooltip>
          </MantineProvider>
        </StudioPortalScope>
      </div>
      <div id="own" />
    </MantineProvider>,
  );

  expect(screen.getByText("redirected tip").closest("#own")).not.toBeNull();
});

test("a Portal default the enclosing theme states stands inside the scope, beside the scope's node", () => {
  // A consumer's theme around the studio may state defaults of its own for the component the
  // scope restates one member of, as an object or as a function of the theme.
  const seen: unknown[] = [];
  const Reader = () => {
    const stated = useMantineTheme().components.Portal?.defaultProps;
    seen.push(stated);

    return null;
  };

  render(
    <MantineProvider
      theme={resolveStudioTheme({
        components: { Portal: { defaultProps: () => ({ id: "the-consumer's" }) } },
      })}
    >
      <div data-studio="kept">
        <StudioPortalScope>
          <Reader />
        </StudioPortalScope>
      </div>
    </MantineProvider>,
  );

  const holder = document.querySelector(`[data-studio="kept"] .${STUDIO_PORTAL_CLASS}`);
  expect(seen.at(-1)).toEqual({ id: "the-consumer's", target: holder?.firstElementChild });
});

test("two studios hydrated in two React roots of one document each keep their surfaces", async () => {
  // A page of islands: each studio is served, then hydrated in a root of its own. React derives
  // a hydrated tree's ids from the tree's shape, so the two roots hold the same ids, and a node
  // named by one would be found by both. Each scope hands over a node of its own.
  const island = (name: string) => (
    <MantineProvider theme={resolveStudioTheme()}>
      <Studio name={name} />
    </MantineProvider>
  );
  const containers = ["first", "second"].map((name) => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(island(name));
    document.body.append(container);

    return { container, name };
  });

  const roots: Root[] = [];
  await act(async () => {
    for (const { container, name } of containers) {
      roots.push(hydrateRoot(container, island(name)));
    }
  });

  try {
    expect(studioOf(screen.getByText("first tip"))).toBe("first");
    expect(studioOf(screen.getByText("first rename"))).toBe("first");
    expect(studioOf(screen.getByText("second tip"))).toBe("second");
    expect(studioOf(screen.getByText("second rename"))).toBe("second");
  } finally {
    await act(async () => {
      for (const root of roots) {
        root.unmount();
      }
    });
    for (const { container } of containers) {
      container.remove();
    }
  }
});

test("a studio drawn inside a shadow root keeps its surfaces inside that root", () => {
  // A selector is resolved against the document, which does not reach into a shadow root: a
  // node named by one is found by nobody, and Mantine then draws the surface in a node it
  // attaches nowhere. The scope hands over the node itself.
  const shadowHost = document.createElement("div");
  document.body.append(shadowHost);
  const shadow = shadowHost.attachShadow({ mode: "open" });
  const container = document.createElement("div");
  shadow.append(container);

  try {
    render(
      <MantineProvider theme={resolveStudioTheme()}>
        <Studio name="shadowed" />
      </MantineProvider>,
      { baseElement: container, container },
    );

    const root = shadow.querySelector('[data-studio="shadowed"]');
    expect(root?.textContent).toContain("shadowed anchor");
    expect(root?.textContent).toContain("shadowed tip");
    expect(root?.textContent).toContain("shadowed rename");
    // Each surface sits under the node that carries the portal class, as in a document.
    expect(root?.querySelector(`.${STUDIO_PORTAL_CLASS}`)?.textContent).toContain("shadowed tip");
    expect(document.body.textContent).not.toContain("shadowed tip");
  } finally {
    cleanup();
    shadowHost.remove();
  }
});

test("a scope whose surfaces open after it mounted draws them in its own node", () => {
  // The common order: the studio mounts, and a menu opens on a click some time later.
  const Later = ({ opened }: { opened: boolean }) => (
    <MantineProvider theme={resolveStudioTheme()}>
      <div data-studio="first">
        <StudioPortalScope>{null}</StudioPortalScope>
      </div>
      <div data-studio="later">
        <StudioPortalScope>
          <Tooltip label="later tip" opened={opened} transitionProps={noTransition}>
            <span>later anchor</span>
          </Tooltip>
        </StudioPortalScope>
      </div>
    </MantineProvider>
  );

  const { rerender } = render(<Later opened={false} />);
  expect(screen.queryByText("later tip")).toBeNull();

  rerender(<Later opened />);

  expect(studioOf(screen.getByText("later tip"))).toBe("later");
});

test("the node a scope hands over takes no part in the layout of the studio's root", () => {
  render(
    <MantineProvider theme={resolveStudioTheme()}>
      <Studio name="laid-out" />
    </MantineProvider>,
  );

  // The class is `display: contents` in the package's sheet. A node inside it that is a box of
  // its own would be one more item of whatever layout the root runs.
  const holder = screen.getByText("laid-out tip").closest(`.${STUDIO_PORTAL_CLASS}`);
  const boxes = [...(holder?.children ?? [])]
    .filter((child): child is HTMLElement => child instanceof HTMLElement)
    .map((child) => child.style.display);

  expect(boxes).toEqual(["contents"]);
});

test("the published theme alone, in a document with no node of the class, draws a surface nowhere", () => {
  // What Mantine does with a target that matches nothing, held against the Mantine installed:
  // it draws the surface in a node it attaches to no document. It is why a tree drawn with the
  // published theme mounts a scope or a node of the class, as the theme's docblock states.
  render(
    <MantineProvider theme={resolveStudioTheme()}>
      <Tooltip label="unscoped tip" opened transitionProps={noTransition}>
        <span>unscoped anchor</span>
      </Tooltip>
    </MantineProvider>,
  );

  expect(screen.getByText("unscoped anchor")).toBeTruthy();
  expect(screen.queryByText("unscoped tip")).toBeNull();
});

test("renders on a server, where no node exists and nothing portals", () => {
  const markup = renderToString(
    <MantineProvider theme={resolveStudioTheme()}>
      <Studio name="served" />
    </MantineProvider>,
  );

  expect(markup).toContain(`class="${STUDIO_PORTAL_CLASS}"`);
  expect(markup).toContain("served anchor");
  expect(markup).not.toContain("served tip");
  // The node of the class is served empty: the scope's own node is made by the render that
  // hydrates the markup, and a node in the markup would be one the two renders disagree on.
  expect(markup).toContain(`<div class="${STUDIO_PORTAL_CLASS}"></div>`);
});
