import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ComponentType, StrictMode, useEffect, useLayoutEffect } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { lucideIconProvider, lucideUiIconProvider } from "@mountaya/elements/icons";
import { type ConfirmationRequest, routeHazardConfirmation } from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";
import { frStudioStrings } from "@mountaya/studio/strings/fr";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useConfirmGate } from "./useConfirmGate.js";

afterEach(cleanup);

/**
 * GateHandle carries the gate's confirm callback so a test can invoke it from
 * outside the tree, mirroring two concurrent agent runs both asking to confirm.
 */
interface GateHandle {
  confirm: ((request: ConfirmationRequest) => Promise<boolean>) | null;
}

/**
 * Harness renders the confirm gate's modal and publishes its confirm callback
 * through the ref so the test drives confirmations the way concurrent runs do.
 */
const Harness = ({ handle }: { handle: GateHandle }) => {
  const { confirm, modal } = useConfirmGate();
  handle.confirm = confirm;

  return modal;
};

/**
 * renderGate mounts the gate under the two providers it actually reads through: the
 * elements provider, which carries both the copy every label resolves from and the glyph
 * table the header's mark is drawn from, and Mantine, whose `env="test"` renders the dialog
 * synchronously instead of behind a transition timer.
 *
 * TWO icon tables are installed, and that is what makes the glyph assertions answerable. This
 * package has a control seam and a ui seam, and the dialog's mark must come off the ui one,
 * but both seams fall back to the SAME default table, so a tree taking the default would draw
 * an identical mark either way and an assertion under it could not tell a correct seam from a
 * mistaken one. A consumer holding two families is the condition the split exists for, so the
 * harness is one: reaching past the ui binding here draws the other table's artwork, or nothing
 * at all where it has no glyph for the role.
 */
const renderGate = (handle: GateHandle) =>
  render(
    <MountayaElementsProvider controlIcons={lucideIconProvider} uiIcons={lucideUiIconProvider}>
      <MantineProvider env="test">
        <Harness handle={handle} />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

/**
 * The host's own shape: the gate hook runs in a component's body, and the element it hands back
 * is rendered inside the `StudioProvider` that component returns. That inversion is the whole
 * subject of the last test in this file.
 */
const HostShapedHarness = ({ handle }: { handle: GateHandle }) => {
  const { confirm, modal } = useConfirmGate();
  handle.confirm = confirm;

  return (
    <StudioProvider
      i18n={{
        studioStrings: {
          ...studioStrings.en,
          editing: {
            ...studioStrings.en.editing,
            routeHazardClosing: "PROVIDER CLOSING",
            routeHazardConfirm: "PROVIDER CONFIRM",
            routeHazards: {
              ...studioStrings.en.editing.routeHazards,
              private: { sentence: "PROVIDER BODY.", title: "PROVIDER TITLE" },
            },
          },
        },
      }}
    >
      {modal}
    </StudioProvider>
  );
};

const request = (name: string): ConfirmationRequest => ({
  description: `Run ${name}?`,
  input: undefined,
  name,
});

/**
 * ackRequest is a confirmation that demands acknowledgement: the gate must
 * render the checkbox and keep Confirm disabled until it is ticked.
 */
const ackRequest = (name: string): ConfirmationRequest => ({
  acknowledge: { acknowledgeLabel: "confirm.deleteItineraryAcknowledge" },
  description: `Delete ${name}?`,
  input: undefined,
  name,
});

/**
 * mappedRequest is a confirmation that carries the title/body/confirm locale keys
 * a mapped studio delete tool forwards, so the gate must resolve resource-specific
 * copy rather than the generic prompt.
 */
const mappedRequest = (name: string): ConfirmationRequest => ({
  confirmLabel: "confirm.delete",
  description: `raw fallback for ${name}`,
  descriptionLabel: "confirm.deleteItinerary.body",
  input: undefined,
  name,
  titleLabel: "confirm.deleteItinerary.title",
});

/**
 * leaveEditRequest is the leave-an-edit confirm the sidenav back button and the
 * import discard raise: it carries the shared unsaved-changes title/body/confirm/cancel
 * keys, so the gate renders the family-neutral "Discard & leave" confirm beside a
 * "Continue editing" cancel (the same copy the router blocker shows) rather than the
 * generic Confirm/Cancel pair.
 */
const leaveEditRequest = (name: string): ConfirmationRequest => ({
  cancelLabel: "editor.unsavedEdits.continue",
  confirmLabel: "editor.unsavedEdits.discard",
  description: "",
  descriptionLabel: "editor.unsavedEdits.body",
  input: undefined,
  name,
  titleLabel: "editor.unsavedEdits.title",
});

/**
 * confirmButtonBackground reads the CSS variable Mantine stamps on the footer's
 * confirm control, which carries the resolved button color: the observable proof of
 * a tone's treatment without depending on a class name.
 */
const confirmButtonBackground = (): string =>
  screen.getByRole("button", { name: "Confirm" }).getAttribute("style") ?? "";

/**
 * headerIconColor reads the tint Mantine stamped on the dialog's leading icon accent.
 * The modal portals out of the render container, so the query runs against the
 * document.
 */
const headerIconColor = (): string | null =>
  document.body.querySelector(".mantine-ThemeIcon-root")?.getAttribute("color") ?? null;

/**
 * glyphShape fingerprints an svg by the geometry it draws. A glyph carries no name in
 * the DOM, so identifying one means comparing what it actually paints, which is also
 * the thing that would have to change for the dialog to show a different glyph.
 */
const glyphShape = (svg: Element | null | undefined): string =>
  svg ? Array.from(svg.querySelectorAll("[d]"), (node) => node.getAttribute("d")).join("|") : "";

/** headerGlyph fingerprints the glyph the dialog frames in its icon accent. */
const headerGlyph = (): string =>
  glyphShape(document.body.querySelector(".mantine-ThemeIcon-root svg"));

/** glyphPathData reads the geometry out of a provider's markup, in draw order. */
const glyphPathData = /\sd="([^"]+)"/g;

/**
 * providerShape fingerprints one role's artwork from the glyph set the tree installs.
 *
 * The reference comes from the TABLE rather than from a second rendering, and that is the whole
 * value of it: two renderings reach their artwork through the same seam, so comparing one
 * rendering to another would agree no matter which set the tree resolved, and one table
 * against itself reads exactly like the right table against the right one. Reading the mark
 * out of the installed provider is what keeps the question "which mark did the dialog frame"
 * rather than "did two renders agree".
 */
const providerShape = (role: string): string =>
  [...(lucideUiIconProvider.markup(role) ?? "").matchAll(glyphPathData)]
    .map(([, data]) => data)
    .join("|");

/** tonedRequest is a plain confirmation carrying only the tone under test. */
const tonedRequest = (tone: ConfirmationRequest["tone"]): ConfirmationRequest => ({
  description: `Run ${tone ?? "untoned"}?`,
  input: undefined,
  name: "studio.probe",
  tone,
});

test("queues concurrent confirmations and resolves each independently", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  // Two runs ask to confirm at the same time. Both promises are outstanding; the
  // gate must prompt them one at a time rather than dropping the first resolver.
  let firstApproved: boolean | undefined;
  let secondApproved: boolean | undefined;
  act(() => {
    handle.confirm?.(request("alpha")).then((approved) => {
      firstApproved = approved;
    });
    handle.confirm?.(request("beta")).then((approved) => {
      secondApproved = approved;
    });
  });

  // The first request's prompt shows; the second waits its turn.
  await waitFor(() => expect(screen.getByText("Run alpha?")).toBeTruthy());
  expect(screen.queryByText("Run beta?")).toBeNull();

  // Approving the first settles only its promise and advances to the second.
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(firstApproved).toBe(true));

  await waitFor(() => expect(screen.getByText("Run beta?")).toBeTruthy());
  expect(secondApproved).toBeUndefined();

  // Dismissing the second through the footer's Cancel settles it false: the two
  // decisions never collided.
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(secondApproved).toBe(false));
});

test("two settles of one prompt answer it once and leave the next queued", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  let firstApproved: boolean | undefined;
  let secondApproved: boolean | undefined;
  act(() => {
    handle.confirm?.(request("alpha")).then((approved) => {
      firstApproved = approved;
    });
    handle.confirm?.(request("beta")).then((approved) => {
      secondApproved = approved;
    });
  });
  await waitFor(() => expect(screen.getByText("Run alpha?")).toBeTruthy());

  // A double press lands twice before the next prompt has drawn: the second press was aimed at
  // the prompt the reader saw, and answers nothing the reader never saw.
  const confirmButton = screen.getByRole("button", { name: "Confirm" });
  act(() => {
    confirmButton.click();
    confirmButton.click();
  });

  await waitFor(() => expect(firstApproved).toBe(true));
  await waitFor(() => expect(screen.getByText("Run beta?")).toBeTruthy());
  expect(secondApproved).toBeUndefined();
});

test("keeps Confirm disabled until the acknowledge box is ticked", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  let approved: boolean | undefined;
  act(() => {
    handle.confirm?.(ackRequest("Mont Blanc")).then((value) => {
      approved = value;
    });
  });

  // The acknowledge checkbox shows and Confirm starts disabled, so a stray click
  // cannot destroy the itinerary.
  const checkbox = await screen.findByRole("checkbox");
  const confirmButton = screen.getByRole("button", { name: "Confirm" });
  expect((confirmButton as HTMLButtonElement).disabled).toBe(true);

  // Clicking the disabled Confirm does nothing: the promise stays outstanding.
  fireEvent.click(confirmButton);
  expect(approved).toBeUndefined();

  // Ticking the box enables Confirm; confirming then settles the promise true.
  fireEvent.click(checkbox);
  await waitFor(() => expect((confirmButton as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(confirmButton);
  await waitFor(() => expect(approved).toBe(true));
});

test("resets the acknowledge box between queued confirmations", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  // Two acknowledge-gated deletes queue at once.
  act(() => {
    handle.confirm?.(ackRequest("first"));
    handle.confirm?.(ackRequest("second"));
  });

  // Acknowledge and confirm the first; the gate advances to the second.
  await waitFor(() => expect(screen.getByText("Delete first?")).toBeTruthy());
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

  // The second prompt starts fresh: its checkbox is unticked and Confirm is
  // disabled again, so one acknowledgement never carries into the next.
  await waitFor(() => expect(screen.getByText("Delete second?")).toBeTruthy());
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

test("renders no acknowledge box for a plain confirmation and falls back to the generic Cancel", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  act(() => {
    handle.confirm?.(request("plain"));
  });

  // A request without an acknowledge prompt shows the Confirm immediately enabled
  // beside the generic Cancel (the request carries no cancelLabel, so the gate falls
  // back to confirm.cancel).
  await waitFor(() => expect(screen.getByText("Run plain?")).toBeTruthy());
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("the generic Cancel settles the plain confirmation false", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  let approved: boolean | undefined;
  act(() => {
    handle.confirm?.(request("plain")).then((value) => {
      approved = value;
    });
  });

  // Clicking the fallback Cancel resolves the gate's promise false, the same fail-safe
  // path the header close takes.
  await waitFor(() => expect(screen.getByText("Run plain?")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(approved).toBe(false));
});

test("resolves a mapped tool's title, body, and confirm label from its locale keys", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  act(() => {
    handle.confirm?.(mappedRequest("itin-1"));
  });

  // The request carries title/body/confirm locale keys, so the gate renders the
  // resource-specific copy (not the generic prompt) and the body resolves from the
  // key rather than the raw description fallback.
  await waitFor(() => expect(screen.getByText("Delete itinerary")).toBeTruthy());
  expect(
    screen.getByText(/^Delete this itinerary\? Its segments and waypoints are deleted with it/),
  ).toBeTruthy();
  expect(screen.queryByText("raw fallback for itin-1")).toBeNull();
  expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
});

test("resolves the leave-an-edit confirm's title, discard, and continue labels from its locale keys", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  act(() => {
    handle.confirm?.(leaveEditRequest("studio.sidenav.back"));
  });

  // The request carries the shared unsaved-changes keys, so the gate renders the
  // family-neutral title and the "Discard & leave" confirm beside the request's own
  // "Continue editing" cancel rather than the generic Cancel.
  await waitFor(() => expect(screen.getByText("Unsaved changes")).toBeTruthy());
  expect(screen.getByRole("button", { name: "Discard & leave" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Continue editing" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
});

test("a request with no tone confirms in the destructive red behind a warning glyph", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  act(() => {
    handle.confirm?.(tonedRequest(undefined));
  });

  // The gate exists for consequential verbs, so the loudest treatment is what a tool
  // gets by saying nothing: a red confirm under a red-tinted warning triangle.
  await waitFor(() => expect(screen.getByText("Run untoned?")).toBeTruthy());
  expect(confirmButtonBackground()).toContain("var(--mantine-color-red-filled)");
  expect(headerIconColor()).toBe("red");
  expect(headerGlyph()).toBe(providerShape("warning"));
});

test("a cautionary request confirms in blue but keeps the warning glyph, tinted orange", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  act(() => {
    handle.confirm?.(tonedRequest("cautionary"));
  });

  // A live side effect is not a deletion: the confirm loses the red delete look while
  // the caution stays legible in the header.
  await waitFor(() => expect(screen.getByText("Run cautionary?")).toBeTruthy());
  expect(confirmButtonBackground()).toContain("var(--mantine-color-blue-filled)");
  expect(headerIconColor()).toBe("orange");
  expect(headerGlyph()).toBe(providerShape("warning"));
});

test("an affirmative request confirms in blue behind a contextual glyph, not a warning", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  act(() => {
    handle.confirm?.(tonedRequest("affirmative"));
  });

  // Nothing is at risk, so the header drops the caution entirely.
  await waitFor(() => expect(screen.getByText("Run affirmative?")).toBeTruthy());
  expect(confirmButtonBackground()).toContain("var(--mantine-color-blue-filled)");
  expect(headerIconColor()).toBe("blue");
  expect(headerGlyph()).toBe(providerShape("success"));
  expect(headerGlyph()).not.toBe(providerShape("warning"));
});

test("resolves a request's locale keys with its interpolation values", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  act(() => {
    handle.confirm?.({
      confirmLabel: "confirm.split",
      description: "",
      descriptionLabel: "confirm.splitSegment.body",
      input: undefined,
      name: "studio.itinerary.segment.split",
      titleLabel: "confirm.splitSegment.title",
      tone: "cautionary",
      values: { distance: "2.4 km", name: "The Climb" },
    });
  });

  // The body names the entity the tool is about to act on and the measurement it acts
  // at, rather than describing them generically, which is only possible because the values
  // reach t() alongside the key.
  await waitFor(() => expect(screen.getByText("Split segment")).toBeTruthy());
  const body = screen.getByText(/The Climb/);
  expect(body.textContent).toContain("2.4 km");
});

test("leaves a placeholder verbatim when a request carries no values for it", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  act(() => {
    handle.confirm?.({
      description: "",
      descriptionLabel: "confirm.splitSegment.body",
      input: undefined,
      name: "studio.itinerary.segment.split",
    });
  });

  // A missing value degrades to the raw placeholder rather than throwing, so a tool
  // that forgets a value still gets a usable prompt.
  await waitFor(() => expect(screen.getByText(/becomes two segments/)).toBeTruthy());
});

test("the prompt speaks the words the PROVIDER was given, not the shipped default", async () => {
  // The topology this hook is actually used in, reproduced exactly: `MountayaStudioHost` calls
  // `useConfirmGate()` in its OWN body (it has to, because the `confirm` it returns goes into
  // the tool context built there) and renders `gate.modal` inside the `StudioProvider` it
  // returns. So the hook runs ABOVE the provider and its element renders BELOW it.
  //
  // Resolving the copy in the hook would read the shipped bundle rather than the host's. Nothing
  // would throw and nothing would be blank, because the shipped bundle is real English: the
  // studio's prompts would simply go untranslated. The route-hazard prompt shows it most, since
  // it is raised by an engine handed words of its own: a French reader would meet the engine's
  // English beside the provider's French.
  //
  // The overrides below stand in for a translated bundle. Only the resolution's PLACE is under
  // test, so two words are enough, and they are two the request NAMES rather than carries.
  const handle: GateHandle = { confirm: null };
  render(
    <MountayaElementsProvider controlIcons={lucideIconProvider} uiIcons={lucideUiIconProvider}>
      <MantineProvider env="test">
        <HostShapedHarness handle={handle} />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

  act(() => {
    handle.confirm?.({
      confirmLabel: "editing.routeHazardConfirm",
      description: "the pre-resolved body",
      descriptionLabel: "editing.routeHazardDescription",
      input: undefined,
      name: "studio.segment.route.hazard",
      titleLabel: "editing.routeHazardTitle",
      values: { hazards: "private" },
    });
  });

  await waitFor(() => expect(screen.getByText("PROVIDER TITLE")).toBeTruthy());
  expect(screen.getByRole("button", { name: "PROVIDER CONFIRM" })).toBeTruthy();
  // The hazard rides as a code and is told in the provider's own sentence, so the two halves of
  // the prompt cannot come from different bundles.
  expect(screen.getByText("PROVIDER BODY. PROVIDER CLOSING")).toBeTruthy();
  expect(screen.queryByText("the pre-resolved body")).toBeNull();
});

test("the route-hazard prompt is titled and told by the kind of way the route crosses", async () => {
  const handle: GateHandle = { confirm: null };
  renderGate(handle);

  act(() => {
    handle.confirm?.(
      routeHazardConfirmation(["private"], {
        closing: studioStrings.en.editing.routeHazardClosing,
        hazards: studioStrings.en.editing.routeHazards,
        severalTitle: studioStrings.en.editing.routeHazardsTitle,
      }),
    );
  });

  // The reader is told what kind of way it is and who it is for, not that a way is restricted.
  await waitFor(() => expect(screen.getByText("Route through private land")).toBeTruthy());
  expect(screen.getByText(/open only to its owner and their guests/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Use this route" })).toBeTruthy();
});

test("a French reader is told the kind of way in French, whatever words raised the prompt", async () => {
  const handle: GateHandle = { confirm: null };
  const FrenchHarness = () => {
    const { confirm, modal } = useConfirmGate();
    handle.confirm = confirm;

    return <StudioProvider i18n={{ studioStrings: frStudioStrings }}>{modal}</StudioProvider>;
  };
  render(
    <MountayaElementsProvider controlIcons={lucideIconProvider} uiIcons={lucideUiIconProvider}>
      <MantineProvider env="test">
        <FrenchHarness />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

  act(() => {
    // Raised with the English words, as an engine handed the shipped bundle raises it.
    handle.confirm?.(
      routeHazardConfirmation(["permit", "tollway"], {
        closing: studioStrings.en.editing.routeHazardClosing,
        hazards: studioStrings.en.editing.routeHazards,
        severalTitle: studioStrings.en.editing.routeHazardsTitle,
      }),
    );
  });

  await waitFor(() => expect(screen.getByText("Passage par des voies réglementées")).toBeTruthy());
  expect(screen.getByText(/titulaires d'une autorisation/)).toBeTruthy();
  expect(screen.getByText(/une voie à péage/)).toBeTruthy();
  expect(screen.queryByText(/holders of a permit/)).toBeNull();
});

/**
 * settledWithin answers what `asked` resolved to, or "pending" where it has not settled once
 * the microtasks queued behind it have run.
 */
const settledWithin = async (asked: Promise<boolean>): Promise<boolean | "pending"> => {
  let answer: boolean | "pending" = "pending";
  void asked.then((approved) => {
    answer = approved;
  });
  await act(async () => {
    await Promise.resolve();
  });

  return answer;
};

test("a gate that unmounts answers false to every request it still holds", async () => {
  // A dispatch awaits the gate. One left unanswered when the studio is torn down would hang
  // for good, where the gate fails closed everywhere else.
  const handle: GateHandle = { confirm: null };
  const view = renderGate(handle);

  let shown: Promise<boolean> | undefined;
  let queued: Promise<boolean> | undefined;
  act(() => {
    shown = handle.confirm?.(request("alpha"));
    queued = handle.confirm?.(request("beta"));
  });
  await waitFor(() => expect(screen.getByText("Run alpha?")).toBeTruthy());

  view.unmount();

  expect(await settledWithin(shown as Promise<boolean>)).toBe(false);
  expect(await settledWithin(queued as Promise<boolean>)).toBe(false);
});

test("a confirmation asked of a gate that has unmounted is answered false, with no prompt to wait for", async () => {
  // A microtask later, not in the call: the gate reads once more whether it mounted again.
  const handle: GateHandle = { confirm: null };
  const view = renderGate(handle);
  const confirm = handle.confirm;
  view.unmount();

  const asked = confirm?.(request("gamma")) as Promise<boolean>;

  expect(await settledWithin(asked)).toBe(false);
});

test("a gate mounted twice by strict mode still prompts, and answers what the reader presses", async () => {
  // Strict mode runs the unmount once at mount. The gate that follows is live: it holds no
  // flag from the rehearsal.
  const handle: GateHandle = { confirm: null };
  render(
    <StrictMode>
      <MountayaElementsProvider controlIcons={lucideIconProvider} uiIcons={lucideUiIconProvider}>
        <MantineProvider env="test">
          <Harness handle={handle} />
        </MantineProvider>
      </MountayaElementsProvider>
    </StrictMode>,
  );

  let approved: boolean | undefined;
  act(() => {
    void handle.confirm?.(request("delta")).then((answer) => {
      approved = answer;
    });
  });
  await waitFor(() => expect(screen.getByText("Run delta?")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

  await waitFor(() => expect(approved).toBe(true));
});

/** What a child that asks the gate above it is handed: the gate's callback and where it answers. */
interface AskingChildProps {
  readonly confirm: (request: ConfirmationRequest) => Promise<boolean>;
  readonly heard: boolean[];
}

/** AsksInMountEffect asks the gate above it as it mounts, the way a deep link's effect does. */
const AsksInMountEffect = ({ confirm, heard }: AskingChildProps) => {
  useEffect(() => {
    void confirm(request("epsilon")).then((approved) => {
      heard.push(approved);
    });
  }, [confirm, heard]);

  return null;
};

/**
 * AsksInLayoutEffect asks from a layout effect, which strict mode's second mount runs ahead of
 * every effect of the gate above it.
 */
const AsksInLayoutEffect = ({ confirm, heard }: AskingChildProps) => {
  useLayoutEffect(() => {
    void confirm(request("epsilon")).then((approved) => {
      heard.push(approved);
    });
  }, [confirm, heard]);

  return null;
};

/** GateOverAskingChild mounts the gate with a child that asks it in the commit that mounts both. */
const GateOverAskingChild = ({
  Child,
  heard,
}: {
  readonly Child: ComponentType<AskingChildProps>;
  readonly heard: boolean[];
}) => {
  const { confirm, modal } = useConfirmGate();

  return (
    <>
      <Child confirm={confirm} heard={heard} />
      {modal}
    </>
  );
};

test.each([
  ["a mount effect", AsksInMountEffect],
  ["a layout effect", AsksInLayoutEffect],
])("under strict mode a confirmation a child asks in %s is prompted", async (_effect, Child) => {
  // Strict mode unmounts the gate and its child once and mounts both again, the child first. The
  // request of the second mount is asked of a gate whose own effects have not run again yet.
  const heard: boolean[] = [];
  render(
    <StrictMode>
      <MountayaElementsProvider controlIcons={lucideIconProvider} uiIcons={lucideUiIconProvider}>
        <MantineProvider env="test">
          <GateOverAskingChild Child={Child} heard={heard} />
        </MantineProvider>
      </MountayaElementsProvider>
    </StrictMode>,
  );

  await waitFor(() => expect(screen.getByText("Run epsilon?")).toBeTruthy());
  // The rehearsal's request is answered as a dismissal is. The live mount's is the one shown.
  expect(heard).toEqual([false]);

  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

  await waitFor(() => expect(heard).toEqual([false, true]));
});
