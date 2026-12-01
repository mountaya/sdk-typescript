// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { StudioProvider } from "../../headless/providers/studio.js";

// The badge is its own component with its own suite, and it draws from the host's marker
// glyphs. A stand-in that states what it was handed keeps this suite to the line's own rule.
vi.mock("../../primitives/components/ActivityIcon.js", () => ({
  ActivityIcon: ({ size, slug }: { size?: string; slug: string }) => (
    <i data-activity={slug} data-size={size} />
  ),
}));

const { ZoneInheritedContext } = await import("./ZoneInheritedContext.js");

/**
 * The line a zone form shows under its title for what the zone takes from the itinerary it was
 * drawn on: the itinerary's name, then its activity and its collections where they exist.
 */

afterEach(cleanup);

const mount = (props: Partial<Parameters<typeof ZoneInheritedContext>[0]> = {}) => {
  const { container } = render(
    <MantineProvider>
      <MountayaElementsProvider>
        <StudioProvider>
          <ZoneInheritedContext
            activityName={null}
            activitySlug={null}
            collections={[]}
            name="Tour du Mont Blanc"
            {...props}
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  return {
    badge: container.querySelector("[data-activity]"),
    /** The line as it reads, without the provider's own style element. */
    line: container.querySelector("p")?.textContent,
  };
};

test("with neither an activity nor a collection the line is the itinerary's name alone", () => {
  expect(mount().line).toBe("From “Tour du Mont Blanc”");
});

test("joins the name, the activity and the collections, in that order, with the metadata separator", () => {
  expect(mount({ activityName: "Hiking", collections: ["Alps", "Multi-day"] }).line).toBe(
    "From “Tour du Mont Blanc” · Hiking · Alps, Multi-day",
  );
});

test("leaves out the part that does not exist, and no separator stands for it", () => {
  expect(mount({ activityName: "Hiking" }).line).toBe("From “Tour du Mont Blanc” · Hiking");
  cleanup();

  expect(mount({ collections: ["Alps"] }).line).toBe("From “Tour du Mont Blanc” · Alps");
});

test("draws the activity's badge at the line's size for a slug, and none for a null one", () => {
  const withSlug = mount({ activityName: "Hiking", activitySlug: "hiking-and-trail" });
  expect(withSlug.badge?.getAttribute("data-activity")).toBe("hiking-and-trail");
  expect(withSlug.badge?.getAttribute("data-size")).toBe("1rem");
  cleanup();

  // A name with no slug is still written: the badge is the slug's alone.
  const without = mount({ activityName: "Hiking" });
  expect(without.badge).toBeNull();
  expect(without.line).toBe("From “Tour du Mont Blanc” · Hiking");
});
