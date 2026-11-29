---
"@mountaya/studio-react": patch
---

The calendar of a studio date field reads each day out as the host's
`StudioFormatters.formatDateTime` writes a long date: "November 1, 2026" in English, "1er novembre
2026" in French, where it read "1 November 2026" and "1 novembre 2026". Every instant a studio
surface shows comes through the studio's formatters, so a French reader reads "1er" there too.
