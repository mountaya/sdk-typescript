---
"@mountaya/client": minor
---

Contract v0.10.0. The admin unit's `SubscriptionDiscount` carries `covers_through`, the last day of
usage, in UTC, a repeating discount covers, and `PromotionCodePreview` carries
`duration_in_months` and `covers_through`, what a code would cover were the subscription opened
now. `covers_through` is required on `SubscriptionDiscount`, so code that builds one itself names it.
A repeating discount's `ends_at` is now the start of the day after `covers_through`.
