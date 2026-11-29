---
"@mountaya/client": minor
---

Contract v0.10.0. The admin unit's usage report names the SDK behind each figure: `UsageDataPoint`
and `UsageTilePoint` carry `client_name`, a `UsageClientName` (`sdk-typescript`, `sdk-swift`,
`sdk-kotlin`, `sdk-dart` or `unknown`), and `client_version`, the version of that SDK its requests
named in `X-Mountaya-Client`, `"older"` for every version below the ten highest its series recorded
in the window, or `null`. Both are required, so code that builds these points itself names them.
They are reported as the requests sent them and never change what counts. A report carries a figure
only on the days a combination recorded usage.
