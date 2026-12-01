// What Stylelint is told: the rules of the style sheets, each an error, and the order of a block's
// declarations. Oxfmt lays the sheets out, so no rule here is about layout.

import { PROPERTY_ORDER } from "./scripts/lint/cssOrder.mjs";

export default {
  plugins: ["stylelint-order"],
  // A line is excused by name and with a reason, and an excuse nothing needs is itself a finding.
  reportDescriptionlessDisables: true,
  reportInvalidScopeDisables: true,
  reportNeedlessDisables: true,
  reportUnscopedDisables: true,
  rules: {
    "at-rule-no-unknown": true,
    "block-no-empty": true,
    "custom-property-no-missing-var-function": true,
    "declaration-block-no-duplicate-custom-properties": true,
    "declaration-block-no-duplicate-properties": true,
    "declaration-block-no-shorthand-property-overrides": true,
    "declaration-no-important": true,
    "font-family-no-duplicate-names": true,
    "font-family-no-missing-generic-family-keyword": true,
    "function-linear-gradient-no-nonstandard-direction": true,
    "function-no-unknown": true,
    "keyframe-block-no-duplicate-selectors": true,
    "keyframe-declaration-no-important": true,
    "media-feature-name-no-unknown": true,
    "media-type-no-deprecated": true,
    "named-grid-areas-no-invalid": true,
    // Two selectors of one list hold the same declarations, so neither can undo the other.
    "no-descending-specificity": [true, { ignore: ["selectors-within-list"] }],
    "no-duplicate-at-import-rules": true,
    "no-invalid-position-at-import-rule": true,
    "no-irregular-whitespace": true,
    // A block's own variables come before the declarations that read them.
    "order/order": ["custom-properties", "declarations"],
    "order/properties-order": [PROPERTY_ORDER, { unspecified: "ignore" }],
    "property-no-unknown": true,
    "selector-anb-no-unmatchable": true,
    "selector-pseudo-class-no-unknown": true,
    "selector-pseudo-element-no-unknown": true,
    "selector-type-no-unknown": true,
    "unit-no-unknown": true,
  },
};
