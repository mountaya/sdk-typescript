---
"@mountaya/client": patch
---

The billing docs describe the calendar-month billing period. Every organization's billing period
is now the calendar month in UTC, from the 1st to its last day, so a spent monthly allowance
renews on the 1st. The doc comments of `OrganizationSubscriptionSummary`,
`OrganizationBillingProvisionParams`, `BillingUnitKind` and `SubscriptionStatus`, of the billing
invoices and payment-method calls, and of the `Retry-After` header now say so. No type, method or
behaviour of the client changes.
