---
"@mountaya/client": minor
---

Contract v0.10.0. The admin unit's `OrganizationSubscription` carries `ended_at` and
`end_reason`, a `SubscriptionEndReason` (`requested`, `payment-failed` or `payment-disputed`):
when and why the subscription ended, both null while it has not. A subscription whose payments
still fail after every retry now ends `payment-failed`, with a final invoice for the requests made
since the last one, and ends before its `current_period_end_at`. Both are required, so code that
builds an `OrganizationSubscription` itself names them.
