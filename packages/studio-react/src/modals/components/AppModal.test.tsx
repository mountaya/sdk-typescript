import { MantineProvider, Text } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { AppModal } from "./AppModal.js";
import { ModalFooter } from "./ModalFooter.js";

afterEach(cleanup);

/**
 * The dialog shell under NO theme, which is the only condition a consumer is guaranteed to
 * mount it in.
 *
 * Mountaya's own application registers this shell's chrome (centred, radius, shadow, the
 * blurred overlay, the header divider and the title weight) on its Mantine theme, and its own
 * assertions all render under that theme. Which is exactly why those assertions cannot catch
 * what this file exists for: a shell that read its chrome from a theme entry would pass all of
 * them and render an uncentred, square, unblurred dialog for every consumer who did not know to
 * add one.
 *
 * So this renders under a bare `MantineProvider` and asserts the chrome arrives anyway.
 */
const mount = (props: Partial<Parameters<typeof AppModal>[0]> = {}) =>
  render(
    <MantineProvider env="test">
      <AppModal
        closeLabel="Close"
        description="What this dialog will do"
        onClose={vi.fn()}
        opened
        title="Duplicate itinerary"
        {...props}
      >
        <Text>body</Text>
      </AppModal>
    </MantineProvider>,
  );

test("carries its own chrome with no theme registering any", () => {
  mount();

  // The four the shell passes as props rather than reading off a theme. Mantine renders
  // `centered` as a data attribute on the inner content and the rest as custom properties, so
  // each is checked where it actually lands rather than through a snapshot that would go green
  // on any of them disappearing.
  const content = document.querySelector("[data-centered]");
  expect(content).not.toBeNull();

  // The scrim's two values, read as the custom properties Mantine actually emits rather than as
  // the props they were passed: `backgroundOpacity` lands in the colour and `blur` inside a
  // filter, so asserting on the prop names would pass against an overlay rendering neither.
  const overlay = document.querySelector(".mantine-Modal-overlay");
  const scrim = overlay?.getAttribute("style") ?? "";
  expect(scrim).toContain("--overlay-bg: rgba(0, 0, 0, 0.55)");
  expect(scrim).toContain("--overlay-filter: blur(calc(0.125rem");
});

test("names itself by the title alone and describes itself by the line beneath", () => {
  // The reason this shell composes Mantine's parts instead of `<Modal title={…}>`. The
  // shorthand puts everything it is handed inside the <h2> that aria-labelledby points at, so a
  // header carrying a glyph and a subject line announces "Duplicate itinerary Alpine traverse
  // 12 km 840 m", and nests flow content in a heading while it is at it.
  mount({ description: "Alpine traverse", icon: <span data-testid="glyph" /> });

  const dialog = screen.getByRole("dialog");
  const heading = screen.getByRole("heading", { level: 2 });

  expect(heading.textContent).toBe("Duplicate itinerary");
  expect(heading.querySelector("[data-testid='glyph']")).toBeNull();

  const describedBy = dialog.getAttribute("aria-describedby");
  expect(describedBy).not.toBeNull();
  expect(document.getElementById(describedBy ?? "")?.textContent).toBe("Alpine traverse");
});

test("wears the class names its own stylesheet paints", () => {
  // The other half of carrying the chrome. The header divider and the title weight are CSS, and
  // CSS that lived in a theme's `classNames` would not travel, so the shell names its own
  // classes and `boundary.test.ts` fails one this package's stylesheet does not paint.
  mount();

  for (const name of [
    "mtya-modal-header",
    "mtya-modal-heading",
    "mtya-modal-heading-text",
    "mtya-modal-title",
    "mtya-modal-description",
  ]) {
    expect(document.querySelector(`.${name}`), name).not.toBeNull();
  }
});

test("a description of null drops the line without dropping the description wiring", () => {
  // What a confirm passes: its body IS the sentence, so repeating it in the header says the same
  // thing twice. The dialog then has nothing to be described BY, and pointing aria-describedby
  // at an element that does not exist is worse than pointing it nowhere: a screen reader
  // announces the name and then silence where a description was promised.
  mount({ description: null });

  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Duplicate itinerary");
  expect(document.querySelector(".mtya-modal-description")).toBeNull();

  const describedBy = screen.getByRole("dialog").getAttribute("aria-describedby");
  expect(describedBy === null || document.getElementById(describedBy) !== null).toBe(true);
});

test("a dialog with no second line is described by what it says, its action row left out", () => {
  // Mantine points aria-describedby at its whole body, and the body of this shell holds the
  // action row: a confirm's description then ends on the names of its two buttons.
  mount({
    description: null,
    footer: <ModalFooter cancelLabel="Cancel" confirmLabel="Delete" onCancel={vi.fn()} />,
  });

  const describedBy = screen.getByRole("dialog").getAttribute("aria-describedby");
  const description = document.getElementById(describedBy ?? "");

  expect(description?.textContent).toBe("body");
  expect(description?.contains(screen.getByRole("button", { name: "Delete" }))).toBe(false);
});

test("a title with no line under it is marked to stand at the middle of its glyph", () => {
  // The stylesheet centres a title so marked on the tile beside it. With a second line the two
  // lines fill the tile's height themselves, and with no glyph there is nothing to stand beside.
  const solo = (): Element | null => document.querySelector(".mtya-modal-heading-text[data-solo]");

  const confirm = mount({ description: null, icon: <span /> });
  expect(solo()).not.toBeNull();
  confirm.unmount();

  const described = mount({ icon: <span /> });
  expect(solo()).toBeNull();
  described.unmount();

  mount({ description: null });
  expect(solo()).toBeNull();
});

test("onSubmit puts the body and its footer inside one form", () => {
  // The reason the footer is a prop rather than a child. Without this the action row is a
  // sibling of the body, so a form-backed dialog has to smuggle its submit button into
  // `children` to keep it inside the form, which is how a dialog ends up with two action rows.
  const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  mount({
    footer: <ModalFooter confirmLabel="Duplicate" />,
    onSubmit,
  });

  const confirm = screen.getByRole("button", { name: "Duplicate" });
  expect(confirm.getAttribute("type")).toBe("submit");
  expect(confirm.closest("form")).not.toBeNull();

  fireEvent.click(confirm);
  expect(onSubmit).toHaveBeenCalledOnce();
});

test("the close button carries the label it was handed", () => {
  // Required rather than resolved inside, because this package holds no i18n runtime. A shell
  // that defaulted to the English word would ship an English dismiss into every localized app
  // that forgot to pass one, and it would be the one control on the dialog that was.
  const onClose = vi.fn();
  mount({ closeLabel: "Fermer", onClose });

  fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
  expect(onClose).toHaveBeenCalledOnce();
});

test("a hidden title still names the dialog and is drawn for assistive technology alone", () => {
  mount({ description: null, titleHidden: true });

  const heading = screen.getByRole("heading", { name: "Duplicate itinerary" });
  expect(screen.getByRole("dialog", { name: "Duplicate itinerary" })).toBeTruthy();
  expect(heading.closest('[class*="VisuallyHidden"], [class*="visuallyHidden"]')).not.toBeNull();
});

test("a hidden title draws no ruled band: the header keeps the close button and no divider", () => {
  mount({ description: null, titleHidden: true });

  const header = document.querySelector<HTMLElement>(".mtya-modal-header");
  expect(header).not.toBeNull();
  expect(header?.style.borderBottomStyle).toBe("none");
  expect(header?.style.marginBottom).toBe("0px");
  expect(header?.style.paddingBottom).toBe("0px");
});
