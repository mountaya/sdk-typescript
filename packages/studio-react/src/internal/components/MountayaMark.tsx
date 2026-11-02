import type { ReactNode } from "react";

/**
 * The mark's own proportions, from the artwork's viewBox.
 *
 * A caller states a HEIGHT (that is what a lockup lines a mark up against), and the width
 * follows from this rather than from `width: auto`. An SVG sized on one axis alone is laid out
 * at its intrinsic size by some engines and at zero by others while the sheet is still arriving,
 * and either way the row beside it reflows once the artwork resolves.
 */
const ASPECT = 314 / 378;

/**
 * MountayaMarkProps size the mark. `size` is its HEIGHT in pixels; the width follows the
 * artwork's own aspect.
 */
interface MountayaMarkProps {
  readonly size: number;
}

/**
 * MountayaMark is the Mountaya brand artwork, inlined.
 *
 * Inlined rather than fetched, because a published package cannot assume an asset pipeline: a
 * consumer's bundler may or may not turn an `.svg` import into a URL, and a mark that resolves
 * to a broken image in half the toolchains is worse than no default at all. It is 2.4 KB of
 * markup and it is the only picture this package ships.
 *
 * NOT through the `Glyph` seam, and the line is the one `boundary.test.ts` draws: a `<Glyph>`
 * names a ROLE from the closed `UI_GLYPHS` vocabulary, so a host swapping in their own icon set
 * swaps every one of them. This is brand artwork (the thing a host replaces by setting
 * `appearance.header`, not by supplying an icon table), so it is a component rather than a role.
 *
 * Decorative: the wordmark beside it carries the name, so it is hidden from assistive technology
 * and says nothing.
 *
 * The gradient and filter ids are NAMESPACED. SVG references resolve against the whole document,
 * so two studios on one page with the artwork's original `paint0_linear_627_22634` would each
 * paint through whichever block the first one rendered: identical here, and a trap the moment
 * the artwork is revised.
 */
export const MountayaMark = ({ size }: MountayaMarkProps): ReactNode => (
  <svg
    aria-hidden
    fill="none"
    height={size}
    viewBox="0 0 314 378"
    width={size * ASPECT}
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      d="M157 0C243.709 0 314 70.2913 314 157C314 191.062 303.968 218.192 286.21 244.157L157.5 113L28.2529 244.703C10.2556 218.53 0 191.177 0 157C0 70.2913 70.2913 0 157 0Z"
      fill="url(#mtya-brand-dome)"
    />
    <ellipse cx="157" cy="149.5" fill="url(#mtya-brand-sheen)" opacity="0.35" rx="137" ry="125.5" />
    <path
      d="M159.104 114.635L286.214 244.151C258.768 284.286 212.862 321.638 157 377.5C154.021 374.521 151.068 371.595 148.145 368.716C139.365 356.87 130 336.08 130 303.5C130 255 187 236.5 187 184.5C187 144.83 169.32 125.098 159.104 114.635Z"
      fill="url(#mtya-brand-ridge)"
    />
    <g filter="url(#mtya-brand-glow-wide)" opacity="0.34">
      <ellipse
        cx="61.007"
        cy="86.8158"
        fill="white"
        rx="17.1588"
        ry="25.7382"
        transform="rotate(34 61.007 86.8158)"
      />
    </g>
    <g filter="url(#mtya-brand-glow-core)">
      <ellipse
        cx="61.0069"
        cy="86.8165"
        fill="white"
        rx="6"
        ry="9"
        transform="rotate(34 61.0069 86.8165)"
      />
    </g>
    <defs>
      <filter
        colorInterpolationFilters="sRGB"
        filterUnits="userSpaceOnUse"
        height="95.0037"
        id="mtya-brand-glow-wide"
        width="88.6727"
        x="16.6705"
        y="39.3141"
      >
        <feFlood floodOpacity="0" result="BackgroundImageFix" />
        <feBlend in="SourceGraphic" in2="BackgroundImageFix" mode="normal" result="shape" />
        <feGaussianBlur result="effect1_foregroundBlur" stdDeviation="12.05" />
      </filter>
      <filter
        colorInterpolationFilters="sRGB"
        filterUnits="userSpaceOnUse"
        height="32.7652"
        id="mtya-brand-glow-core"
        width="30.5523"
        x="45.7307"
        y="70.4338"
      >
        <feFlood floodOpacity="0" result="BackgroundImageFix" />
        <feBlend in="SourceGraphic" in2="BackgroundImageFix" mode="normal" result="shape" />
        <feGaussianBlur result="effect1_foregroundBlur" stdDeviation="4.1" />
      </filter>
      <linearGradient
        gradientUnits="userSpaceOnUse"
        id="mtya-brand-dome"
        x1="157"
        x2="157"
        y1="284"
        y2="-35.5"
      >
        <stop stopColor="#EBFAFF" />
        <stop offset="1" stopColor="#0049E5" />
      </linearGradient>
      <linearGradient
        gradientUnits="userSpaceOnUse"
        id="mtya-brand-sheen"
        x1="44"
        x2="220"
        y1="103.5"
        y2="150"
      >
        <stop stopColor="white" />
        <stop offset="1" stopColor="white" stopOpacity="0" />
      </linearGradient>
      <linearGradient
        gradientUnits="userSpaceOnUse"
        id="mtya-brand-ridge"
        x1="232"
        x2="162"
        y1="193"
        y2="410"
      >
        <stop stopColor="#003EFF" />
        <stop offset="1" stopColor="#7BB7FF" />
      </linearGradient>
    </defs>
  </svg>
);
