# Statistics delivery backlog

Use [master plan §14](master-plan.md), the [research and comparator evidence in #20](research/statistics-product.md), and [current source coverage](source-coverage.md). Feature numbers and scenario numbers below refer to #20. That report remains the reference for competitor observations, test fixtures and benchmark citations. This backlog maps them to work and defines release gates.

## Implemented in #22

The fleet view presents the Ministry of Transport source, version timestamp, capture date, private/commercial catalog population and manufacturing-year span. The table uses the source denominator for each visible group. The CSV preserves the visible group and denominator and attaches the same source, version, capture, population, years and coverage. The static default displays the same definition. Partial coverage outside the catalog remains unknown. There is no linkage to year-end CBS stock, licensing exposure, or any private observation.

## Metric scope and release gates

| Master-plan metric                        | Next work and evidence required                                                                                                                                       | State                                            |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Active, inactive and cancelled stock      | Show included totals and active share in fleet now. Classify cancellation separately only when the status-specific populations can be defined and de-duplicated.      | Fleet slice delivered; status split pending      |
| New registrations                         | Preserve closed-month definitions and unknown-model data. Compare like months only when both inputs are complete.                                                     | Existing; refine period and export               |
| Additions and withdrawals                 | Count matched official movements or adjacent stable snapshots. Distinguish absent keys from confirmed changes.                                                        | Await approved comparable snapshots              |
| Cohort survival                           | Fix entry cohort and baseline denominator. Separate confirmed exits, unknown identities and censoring.                                                                | Await durable snapshots                          |
| Fleet age                                 | Define age from manufacturing year or road-entry date, retain the unknown share, and publish mean, median and deciles against the same stock definition.              | Build on aligned stock                           |
| Make and model shares                     | Add active-stock shares only for an explicitly selected snapshot and group denominator. Keep new-registration shares separate.                                        | Fleet counts available; shares pending           |
| Fuel and powertrain                       | Use known-source categories; distinguish hybrid and plug-in only where the source supports it. Show unidentified fuel separately.                                     | Await consistent field mapping                   |
| Country of manufacture                    | Count explicit source country by eligible type and make; show unknown independently of vehicle brand.                                                                 | Verify direct fields and joins                   |
| Current ownership                         | Publish current-source categories with eligible and observed denominators.                                                                                            | Verify point-in-time schema                      |
| Ownership transitions and hands           | Count events and affected vehicles separately at quarter precision. Establish distinction from ownership counts.                                                      | Await observation quality                        |
| Former taxis and public vehicles          | Require stable verified identity across dated classification observations.                                                                                            | Await approved linking evidence                  |
| Personal imports                          | Report source counts by eligible make, year and import category.                                                                                                      | Existing separate catalog; refine coverage       |
| Colors and tire sizes                     | Use exact model-year variant and relevant observed sample. Keep replacement/tire suitability out of distributions.                                                    | Tire catalog exists; validate color coverage     |
| Drivetrain, transmission and displacement | Attribute to verified variants, with unmatched and missing fields visible.                                                                                            | Existing specifications; aggregate after join QA |
| Safety and emissions                      | Show counts over known fields with an overall eligible denominator. Keep absent fields from implying absent equipment.                                                | Await verified source joins                      |
| Regional electric stock                   | Preserve geographic source counts and ownership labels; add proportion only with matching all-vehicle denominator.                                                    | Counts exist; share pending                      |
| Open recalls                              | Preserve eligible vehicles, verified match and unavailable state. Keep individual open recalls distinct from campaigns.                                               | Existing lookup; rate awaits population          |
| Tests and licensing validity              | Use dated reference point and distinguish source availability from an unknown event date.                                                                             | Verify explicit population and timing            |
| Cumulative odometer                       | Use verified dated readings, observation span and observed/eligible cohort. Report percentiles only above the evidence threshold.                                     | Await validated archives                         |
| Annualized kilometers                     | Require same-identity, dated reading pairs and appropriate observation intervals. Mark annualized values distinctly from calendar-year measurements.                  | Await validated pairs                            |
| Odometer anomalies                        | Show observed changes and reconciliation status; no fraud inference.                                                                                                  | Diagnostic only; expand after coverage           |
| Fees                                      | Align rate vintage, category, weight and alternate terms. Keep official rates distinct from estimates.                                                                | Existing tools; refine attribution               |
| Engine changes                            | Separate serial observations, register changes and documentary replacements. Count affected vehicles and events using matched or exposure denominators as applicable. | Await durable baseline and release review        |
| Structural changes                        | Report explicit change flags and known precision. Estimate timing or count only from sufficient dated observations.                                                   | Await allowed observations                       |
| Data coverage and QA                      | Attach source version, period, population, known and eligible N, missingness and drift to released views. Validate static and export equivalence.                     | Initial fleet provenance delivered               |

Use CBS publications only as dated comparisons with matched coverage and definitions. Keep raw counts beside rates. For proposed derived statistics, validate small-cell disclosure across totals, filters and exports, apply the plan's minimum cell and sample gates, and document residual uncertainty before publication. History and longitudinal work depend on #10, #11, #12 and #13 as appropriate.

## Product features from the comparator study

| Feature IDs           | Allocation                                                                                                                                                                                                            |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01, 03–06, 24, 35–37  | Lookup and disclosure. Preserve current search, identity handling, no-account access and indexing rules. Refine unknown-source states and add a private-data-free sample. Hold VIN-first expansion pending authority. |
| 02, 26–30, 41         | Model discovery and comparison. Keep existing model/year/category and comparison controls. Link verified model and engine keys across views.                                                                          |
| 07, 17, 18, 33, 34    | Purchase context. Improve fee and guide navigation using official or user-entered values. Defer market import, listing browse and transaction workflows.                                                              |
| 08–10, 12, 16, 25     | Dated observations. Preserve ownership precision, evaluate multi-reading history and versioned aggregates after qualification. Defer historical listings without a qualified source.                                  |
| 11, 13–15, 39         | Odometer and signals. Keep current reading and describe inconsistent observations. Hold scoring and user incident workflows; percentiles depend on quality and sample coverage.                                       |
| 19, 20, 31, 32        | Recall and safety. Refine match scope and availability. External equipment ratings require exact variant and market evidence.                                                                                         |
| 21–23, 38, 40, 43, 44 | Provenance, RTL, exports and aggregates. Start with #22, extend comparable metadata to registration and EV views while preserving separate denominators.                                                              |
| 42                    | Engine registry research. Apply §14.3 classification, identity comparison, correction checks, exposure contracts and release gates before publication.                                                                |

## Ten scenario gates from the comparator study

| ID  | Delivery or regression gate                                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1   | No-match is shareable, RTL and distinct from unavailable data; rerun with any lookup UX change.                                  |
| 2   | Partial-source states remain scoped to individual sections; test before structured coverage ships to reports.                    |
| 3   | A lower later reading is visible as a comparison result with its evidence; gate any new anomaly UI.                              |
| 4   | Quarter precision survives visualization and export; gate ownership totals on supported semantics.                               |
| 5   | Test verified vehicle match, model campaign and outage independently before recall changes ship.                                 |
| 6   | Test exact variant, fallback join and unknown confidence across comparison and export.                                           |
| 7   | Show the provenance of fees, user-entered estimates and market values separately in purchase context.                            |
| 8   | Fleet and download share the active-plus-inactive denominator. Keep CBS stock and exposure distinct when introducing benchmarks. |
| 9   | Test serial corrections and identity conflicts on synthetic observations before publishing engine-event metrics.                 |
| 10  | Keep external ratings and recalls tied to matching equipment, variant and region.                                                |

Priority remains provenance first, denominator-aligned comparisons second, then navigation and approved longitudinal research. Enable visual or export changes only when mobile, RTL, static fallback and privacy checks applicable to the view pass.
