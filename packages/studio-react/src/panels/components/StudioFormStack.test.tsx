// @vitest-environment happy-dom
import {
  createTheme,
  MantineProvider,
  PasswordInput,
  TextInput,
  useMantineTheme,
} from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { StudioFormStack } from "./StudioFormStack.js";

afterEach(cleanup);

// A distinctive palette, so a test can prove the nested compact theme MERGES with the theme
// above it rather than replacing it: this blue has to survive inside the stack.
const BRAND_BLUE = "#aa00ff";
const brandedTheme = createTheme({
  colors: {
    blue: Array.from({ length: 10 }, () => BRAND_BLUE) as unknown as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ],
  },
});

/**
 * ThemeProbe surfaces the theme its position in the tree resolves to, so a test mounted inside
 * the stack can read the merged result (the consumer's palette from above plus the compact
 * input tier the stack adds) and assert both halves survived.
 */
const ThemeProbe = () => {
  const theme = useMantineTheme();

  return (
    <>
      <span data-testid="brand">{theme.colors.blue[6]}</span>
      <span data-testid="input-size">{String(theme.components.TextInput?.defaultProps?.size)}</span>
      <span data-testid="date-size">
        {String(theme.components.DateTimePicker?.defaultProps?.size)}
      </span>
    </>
  );
};

test("steps the studio form inputs down to the compact xs tier", () => {
  render(
    <MantineProvider>
      <StudioFormStack>
        <TextInput defaultValue="Mont Blanc" label="Name" />
      </StudioFormStack>
    </MantineProvider>,
  );

  // Mantine emits the size token onto the input wrapper root as data-size, so the stack drives
  // the field to xs without the call site asking.
  expect(screen.getByDisplayValue("Mont Blanc").closest("[data-size='xs']")).toBeTruthy();
});

test("the nested compact theme merges with the one above it, so a consumer's palette survives", () => {
  // MantineThemeProvider merges over the parent rather than replacing it, so the theme inside
  // the stack keeps the consumer's blue AND carries the compact input size. Had it REPLACED,
  // every brand colour inside a studio form panel would fall back to Mantine's own.
  render(
    <MantineProvider theme={brandedTheme}>
      <StudioFormStack>
        <ThemeProbe />
      </StudioFormStack>
    </MantineProvider>,
  );

  expect(screen.getByTestId("brand").textContent).toBe(BRAND_BLUE);
  expect(screen.getByTestId("input-size").textContent).toBe("xs");
  // DateTimePicker registers by KEY, with no @mantine/dates import here, so the compact tier
  // reaches a date field the same way it reaches the core inputs.
  expect(screen.getByTestId("date-size").textContent).toBe("xs");
});

test("the studio form's text inputs opt out of password-manager suggestions", () => {
  // Under a BARE provider, so the attributes can only come from the stack's own theme, which
  // is what makes the opt-out this package's rather than something a consumer has to register.
  render(
    <MantineProvider>
      <StudioFormStack>
        <TextInput defaultValue="Mont Blanc" label="Name" />
      </StudioFormStack>
    </MantineProvider>,
  );

  const input = screen.getByDisplayValue("Mont Blanc");
  expect(input.getAttribute("data-1p-ignore")).toBe("true");
  expect(input.getAttribute("data-lpignore")).toBe("true");
  expect(input.getAttribute("data-form-type")).toBe("other");
});

test("a password field keeps its suggestions", () => {
  // The one field the opt-out deliberately does not reach: a manager must still save and fill a
  // credential, and a studio suppressing that would be deciding for the consumer's own sign-in
  // surfaces. It shares the compact tier and nothing else.
  render(
    <MantineProvider>
      <StudioFormStack>
        <PasswordInput defaultValue="hunter2" label="Password" />
      </StudioFormStack>
    </MantineProvider>,
  );

  const input = screen.getByLabelText("Password");
  expect(input.getAttribute("data-1p-ignore")).toBeNull();
  expect(input.getAttribute("data-lpignore")).toBeNull();
  expect(input.closest("[data-size='xs']")).toBeTruthy();
});
