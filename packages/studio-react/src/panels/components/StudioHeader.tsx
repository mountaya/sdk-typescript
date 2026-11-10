import { Group, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";

import { useStudioViewer } from "../../headless/hooks/useStudioViewer.js";
import { useStudioViewerEntitlement } from "../../headless/hooks/useStudioViewerEntitlement.js";
import { useStudioHeader } from "../../headless/providers/studio.js";
import { MountayaMark } from "../../internal/components/MountayaMark.js";
import { isStudioHeaderBrand } from "../rules/studioHeader.js";

/**
 * The default lockup's three constants, and they are CONSTANTS rather than copy keys.
 *
 * "Mountaya" is a proper noun, so no bundle would ever carry a second spelling of it. "Map
 * Studio" reads the same in every language this package ships (it is identical in the English
 * and the French bundles), so a key would buy one translation that is already the same word.
 *
 * The reason they are here rather than in `studioStrings` is the entitlement below. A copy key
 * is overridable through `i18n.studioStrings` by ANY consumer, with no gate on it at all, so a
 * header whose words came from the bundle would make `white-label` decorative: a host refused the
 * override could rename the wordmark and get the same result through the back door.
 *
 * It also means this surface says nothing that has to be translated, which is why it takes no
 * `strings` prop and appears in no `SECTIONS` tuple.
 */
const BASELINE = "Map Studio";
const TITLE = "Mountaya";

/** The mark's height in the lockup. */
const MARK_SIZE = 36;

/**
 * StudioLockup is the one stack both the default and a composed override render through.
 *
 * One treatment, two callers, which is the whole reason {@link StudioHeaderBrand} is a shape
 * rather than a node: a host supplying a name and a logo gets the rhythm this package drew, and
 * the day the studio's chrome moves it moves for them too.
 */
const StudioLockup = ({
  baseline,
  icon,
  title,
}: {
  readonly baseline: string | undefined;
  readonly icon: ReactNode;
  readonly title: string;
}): ReactNode => (
  <Group align="center" className="mtya-studio-header" gap="sm">
    {icon}
    <Stack className="mtya-studio-header-column" gap={0}>
      <Text className="mtya-studio-header-title" fw={700} lh={1.1}>
        {title}
      </Text>
      {baseline === undefined ? null : (
        <Text c="dimmed" lh={1.1} size="xs">
          {baseline}
        </Text>
      )}
    </Stack>
  </Group>
);

/**
 * StudioHeader is the brand lockup a studio's own chrome carries, and the place a host replaces
 * it through.
 *
 * A component a host PLACES rather than a prop on `<MountayaStudio>`, because this package does
 * not own the panel it sits in: where the lockup belongs (above a list, beside a rail, in a
 * drawer) is a layout decision, and the studio has no element there to hang it off. So the host
 * places it and configures it through `appearance.header`, which is the same split
 * `i18n.languageMark` has.
 *
 * What it renders, from `appearance.header` and the viewer's `white-label` entitlement:
 *
 * | `appearance.header` | `white-label` | renders                                         |
 * | ------------------- | ------------ | ----------------------------------------------- |
 * | `undefined`         | either       | the Mountaya mark, "Mountaya", "Map Studio"     |
 * | a node or a brand   | yes          | the override                                    |
 * | a node or a brand   | no           | the Mountaya default (the override is refused)  |
 * | `null`              | yes          | nothing                                         |
 * | `null`              | no           | the Mountaya default                            |
 *
 * The gate is the SAME entitlement that takes the Mountaya mark off the video preview and the
 * frames the recorder composites, and it is read here rather than resolved by the host for the
 * reason `PreviewWatermark`'s is: the promise is "a white-label studio carries no Mountaya
 * mark", and a second mount that forgot to ask would break it in silence.
 *
 * Read LIVE, through `useStudioViewer` rather than through `useStudioEntitlement`. That hook
 * throws where no studio is mounted above it, which is a correct answer for a verb an agreement
 * gates and the wrong one here: a header placed outside a studio must still draw its own name.
 * There, and in a studio given no `viewer`, it reads the inert viewer, which holds no
 * entitlement, so it keeps the default, as a viewer whose agreement does not cover
 * white-labelling should see.
 *
 * It takes no props, not even `className`. There is no positioning problem here for a hatch to
 * solve (a host that needs this somewhere particular wraps it in their own box), and
 * `apiShape.test.tsx` keeps that list closed for the reason it records.
 */
export const StudioHeader = (): ReactNode => {
  const header = useStudioHeader();
  const whiteLabel = useStudioViewerEntitlement(useStudioViewer(), "white-label");

  if (header !== undefined && whiteLabel) {
    if (isStudioHeaderBrand(header)) {
      return <StudioLockup baseline={header.baseline} icon={header.icon} title={header.title} />;
    }

    // A node override owns its own treatment completely, the same way a node `title` does on
    // `SidenavContentHeader`: a host who brought markup brought the type and the spacing with
    // it, and wrapping it in this package's row would fight both. `null` lands here too, and
    // renders nothing, which is what `null` on this seam means.
    return header;
  }

  return (
    <StudioLockup baseline={BASELINE} icon={<MountayaMark size={MARK_SIZE} />} title={TITLE} />
  );
};
