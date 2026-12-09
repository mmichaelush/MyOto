# CKAN response integrity and source evidence

This is a runtime response contract, not an assertion that a dataset covers a
particular year, that its keys are unique, or that it can be republished.
See [#12](https://github.com/mmichaelush/MyOto/issues/12) for the open audit.

## Runtime rules

- Every DataStore response must name the exact resource requested and return
  scalar records matching the requested filters. The restriction applies to
  ordinary and authoritative searches. The VIN feature remains off by default.
- Validate page shape, numeric ranges, and the exact total if supplied, without
  treating an estimated total as an exact one. A missing total is not zero.
- When a CKAN row ID is available, it must be a safe nonnegative integer or a
  decimal representation of one. The IDs seen under the requested ascending
  order must strictly increase. For records with no ID, compare canonical
  record content across page boundaries. Identical data with separate valid
  IDs is not a duplicate. Reject a whole inconsistent page and keep only
  validated earlier pages, marked partial instead of cached or called complete.
- Each vehicle report shares a 15-second clock across its source requests,
  queue, retry delay, pagination, and enrichments. Individual requests still
  have the shorter request ceiling. Validated progress remains available,
  and the remaining source replies visibly report timeout rather than being
  represented as a successful empty result. The caller's own cancellation
  stays distinct from the report deadline. Cached validated results may be
  reused without making provider requests; concurrent reports do not share
  a pending flight across their separate budgets.

## Evidence checkpoint (2026-12-08)

Canonical source ID/unique package membership independently verified after
the exact-membership guard for 17 of the 30 registered resources:
`private_cars_1`, `history_1`, `history_2`, `personalImport`, `heavy`,
`twoWheeled`, `publicTransport`, `frozen_with_model`, `frozen_no_model`,
`modelDetails`, `recall`, `cme`, `importers`, `filters`, `safetyDiscount`,
`busFleet`, and `anchors`.

Fresh minimal zero-row schema evidence independently recorded for 16:
`personalImport`, `heavy`, `twoWheeled`, `offRoad_1`, `offRoad_2`,
`frozen_with_model`, `frozen_no_model`, `modelDetails`, `modelCounts`,
`recall`, `cme`, `importers`, `filters`, `safetyDiscount`, `busFleet`, and
`disabledPermit`.

The scopes differ: for example, a schema response can confirm the literal
`MISPAR RECHEV` key but cannot establish package membership. Source three-state
evidence is verified, attempted but unresolved, or not fresh-verified. The
latest source round stopped on an environment interruption. Do not turn a
missing result into an official denial, replace it with historical evidence, or
retry it as part of this code change. Historical 30-source metadata and
24-source exact-key operability checks are relevant but not evidence of
current key cardinality or population coverage. No record requests or counts
were added for this change.
