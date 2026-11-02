import type { ElementStyle } from "../../rules/elementStyle.js";

/** The props of {@link CompassRose}. */
export interface CompassRoseProps {
  /** The rose's width and height in CSS pixels: the rose is square, so one dimension sizes it. */
  readonly size: number;
  readonly className?: string | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * CompassRose is the compass disc every orientation affordance draws: a disc that paints
 * the control surface so it blends into the button it sits in, an orange north needle, and
 * two scheme-aware grey glyphs (the "N" and the south needle) that lighten on a dark
 * surface so the rose reads on both.
 *
 * Drawn rather than glyphed, and that is why it is not one of the provider's glyphs: the north
 * needle has to be a known shape at a known angle for the bearing rotation to mean
 * anything, and an icon set's compass would point wherever its designer chose.
 *
 * Static. The bearing rotation is applied by the wrapping element, so this never re-renders
 * on a camera move, which matters, because a camera move fires continuously through a pan.
 * That is also why `style` here is safe to hand a caller: the transform that turns the rose
 * is on the span outside it, so nothing a caller writes can collide with the bearing.
 *
 * The two neutral fills come from CSS rather than from `fill` attributes because they are
 * scheme-dependent, and a scheme-dependent colour is not expressible as an SVG presentation
 * attribute.
 */
export const CompassRose = ({ size, className, style }: CompassRoseProps) => (
  <svg
    aria-hidden="true"
    className={className}
    fill="none"
    height={size}
    style={style}
    viewBox="0 0 32 32"
    width={size}
    xmlns="http://www.w3.org/2000/svg"
  >
    <rect className="mtya-compass-disc" height="32" rx="16" width="32" />
    <path
      d="M16.1836 6.86652C16.0678 6.82224 15.9317 6.82224 15.816 6.86652C15.7135 6.90571 15.6606 6.97472 15.6354 7.00987C15.6079 7.04818 15.5798 7.09738 15.5515 7.14673L13.5456 10.6523C13.5141 10.7075 13.4835 10.7609 13.4639 10.8052C13.447 10.8435 13.4127 10.9262 13.4494 11.0151C13.4899 11.1132 13.5902 11.19 13.7182 11.2209C13.8343 11.2489 13.9421 11.2226 13.9921 11.2096C14.0499 11.1945 14.1195 11.171 14.1915 11.1467L15.9998 10.5369L17.8081 11.1467C17.88 11.171 17.9497 11.1945 18.0075 11.2096C18.0574 11.2226 18.1653 11.2489 18.2813 11.2209C18.4093 11.19 18.5097 11.1132 18.5501 11.0151C18.5868 10.9262 18.5525 10.8435 18.5356 10.8052C18.5161 10.7609 18.4855 10.7075 18.4539 10.6523L16.448 7.14674C16.4198 7.09738 16.3916 7.04819 16.3642 7.00987C16.3389 6.97472 16.286 6.90571 16.1836 6.86652Z"
      fill="#E9501E"
    />
    <path
      className="mtya-compass-letter"
      d="M13.6045 13.4333H14.844L17.2117 16.8771H17.2276V13.4333H18.3956V18.5667H17.1482L14.7884 15.1301H14.7725V18.5667H13.6045V13.4333Z"
    />
    <path
      className="mtya-compass-south"
      d="M16.1836 25.1335C16.0678 25.1778 15.9317 25.1778 15.816 25.1335C15.7135 25.0943 15.6606 25.0253 15.6354 24.9901C15.6079 24.9518 15.5798 24.9026 15.5515 24.8533L13.5456 21.3477C13.5141 21.2925 13.4835 21.2391 13.4639 21.1948C13.447 21.1565 13.4127 21.0738 13.4494 20.9849C13.4899 20.8868 13.5902 20.81 13.7182 20.7791C13.8343 20.7511 13.9421 20.7774 13.9921 20.7904C14.0499 20.8055 14.1195 20.829 14.1915 20.8533L15.9998 21.4631L17.8081 20.8533C17.88 20.829 17.9497 20.8055 18.0075 20.7904C18.0574 20.7774 18.1653 20.7511 18.2813 20.7791C18.4093 20.81 18.5097 20.8868 18.5501 20.9849C18.5868 21.0738 18.5525 21.1565 18.5356 21.1948C18.5161 21.2391 18.4855 21.2925 18.4539 21.3477L16.448 24.8533C16.4198 24.9026 16.3916 24.9518 16.3642 24.9901C16.3389 25.0253 16.286 25.0943 16.1836 25.1335Z"
    />
  </svg>
);
