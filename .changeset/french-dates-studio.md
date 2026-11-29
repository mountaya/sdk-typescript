---
"@mountaya/studio": patch
---

`createIntlFormatters` writes `StudioFormatters.formatDateTime` through `formatDate` of
`@mountaya/elements/i18n`, so every instant the studio shows a French reader is set in French
typography: the first of a month beside a month written as a word is "1er", a date in digits
keeps its number, and the date never breaks across two lines. English
reads as before. The waypoint table code `buildEmbedTableCode` writes for a cut-off or a custom
field writes its instants with `formatDate` too, imported from `@mountaya/elements/i18n`,
rather than with `Intl.DateTimeFormat`.
