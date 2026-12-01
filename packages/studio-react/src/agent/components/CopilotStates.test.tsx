// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createUiStore } from "@mountaya/studio";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import {
  CopilotNoResourceCard,
  CopilotPersonalResourceCard,
  CopilotSetupCard,
} from "./CopilotStates.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

const mount = (action?: React.ReactNode) =>
  render(
    <MountayaElementsProvider>
      <MantineProvider>
        <CopilotSetupCard action={action} />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

test("the host's control is placed when there is one", () => {
  mount(<button type="button">Configure the provider</button>);

  expect(screen.getByRole("button", { name: "Configure the provider" })).not.toBeNull();
  expect(screen.queryByText(/ask an/i)).toBeNull();
});

test("no control falls back to asking an admin", () => {
  // The one sentence that is right for all three absences the seam collapses: a role that may
  // not configure, a host with no configuration surface, and no organization in scope.
  mount();

  expect(screen.getByText(/ask an/i)).not.toBeNull();
});

test.each([
  ["false", false],
  ["the empty string", ""],
  ["an empty list", []],
])("a host action of %s shows the line that asks for an administrator", (_spelling, action) => {
  // `canConfigure && <Link />` answers `false` for a reader who may not configure.
  mount(action);

  expect(screen.getByText(/ask an/i)).not.toBeNull();
});

/** inLanguage mounts a card under a studio speaking `language`, the way the panel reaches it. */
const inLanguage = (language: "en" | "fr", card: ReactNode) =>
  render(
    <MountayaElementsProvider>
      <MantineProvider env="test">
        <StudioProvider data={{ store: createUiStore() }} i18n={{ language, studioTranslations }}>
          {card}
        </StudioProvider>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

test.each([
  [
    "en",
    "Co-pilot needs an organization",
    "The co-pilot works on itineraries and zones that belong to an organization, not on those in your personal space.",
  ],
  [
    "fr",
    "Le copilote requiert une organisation",
    "Le copilote fonctionne sur les itinéraires et les zones qui appartiennent à une organisation, pas sur ceux de votre espace personnel.",
  ],
] as const)(
  "a personal resource is told the co-pilot needs an organization (%s)",
  (language, headline, body) => {
    // The reader has an itinerary or zone open, so asking them to open one would name the thing
    // in front of them. What is missing is an organization, which a run belongs to.
    inLanguage(language, <CopilotPersonalResourceCard />);

    expect(screen.getByRole("heading").textContent).toBe(headline);
    expect(screen.getByText(body)).not.toBeNull();
    expect(screen.queryByText(studioCopy[language].copilot.noResource.body)).toBeNull();
  },
);

test.each(["en", "fr"] as const)(
  "with nothing open, the card still asks for an itinerary or zone (%s)",
  (language) => {
    inLanguage(language, <CopilotNoResourceCard />);

    const words = studioCopy[language].copilot;
    expect(screen.getByRole("heading").textContent).toBe(words.noResource.headline);
    expect(screen.getByText(words.noResource.body)).not.toBeNull();
    expect(screen.queryByText(words.personalResource.body)).toBeNull();
  },
);

test("the headline and body are the studio's own in both branches", () => {
  // The card states the problem; only the way out of it is the host's. A host supplying no
  // control must still leave the reader knowing WHY the co-pilot is unavailable.
  const withAction = mount(<button type="button">Configure</button>);
  const headline = screen.getByRole("heading").textContent;
  withAction.unmount();

  mount();

  expect(screen.getByRole("heading").textContent).toBe(headline);
});
