// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { memo, type ReactNode, useState } from "react";
import { afterEach, describe, expect, test } from "vite-plus/test";

import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "./studio.js";
import { StudioStringsScope, useStudioScopedStrings } from "./studioStrings.js";

/**
 * The per-surface override, held to what is not obvious from the types.
 *
 * The fold has to be INVISIBLE when nobody overrides anything (same object, no merge, no new
 * identity per render), because every surface in the studio calls it and a fresh bundle on each
 * render renders the whole editor again through a pan. It has to reach the parts a surface
 * mounts, which is the whole reason the scope is a context. It has to be bounded to the sections
 * the surface declared, because the type that says so is erased before any of this runs. And it
 * must not lose the provider's own overrides, which is the failure a naive default would
 * produce: a scope that started from the shipped copy would silently drop the application's
 * words one surface down, in the language it had also selected.
 */

afterEach(cleanup);

const SECTIONS = ["actions", "confirm"] as const;

const Subject = ({
  probe,
}: {
  readonly probe?: { readonly actions?: { readonly close?: string } };
}) => {
  const words = useStudioScopedStrings(SECTIONS, probe);

  return <span data-testid="subject">{words.actions.close}</span>;
};

/** Renders what it resolves AND how many distinct bundles it has been handed. */
const Counter = () => {
  const words = useStudioScopedStrings(SECTIONS);

  return <span data-testid="counter">{words.actions.close}</span>;
};

const mount = (node: ReactNode) =>
  render(<StudioProvider data={{ store: createUiStore() }}>{node}</StudioProvider>);

test("resolves the provider's words when the surface overrides nothing", () => {
  mount(<Subject />);

  expect(screen.getByTestId("subject").textContent).toBe("Close");
});

test("an override folds onto the provider's words for that surface alone", () => {
  mount(
    <>
      <Subject probe={{ actions: { close: "Dismiss" } }} />
      <Counter />
    </>,
  );

  expect(screen.getByTestId("subject").textContent).toBe("Dismiss");
  // The sibling is the control: an override that leaked through the provider rather than through
  // the prop would change this one too, and the assertion above would still pass.
  expect(screen.getByTestId("counter").textContent).toBe("Close");
});

test("the provider's own overrides survive a surface's", () => {
  render(
    <StudioProvider
      data={{ store: createUiStore() }}
      i18n={{ studioStrings: { actions: { cancel: "Abort" } } }}
    >
      <Nested />
    </StudioProvider>,
  );

  // Both layers are present: the application's word for `cancel` and the surface's for `close`.
  expect(screen.getByTestId("nested").textContent).toBe("Dismiss / Abort");
});

const Nested = () => {
  const words = useStudioScopedStrings(["actions"] as const, { actions: { close: "Dismiss" } });

  return <span data-testid="nested">{`${words.actions.close} / ${words.actions.cancel}`}</span>;
};

test("a scope carries a surface's override to the parts it mounts", () => {
  mount(
    <StudioStringsScope sections={SECTIONS} strings={{ actions: { close: "Dismiss" } }}>
      <Counter />
    </StudioStringsScope>,
  );

  expect(screen.getByTestId("counter").textContent).toBe("Dismiss");
});

test("a scope carries only the sections it declares", () => {
  // The assertion cast is the point of the case rather than a shortcut around it: the prop's type
  // REFUSES a section the surface did not declare, and that type is erased before any of this runs.
  // A host writing JavaScript (or one who widened the prop through a helper of their own) can
  // hand one over, and folding it would change a sibling the override was never written for.
  const outside = { confirm: { delete: "Gone" } } as {
    readonly actions?: { readonly close?: string };
  };

  mount(
    <StudioStringsScope sections={["actions"] as const} strings={outside}>
      <Confirming />
    </StudioStringsScope>,
  );

  expect(screen.getByTestId("confirming").textContent).not.toBe("Gone");
});

const Confirming = () => {
  const words = useStudioScopedStrings(["confirm"] as const);

  return <span data-testid="confirming">{words.confirm.delete}</span>;
};

test("the same override written twice resolves to the same bundle", () => {
  const seen: unknown[] = [];

  const Identity = ({ label }: { readonly label: string }) => {
    // A fresh object literal on every render, which is how the prop is written in JSX.
    const words = useStudioScopedStrings(SECTIONS, { actions: { close: label } });
    seen.push(words);

    return <span data-testid="identity">{words.actions.close}</span>;
  };

  const view = mount(<Identity label="Dismiss" />);
  view.rerender(
    <StudioProvider data={{ store: createUiStore() }}>
      <Identity label="Dismiss" />
    </StudioProvider>,
  );

  expect(seen.length).toBeGreaterThan(1);
  // Content, not identity, is the key: the literal is a new object each time and an
  // identity-keyed cache would miss on every render, through a pan, on every frame.
  expect(new Set(seen).size).toBe(1);
});

test("a scope whose strings arrive after mount keeps the subtree mounted, with its state", () => {
  // A host that sets a surface's `strings` after mount (a bundle loaded late, an override on a
  // condition) keeps the open form, the step and the focus beneath it.
  const Held = () => {
    const [count, setCount] = useState(0);

    return (
      <button data-testid="held" onClick={() => setCount((value) => value + 1)} type="button">
        {count}
      </button>
    );
  };
  const tree = (strings: { readonly actions?: { readonly close?: string } } | undefined) => (
    <StudioProvider data={{ store: createUiStore() }}>
      <StudioStringsScope sections={SECTIONS} strings={strings}>
        <Held />
        <Counter />
      </StudioStringsScope>
    </StudioProvider>
  );
  const view = render(tree(undefined));
  fireEvent.click(screen.getByTestId("held"));

  view.rerender(tree({ actions: { close: "Dismiss" } }));
  expect(screen.getByTestId("held").textContent).toBe("1");
  expect(screen.getByTestId("counter").textContent).toBe("Dismiss");

  view.rerender(tree(undefined));
  expect(screen.getByTestId("held").textContent).toBe("1");
  expect(screen.getByTestId("counter").textContent).toBe("Close");
});

describe("a formatter a host writes inline among the studio's strings", () => {
  /** How many times each memoized reader below has rendered. */
  const renders = { collab: 0, plain: 0 };
  let lastPeerViewing: ((name: string) => string) | null = null;

  const PlainReader = memo((): ReactNode => {
    renders.plain += 1;

    // `actions` holds no formatter, where `confirm` does.
    return <span>{useStudioScopedStrings(["actions"]).actions.close}</span>;
  });
  const CollabReader = memo((): ReactNode => {
    renders.collab += 1;
    const { peerViewing } = useStudioScopedStrings(["collab"]).collab;
    lastPeerViewing = peerViewing;

    return <span>{peerViewing("Ada")}</span>;
  });
  const readers = (
    <>
      <PlainReader />
      <CollabReader />
    </>
  );

  /** A host whose body writes the formatter inline, so each render states a new function. */
  const Host = ({ suffix }: { readonly suffix: string }) => (
    <StudioProvider
      data={{ store: createUiStore() }}
      i18n={{ studioStrings: { collab: { peerViewing: (name) => `${name} ${suffix}` } } }}
    >
      {readers}
    </StudioProvider>
  );

  test("renders a reader of sections with no formatter once across the host's renders", () => {
    renders.plain = 0;
    const view = render(<Host suffix="looks" />);
    view.rerender(<Host suffix="looks" />);
    view.rerender(<Host suffix="looks" />);

    expect(renders.plain).toBe(1);
  });

  test("hands a reader of a section with a formatter the one the latest render states", () => {
    renders.collab = 0;
    const view = render(<Host suffix="looks" />);
    view.rerender(<Host suffix="watches" />);

    expect(renders.collab).toBe(2);
    expect(lastPeerViewing?.("Ada")).toBe("Ada watches");
  });

  test("renders a scoped reader of sections with no formatter once under a scope restating one", () => {
    renders.plain = 0;
    const Scoped = ({ suffix }: { readonly suffix: string }) => (
      <StudioProvider data={{ store: createUiStore() }}>
        <StudioStringsScope
          sections={["actions", "collab"]}
          strings={{ collab: { peerViewing: (name) => `${name} ${suffix}` } }}
        >
          {readers}
        </StudioStringsScope>
      </StudioProvider>
    );
    const view = render(<Scoped suffix="looks" />);
    view.rerender(<Scoped suffix="watches" />);

    expect(renders.plain).toBe(1);
    expect(lastPeerViewing?.("Ada")).toBe("Ada watches");
  });
});
