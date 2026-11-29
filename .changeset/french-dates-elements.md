---
"@mountaya/elements": minor
---

`formatDate` and `formatDateRange` of `@mountaya/elements/i18n` write a date, or a range of two,
through the bounded formatter cache of `@mountaya/elements/profile` in the language's typography.
In French, the first of a month beside a month written as a word is "1er" ("1er janv. 2027",
"vendredi 1er janvier 2027"), while a date in digits keeps its number ("01/01/2027", and "1/01/27"
in Belgian French), the spaces inside a date are no-break spaces so it never breaks across two
lines, and a range's ends
are always separated by a spaced dash ("1er – 31 déc.", where `Intl.DateTimeFormat` writes
"1–31 déc."). Every other language reads exactly as `Intl.DateTimeFormat` writes it. Both answer
`null` for a value that names no instant or a time zone the runtime does not hold. `dateTimeFormat`
is unchanged.
