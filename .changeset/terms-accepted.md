---
"@mountaya/client": minor
---

Contract v0.10.0. The admin unit's `OrganizationCreateParams` requires `terms_accepted`, a boolean
that must be `true`: the user the session token names accepts the Terms of Service on the new
organization's behalf and confirms that it acts for business purposes, and Mountaya keeps a dated
record of it. `organizations.postOrganization({ body })` takes it from its caller, so pass `true`
only once that user has accepted; `false` is a `400` and makes nothing. The docs of
`WebhookEventActorType` and of the events listing's `actor_type` and `actor_user_id` say that a
change Mountaya's support makes as a person, at their request, reads as that person's.
