---
"@mountaya/elements-react": patch
---

The point readout of `MapView` and the time readout of `LayersPanel` write their moment through
`formatDate` of `@mountaya/elements/i18n`, so a French reader reads "sam. 1er nov., 09:13" where
they read "sam. 1 nov., 09:13", and the moment never breaks across two lines. English reads as
before.
