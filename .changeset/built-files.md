---
"@mountaya/client": patch
"@mountaya/client-react": patch
"@mountaya/elements": patch
"@mountaya/elements-react": patch
"@mountaya/studio": patch
"@mountaya/studio-react": patch
---

The published JavaScript is smaller on disk, by a tenth to a third: it carries no doc comments,
which the declarations hold. Every entry point publishes the same names and types, and weighs the
same in a bundle.
