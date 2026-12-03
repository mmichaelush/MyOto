# Fleet statistics, engine observations and product opportunities

Research date: 3 December 2026. Scope: [#15](https://github.com/mmichaelush/MyOto/issues/15), [master plan §14](../master-plan.md), and the repository baseline at `cf87469`. This desk review covers public documentation and interface descriptions. It used no vehicle identifiers or accounts and does not verify commercial backend coverage. Existing behavior comes from [architecture](../architecture.md), [source coverage](../source-coverage.md) and [validation](../validation.md).

## Independent benchmarks

| Official source                                                                                                                           | Reference figures                                                                                                                                            | Comparison contract                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [CBS motor vehicles, 2025, release 126/2026](https://www.cbs.gov.il/he/mediarelease/DocLib/2026/126/27_26_126b.pdf), pp. 2–4              | 4,348,275 motor vehicles and 3,789,429 private cars at year end. Additions 419,447, withdrawals 291,582, net +127,865. 216,265 EVs.                          | December 31 stock. Align status, vehicle classes and electric definition before reconciling. Flows require comparable snapshots or matching register events.                                                        |
| [CBS kilometers traveled, 2025, release 330/2026](https://www.cbs.gov.il/he/mediarelease/DocLib/2026/330/27_26_330b.pdf), p. 1 and note 1 | 69.3 billion km across motor vehicles. Private cars averaged 14,700 km. The report's exposure-based fleet figures are 4,370,695 total and 3,804,947 private. | Counts are based on days of valid licensing in the reference period. Never divide a distance sum by year-end stock and call it a CBS-equivalent mean. Use compatible categories, observation interval and exposure. |

The private-car count differs by 15,518 between the two releases. This is a difference of statistical definitions, not evidence of missing cars or a registry correction. Treat CBS as a comparison baseline, not a source of per-vehicle records. Current MyOto fleet counts represent a catalog snapshot, while the registrations view uses aligned closed-month periods and the electric view publishes geographic aggregates from its own source. Keep timestamps and denominators visible whenever views are linked.

## Metric contracts and readiness

| Metric                      | Population / denominator                                                                                           | Numerator or statistic                                                   | Missingness, exposure and next action                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Active fleet stock          | Covered classes in one complete snapshot, counting each eligible vehicle once                                      | Count; shares use class-specific total                                   | Preserve null/unknown class and unmatched joins. Compare to CBS only at matching date and coverage. Refine `/fleet/`.                                          |
| New registrations           | Official closed-month registration population                                                                      | Monthly counts and matched-month YoY                                     | Retain missing month and unknown model as distinct states. Align both sources and both comparison years. Refine `/registrations/`.                             |
| Additions and withdrawals   | Stable comparable coverage across adjacent complete snapshots                                                      | Gross additions, gross withdrawals and net difference                    | Distinguish status changes from keys missing in one extract. Build after #10/#12 obtain evidence.                                                              |
| Cohort survival             | Baseline dated registration cohort with known identity and eligibility                                             | Share still active at 5, 10 or 15 years                                  | Separate confirmed exits from unknown and right-censored vehicles. Requires durable snapshots.                                                                 |
| Age, fuel and ownership mix | Same-date eligible stock; use known-field denominator plus coverage across all eligible vehicles                   | Age median / quartiles; fuel and ownership shares                        | Define age from manufacture or road entry explicitly. Leave HEV/PHEV unclassified where combined. Avoid mixing stock and new registration shares.              |
| Geographic EV share         | Same date, class and geography, with matching all-vehicle denominator                                              | Active EVs divided by all eligible regional vehicles                     | Existing EV counts are useful. Release a share only after a matched denominator arrives; no owner locality inference.                                          |
| Lifetime distance           | Cohort with dated, valid readings; show eligible cohort size and observed proportion                               | Median, IQR, percentiles for the latest dated reading                    | Keep zero, missing, invalid and undated separate. No nationwide distribution from a model sample.                                                              |
| Annualized distance         | Same-identity pairs with verified times and adequate duration; use at least 90 days as a proposed engineering gate | Valid nonnegative difference × 365.25 / elapsed days                     | An annualized interval is distinct from calendar-year mileage. Record pair coverage and repeat sensitivity at 180 days. Negative changes go to reconciliation. |
| Ownership transitions       | Comparable coverage in quarter-precision `history_2` dates                                                         | Unique vehicles with a transition and separate transition count          | One row does not establish one owner. Unresolved many-to-one joins stay unknown.                                                                               |
| Engine register changes     | Same class, observation interval and vehicles with two qualified observations                                      | Unique affected vehicles, deduplicated events, plus matched-vehicle rate | Keep confirmed changes separate from documentary replacements. Record exposure assignment and source failure. See protocol below.                              |
| Recall coverage             | Vehicles eligible for the specific source and date                                                                 | Unique vehicles with a matching outstanding recall                       | Campaign membership, individual status and unavailable service stay separate. Avoid cross-market extrapolation.                                                |

Each published metric needs its source version, capture date, time range, population, numerator, denominator, (n), unknown count, definition and method version. The master plan proposes suppressing cells under 10 and computing small-cohort percentiles/rates only at (n≥100); also check totals, filter cross-products and exports for differencing. Use equivalent privacy rules for HTML, CSV and static JSON. Provide raw count beside any rate and report cohort coverage before interpreting a difference. Use a sampling interval only if the sample design supports it; for a closed registry window disclose observed coverage instead of presenting the result as a national estimate.

## Engine change protocol

The [Ministry of Transport procedure](https://www.gov.il/he/service/replacing_motor_in_vehicles) allows recording a properly authorized change immediately or at renewal. Registry observations bound when a change became visible. Workshop dates require separate documentary evidence. A model code and an engine serial are different variables.

1. Retain snapshot/resource lineage, capture times and permitted field definitions. Link across periods using validated stable vehicle identity, including cases where the plate changed. Ambiguous identities remain unmatched.
2. Preserve raw serials privately for traceability. Compare normalized copies with source-specific rules. Reject null-to-value transitions, unequal identities, corrections in formatting, model-code-only changes, duplicated serials, reversals or source schema drift until adjudicated.
3. Record a **candidate** at the first differing serial, a **confirmed registry change** after corroboration or later persistence, and a **documented replacement** only with suitable independently sourced evidence. Preserve observation interval `(t0,t1]`; do not assign an exact replacement day.
4. Report unique affected vehicles and deduplicated events separately. The primary window rate is 1,000 × affected vehicles / eligible matched vehicles. A separate event rate per 1,000 vehicle-years is valid only when coverage and at-risk intervals permit an exposure denominator. Sum non-overlapping eligible intervals and disclose censoring. Compare classes only in aligned windows and cohorts; avoid inference about reliability or cause.
5. Test same serial in alternate format, missing and reappearing serials, stable VIN and changed plate, same plate with differing VIN, A→B→A, recurring A→B across overlapping pairs, inconsistent snapshots and changed market/class. Verify no private serials or vehicle identifiers reach aggregate output.

Existing MyOto documentation reports 5 of 246,811 heavy and 34 of 2,453,218 private/light vehicles with changes during 24–25 November 2026. That is about 0.020 and 0.014 affected vehicles per 1,000 matched vehicles in that specific window, assuming the documented denominators represent eligible matched rows. Do not annualize. [Master plan §14.3](../master-plan.md)

The linked [community discussion](https://rechavimzelaze.ovh/post/154842) was reachable. Its author reports comparing registry copies from 29 July and 17 September 2026, approximately 50 days apart. The first post ranks raw counts by vehicle attributes and includes vehicle-level examples. The posted first-pass evidence did not establish eligibility denominators, overlap control, matching rules, comparable exposure or documented repair dates. Treat its classifications as hypotheses only; neither reproduce the identifier examples nor treat them as verification of the November window.

## Public comparator evidence

V = interface or example visible; C = provider claim about content or coverage, independently unverified; ? = unavailable or not established. Free refers only to the published entry point unless explicitly scoped. Sixteen sites were reviewed on 3 December 2026. US/global sites are UX references and do not establish Israeli coverage.

| ID / source                                                 | Public evidence                                                                                                         | Price and limitation                                                                 |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| A [Meshumeshet](https://meshumeshet.com/)                   | V plate input, manufacturer navigation; C ownership, mileage, recalls, inspection and fee data                          | Advertises free and no sign-in. History breadth untested.                            |
| B [Carzone](https://www.carzone.co.il/car-report)           | V plate preview entry; C past ownership, odometer, anomalies, user reports, earlier listings and market prices          | Preview offered. Full tier and vehicle-specific pricing unverified.                  |
| C [Autopedia](https://www.autopedia.co.il/check)            | V lookup, models, sales and comparison navigation; C licensing, inspection, ownership count and odometer                | Open entry; record completeness and price unverified.                                |
| D [CarPortal](https://carportal.co.il/)                     | V plate/model comparisons, model specs and buying guides; C official-only lookup, omitted absent fields and no indexing | Advertises free lookup/no sign-in. Publication cadence unverified.                   |
| E [ClearCar](https://clearcar.co.il/)                       | V explanation of mileage history, score and first lookup; C historical readings and anomaly classification              | First lookup advertised free/no card. Source depth and score calibration unverified. |
| F [AITERRA](https://www.aiterra.co.il/tools/vehicle-lookup) | V lookup page; C inspection, mileage, fees and recalls                                                                  | Lookup entry public. Browser-only implementation and historical coverage unverified. |
| G [Autoboom](https://autoboom.co.il/check-car)              | V public report entry; C valuation/history                                                                              | Advertises free lookup. Coverage and price model unverified.                         |
| H [CarCheck](https://www.carcheck.autos/he)                 | V plate lookup, comparison and vehicle-data navigation                                                                  | Advertises free lookup; sample outputs may differ from actual coverage.              |
| I [Testor](https://www.testor.co.il/vehicle-check)          | V lookup and fee entry; C published registration validity, mileage and ownership categories                             | Advertises free without sign-in. Commercial service offerings are separate.          |
| J [Lohit](https://lohit.co.il/faq)                          | V beta label, make navigation, FAQ and lookup link                                                                      | Price, freshness and coverage unverified.                                            |
| K [iCar](https://www.icar.co.il/)                           | V comparison, model selection, reviews/news and valuation entry                                                         | Public browsing. No benchmark for individual licensing history.                      |
| L [Yad2 Cars](https://www.yad2.co.il/vehicles/cars)         | V listings and browsing categories                                                                                      | Asking-price context only; completed-sale coverage unverified.                       |
| M [Auto](https://www.auto.co.il/)                           | V category-led model discovery including SUV and hybrid                                                                 | Public browsing; editorial information differs from registry provenance.             |
| N [carVertical](https://www.carvertical.com/)               | V VIN-first entry; C global database aggregation                                                                        | Price and Israeli source coverage unverified at entry.                               |
| O [Euro NCAP](https://www.euroncap.com/home/)               | V make/model search, model-year safety stars and separate assisted-driving ratings                                      | Open reference results. Exact variant, market and protocol year matter.              |
| P [NHTSA](https://www.nhtsa.gov/recalls)                    | V published specification separating per-vehicle open recalls from general model campaigns and stated exclusions        | US reference only. No Israeli data reuse.                                            |

Decision key: **Keep** existing; **Refine** extend existing behavior; **Build** requires suitable data/approval; **Hold** no qualified data or out of scope. Feature IDs and comparator evidence IDs make the comparison auditable, without inferring that a provider lacks an untested feature.

| ID  | Feature                         | Public evidence / MyOto baseline                       | Decision                          |
| --- | ------------------------------- | ------------------------------------------------------ | --------------------------------- |
| 01  | Plate entry                     | A–I / existing report                                  | Keep                              |
| 02  | Manufacturer search             | A, J, K, M, O / models                                 | Keep                              |
| 03  | VIN-first lookup                | N, P / identity used conditionally                     | Hold pending authorized source    |
| 04  | Current registration status     | C, I / report                                          | Refine explicit unknown           |
| 05  | Inspection date                 | A, C, F / report                                       | Keep                              |
| 06  | License validity                | C, I / report                                          | Keep                              |
| 07  | Fee lookup                      | A, F, I / fee tools                                    | Refine report-to-fee links        |
| 08  | Previous ownership categories   | A, B, I / report                                       | Keep                              |
| 09  | Ownership timing precision      | I / quarter-based source                               | Refine explanatory labels         |
| 10  | Number of owners                | C claim / bounded source                               | Refine where semantics permit     |
| 11  | Last odometer reading           | A, C, F, I / report                                    | Keep                              |
| 12  | Dated multi-reading timeline    | B, E claim / local imports                             | Build after validated archive     |
| 13  | Odometer anomaly flag           | B, E claim / existing diagnostic signals               | Refine observed facts             |
| 14  | Proprietary history score       | E / not adopted                                        | Hold until calibrated             |
| 15  | User-reported incidents         | B claim / not adopted                                  | Hold outside MVP                  |
| 16  | Past listings                   | B claim / no qualified source                          | Hold                              |
| 17  | Market value                    | B, G, K claim / calculator estimates only              | Hold data import                  |
| 18  | Asking-price browse             | L / separate product space                             | Hold                              |
| 19  | Per-vehicle open recall         | A, F, P / existing recalls                             | Refine unavailable vs none        |
| 20  | General recall campaign         | P / existing campaign navigation                       | Refine match type                 |
| 21  | Coverage exclusions             | D, E, P / source notes                                 | Build structured coverage         |
| 22  | Source provenance               | D, I, P / source links                                 | Refine per field                  |
| 23  | Freshness dates                 | D marketing claim unverified / snapshot timestamps     | Build version metadata            |
| 24  | Missing fields                  | D policy / report partial sources                      | Refine reason categories          |
| 25  | Update history                  | E historical claim / current and earlier observations  | Build versioned aggregates        |
| 26  | Model specification             | C, D, K / models                                       | Keep                              |
| 27  | Model-year navigation           | O / models                                             | Keep                              |
| 28  | Category navigation             | L, M / specialty views                                 | Keep                              |
| 29  | Make/model comparison           | C, D, H, K / existing comparison                       | Keep                              |
| 30  | Plate comparison                | D / existing comparison                                | Keep                              |
| 31  | Assisted-driving ratings        | O / external reference                                 | Hold unverified variant map       |
| 32  | Crash-test stars                | O / external reference                                 | Hold unverified variant map       |
| 33  | Buying guide                    | D / existing buying guide                              | Refine from report                |
| 34  | Listing/document workflow       | L, I / no transaction workflow                         | Hold                              |
| 35  | Sample/preview report           | B / partial report behavior                            | Refine synthetic example          |
| 36  | Free, no sign-in entry          | A, D, I / existing                                     | Keep                              |
| 37  | Search indexing boundaries      | D states policy / model/detail routes                  | Refine metadata policy            |
| 38  | Locale/RTL                      | A–M show Hebrew interface / existing                   | Keep                              |
| 39  | Cohort mileage percentile       | C prior plan lead unverified / medians and sample size | Build after cohort QC             |
| 40  | Export data and methodology     | External coverage unspecified / existing CSV           | Refine attach denominator/version |
| 41  | Engine-code navigation          | K specs context / dedicated MyOto catalog              | Refine report-to-code links       |
| 42  | Engine register change exposure | Forum hypothesis only / existing aggregate counts      | Build after baseline/QA           |
| 43  | Registration counts by period   | C sales navigation / official closed-month data        | Keep                              |
| 44  | Regional electric aggregates    | M hybrid/EV discovery, namespace differs / own EV view | Refine eligible denominator       |

## Scenario review and acceptance

The source IDs indicate public entry points inspected for the desk review. Actual commercial outputs were not exercised with plates/VINs. Use these reproducible cases as MyOto acceptance scenarios with approved synthetic data.

| Scenario                             | Public comparator evidence                                      | Reproducible MyOto acceptance                                                                                                        |
| ------------------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Lookup entry and no match         | A, C, D, H, I show entry                                        | Submit synthetic no-match fixture. Verify no zero values are inferred; differentiate unavailable source and render shareable RTL UI. |
| 2. Partial coverage                  | D explicitly documents omission; P has exceptions               | Unavailable recall or ownership source disables affected field only and shows its source state without implying none.                |
| 3. Inconsistent mileage              | E claims anomaly score; B claims alerts                         | Supply two dated values with a decline. Surface both readings and verify the UI makes no fraud claim.                                |
| 4. Ownership precision               | A, B, I advertise ownership information                         | Use quarter-only events and two rows in one quarter; preserve precision and avoid displayed owner counts unsupported by data.        |
| 5. Open recall vs model campaign     | P documents both entry points                                   | Test a model campaign without a verified plate match, a verified open recall and a source outage as three separate outcomes.         |
| 6. Variant/spec comparison           | D, K, O show comparison or model variants                       | Compare two close model-year/engine variants; show join confidence and source versions, preserve URL and CSV.                        |
| 7. Price interpretation              | B, G, K valuation vs L asking listings                          | Show whether a value is an official new price, user-entered cost or a sourced estimate. Leave unsupported market value empty.        |
| 8. Exposure vs fleet stock           | CBS releases provide both definitions                           | Fixture uses year-end and valid-license-day denominators; verify no chart mixes them and CSV repeats the denominator definition.     |
| 9. Engine observation and correction | Community discussion supplies a test hypothesis                 | Exercise tests in the engine protocol; reject unsupported replacement date and verify small cohort suppression in export and page.   |
| 10. Safety rating variation          | O shows equipment-pack variants; P uses precise market coverage | Use variants with distinct equipment or unknown region; do not inherit external ratings or recall status through an unverified join. |

## Prioritized implementation sequence

1. **P0, coverage and freshness.** Add one structured report section and a static public coverage table with source versions, timestamps, eligible classes/years, unknown states, and minimum threshold. Reuse data already available in /fleet/, /registrations/ and reports. Require small aggregate artifacts, Hebrew RTL, no plate indexing and provenance in export. #12 informs metadata accuracy.
2. **P0, denominator transparency.** Add same-period comparison labels and export fields to current fleet and registrations charts. Use CBS as a dated external benchmark, with logic to suppress inappropriate comparisons or missing months. Guard EV share until matching geography/date denominators exist.
3. **P1, navigation and purchase context.** Wire verified model-year and engine codes across lookup, catalog and comparison. Add a synthetic sample for partial data and evidence conflicts. Preserve current static paths and measured runtime budget; leave unsupported marketplace reports outside this work.
4. **P1 conditional, private observations.** Prototype deduplicated, checkpointed longitudinal analysis on synthetic inputs first. Obtain approved snapshots and local storage (#10/#13), schema contracts (#12) and coverage (#11). Publish only reviewed geography/model aggregates, with due diligence on rights, exposure and disclosure. Continue documenting why dated history and engine rates are withheld where evidence is incomplete.

All four work packages can be staged on GitHub Pages with existing GitHub Actions and small static artifacts. This study introduces no deployment changes and no commercial content or source-data reuse.
