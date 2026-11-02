import { SegmentedControl, type SegmentedControlProps } from "@mantine/core";

/**
 * StudioSegmentedControlProps mirror Mantine's SegmentedControlProps with `size`
 * removed: the studio form size is owned by this primitive, not the call site, so
 * a panel cannot pass a deviating size and the height parity with the form's other
 * inputs is guaranteed.
 */
type StudioSegmentedControlProps = Omit<SegmentedControlProps, "size">;

/**
 * StudioSegmentedControl is the SegmentedControl every studio form panel uses (the
 * visibility, route-type, segment-mode and zone controls among them) so each segmented
 * control sits at the same compact height as the Select/TextInput/Textarea fields beside
 * it. The theme's SegmentedControl default is already the compact `xs` tier the studio form
 * runs at, so this primitive adds no size of its own: it exists to FORBID a deviating size
 * (the Omit above), so the height parity is guaranteed by construction rather than by
 * convention. Every other prop forwards through unchanged, so it is a drop-in for the raw
 * control.
 */
export const StudioSegmentedControl = (props: StudioSegmentedControlProps) => (
  <SegmentedControl {...props} />
);
