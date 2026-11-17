# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
package follows [semantic versioning](https://semver.org/spec/v2.0.0.html).

The package version and the contract version are two different numbers. This file records
the first; `SCHEMA_VERSION` records the contract tag a release was generated from, and a
contract change reaches this file only when it changes something a caller can see.

The `@mountaya/*` packages are ONE release train. Each pins its siblings as an
EXACT peer rather than a range, so a version published on its own names siblings that do not
exist and fails at a consumer's install. They are versioned and published together: install
every `@mountaya/*` package at one version.

## [Unreleased]

## [0.1.0]

Initial public release: the package root, and the entry points `./browser`, `./events`.

The root verifies a webhook delivery: `constructWebhookEvent` checks its signature and timestamp,
answers the event as a `WebhookEvent` narrowed by its type, and refuses a delivery it cannot trust
with a `MountayaWebhookSignatureError` naming the reason. A secret that does not start with
`whsk_`, the prefix of every endpoint's signing secret, is a `MountayaConfigurationError`.
`./browser` publishes `WebhookEvent` and the error, and leaves out the verification, which takes
an endpoint's signing secret.
