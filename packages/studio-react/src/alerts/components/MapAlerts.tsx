import { Alert, Box } from "@mantine/core";
import { useCallback } from "react";

import { cx, type ElementStyle, useMountayaScopedStrings } from "@mountaya/elements-react";

import { useStudioDispatchUnsafe } from "../../headless/hooks/useStudioDispatchUnsafe.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["alerts"] as const;

/**
 * The sections of the elements' words this surface reads. None holds a formatter, so the scoped
 * read is one object across the renders of a host that restates a formatter on the elements'
 * provider, where the whole bundle is another at each.
 */
const ELEMENT_SECTIONS = ["controls"] as const;

/**
 * levelChrome maps each severity to the colour and the glyph role it wears.
 *
 * The glyph names are roles rather than shapes, so a licensee supplying their own set gets their
 * own severity marks and a consumer supplying none gets the bundled ones. The colours are Mantine
 * palette names, which a consumer's theme resolves: an alert says "this is a warning", and which
 * orange that is belongs to them.
 *
 * A `Map` rather than an object literal keeps the lookup off the render path.
 */
const levelChrome = new Map<
  "error" | "info" | "warning",
  { color: "blue" | "orange" | "red"; glyph: "error" | "info" | "warning" }
>([
  ["info", { color: "blue", glyph: "info" }],
  ["warning", { color: "orange", glyph: "warning" }],
  ["error", { color: "red", glyph: "error" }],
]);

/** The neutral chrome for a level outside the three, which the store's own type refuses. */
const infoChrome = { color: "blue", glyph: "info" } as const;

/**
 * MapAlertsProps are the props of {@link MapAlerts}: a class name for the banner, and a style
 * that overrides where it sits over the map.
 */
interface MapAlertsProps {
  readonly className?: string | undefined;
  /**
   * Overrides the banner's placement.
   *
   * `.mtya-map-alert` anchors it bottom-centre and lifts it past the elevation panel while an
   * itinerary is open, which is where the studio's own layout wants it. A host whose map fills a
   * different box, or who mounts no elevation panel, positions it here or restyles that rule.
   */
  readonly style?: ElementStyle | undefined;
}

/**
 * MapAlerts is the studio's transient alert surface: one banner over the map, at the severity the
 * thing that raised it declared.
 *
 * There is only ever one. A map is a single object of attention and a stack of banners over it
 * competes with the thing they describe, so the store holds one alert, and a second replaces the
 * first rather than queueing behind it.
 *
 * **It renders nothing at all when no alert is showing**, which is what lets a host mount it
 * unconditionally beside the map rather than gating it.
 *
 * What it SAYS arrives one of two ways, because the two raisers are not alike. The studio's own
 * handlers classify: they have a `StudioAlertCode` and no language, because `@mountaya/studio`
 * renders nothing and translates nothing, so the code is resolved here, through the same
 * strings seam every other word on this surface comes from. An agent, or a host raising its own
 * notice, has prose it already localized and no code it could name, so the message is taken
 * verbatim. A code WINS over a message when both are present: the code is the half this surface
 * can say in the reader's language, and the message beside it is whatever the raiser had.
 *
 * Closing dispatches `studio.alert.dismiss` rather than writing the store, so a click and an agent
 * take the same path, and the auto-dismiss timer that tool owns is cancelled exactly once. A
 * component that cleared the store directly would leave that timer to fire over the next alert.
 */
export const MapAlerts = ({ className, style }: MapAlertsProps) => {
  const { dispatch } = useStudioDispatchUnsafe();
  const { controls } = useMountayaScopedStrings(ELEMENT_SECTIONS);
  const words = useStudioScopedStrings(SECTIONS);

  const alert = useUiStore((state) => state.mapAlert);
  const hasItinerary = useUiStore((state) => state.activeItinerary !== null);

  const onClose = useCallback(() => {
    void dispatch("studio.alert.dismiss", {});
  }, [dispatch]);

  if (!alert) {
    return null;
  }

  const sentence = alert.code === undefined ? alert.message : words.alerts[alert.code];

  // An alert carrying neither a code nor a message has nothing to say, and a banner with an
  // empty body is worse than no banner: the reader sees that something happened and cannot
  // find out what. The store's schema allows the shape; this is where it is refused.
  if (sentence === undefined) {
    return null;
  }

  const { color, glyph } = levelChrome.get(alert.level) ?? infoChrome;

  return (
    <Box
      className={cx("mtya-map-alert", className)}
      data-raised={hasItinerary ? "true" : undefined}
      style={style}
    >
      <Alert
        closeButtonLabel={controls.close}
        color={color}
        icon={<Glyph name={glyph} size={iconSizes.md} />}
        onClose={onClose}
        withCloseButton
      >
        {sentence}
      </Alert>
    </Box>
  );
};
