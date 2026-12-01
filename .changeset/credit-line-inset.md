---
"@mountaya/elements-react": patch
"@mountaya/studio-react": patch
---

The map's credit line stands as far from the map's edges as the controls do, `--mtya-edge-inset`, in
the button it is on a narrow map and in the line it is on a wide one, so its end is in line with
theirs. It stood 10 pixels away as a button and against the corner as a line. A provider's own
`--mtya-edge-inset` moves both.
