# Security policy

## Reporting a vulnerability

Email **security@mountaya.com** with what you found, how to reproduce it, and what an
attacker gets out of it. Please do not open a public issue for a security report: an
issue is a disclosure, and it is one before anyone has had a chance to fix the thing it
describes.

You will get an acknowledgement that a human has read it. If the report holds, you will
also get the fix version once there is one, and credit in the release notes unless you
would rather not have it.

## What is in scope

This repository holds the `@mountaya/*` TypeScript packages. Say which one your report is
about if you know; if you do not, say what you were doing and it will be routed.

- **`@mountaya/client`**: the transport. In scope: anything that mishandles a credential,
  leaks one into a URL, a log line or a thrown error, sends one to an origin it was not
  scoped to, or decodes a response in a way a hostile server could exploit.
- **`@mountaya/client-react`**: the bindings over it. In scope: a credential reaching a
  rendered tree or a cache key, and a session token that outlives the subtree that minted it.
- **`@mountaya/elements`**: the renderer and the shared maths. In scope: a flaw in what is
  drawn or in how host-supplied geometry, styles or tile URLs are handled.
- **`@mountaya/elements-react`**: the React element layer. In scope: rendering
  host-supplied strings or handlers in a way that lets one page's content act on another's.
- **`@mountaya/studio`**: the studio's rules, contracts and stores. In scope: a tool
  contract that accepts an input it should refuse, a capability gate that lets an action
  through for a viewer who was not entitled to it, and a seam whose default implementation
  discloses more than the host asked it to.
- **`@mountaya/studio-react`**: the assembled studio. In scope: a host-supplied string,
  URL or handler reaching a rendered surface unescaped, and studio state belonging to one
  viewer becoming readable by another.

Also in scope in every case: a dependency one of these packages installs, where the
vulnerability is reachable through code here.

Out of scope for this repository, but very much wanted at the same address: a flaw in the
Mountaya API itself, or in the contract it publishes at
[`mountayaapp/schemas`](https://entire.com/et/mountaya/schemas). Those are fixed where they
live, and a fix applied here would be overwritten on the next release.

## Which versions get fixes

The most recent published minor receives security fixes. Older minors do not, so an upgrade
is the fix. The packages are released together at one version, so that upgrade moves
all of them at once and stays a small, readable step rather than a leap.

## Handling your report

We aim to confirm a report within a few working days and to ship a fix, or a concrete plan
with a date, within a few weeks of confirming it. A fix ships as a patch release on the
current minor, and the advisory names the versions affected rather than only the one that
fixes it.
