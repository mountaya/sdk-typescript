---
"@mountaya/elements": patch
---

`MountayaMap.fitBounds` refuses a box that is not four finite numbers in canonical form, such as one
with an edge that is no number, with a `MountayaElementsError` that names the call and quotes the
box, and moves nothing. It used to throw the renderer's own error. `MapClient.fitBounds` moves
nothing for one and `MapClient.cameraForBounds` answers null. SPEC `map.camera.fit-options`.
