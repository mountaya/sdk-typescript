---
"@mountaya/elements": patch
"@mountaya/elements-react": patch
"@mountaya/studio-react": patch
---

A map draws its tiles on the development server of Vite 8, which asked for the tile worker at an
address nothing answers, so an application there removes the `optimizeDeps` or `setWorkerUrl` line it
wrote for that. So does a map of the published files served from a CDN.
