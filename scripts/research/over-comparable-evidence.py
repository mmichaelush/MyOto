"""Normalize the local July–December comparable table, never a test-date feed."""

from collections import Counter
from datetime import date
import re


QUERY = """
SELECT plate, july_observation_date, december_observation_date,
       july_provider_capture_epoch_us, july_source_snapshot_date,
       december_source_snapshot_date, july_verified_measurement_date,
       december_verified_measurement_date, verified_vin, identity_basis,
       july_reported_latest_test_value_km, december_reported_latest_test_value_km,
       value_difference_km, july_reported_first_registration_date,
       december_reported_first_registration_date, registration_evidence,
       engine_serial_evidence
FROM comparable_fact
WHERE july_reported_latest_test_value_km IS DISTINCT FROM december_reported_latest_test_value_km
   OR value_difference_km IS DISTINCT FROM 0
"""


def exact_day(value):
    if type(value) is not date:
        raise ValueError("expected a typed calendar day")
    return value.isoformat()


def optional_day(value):
    return exact_day(value) if value is not None else None


def normalized_pair(row):
    (
        plate, july, december, capture_us, snapshot_july, snapshot_december,
        claimed_july, claimed_december, claimed_vin, identity, km_july, km_december,
        source_delta, registered_july, registered_december, registration, engine,
    ) = row
    if not isinstance(plate, str) or not re.fullmatch(r"[0-9]{1,12}", plate):
        raise ValueError("invalid comparable key")
    if not all(type(value) is int and 0 < value < 10**12 for value in (km_july, km_december)):
        raise ValueError("invalid comparable reading")
    if capture_us is not None and (type(capture_us) is not int or capture_us < 0):
        raise ValueError("invalid provider capture timestamp")
    if claimed_july is not None or claimed_december is not None or claimed_vin is not None or identity != "plate_only":
        raise ValueError("the comparable table is not a verified VIN or measurement-date source")
    if registration not in {"equal", "different", "missing"}:
        raise ValueError("unrecognized registration evidence")
    if engine not in {"equal_reported_nonblank_serial", "different_reported_nonblank_serial", "missing"}:
        raise ValueError("unrecognized serial evidence")
    july_iso, december_iso = exact_day(july), exact_day(december)
    delta = km_december - km_july
    flags = []
    ordered = july < december
    if not ordered:
        flags.append("observation_order_not_established")
    if type(source_delta) is not int or delta != source_delta:
        flags.append("source_delta_conflict")
    if delta < 0:
        flags.append(
            "lower_later_value_requires_review" if ordered
            else "lower_comparison_value_with_unresolved_order"
        )
    if engine == "different_reported_nonblank_serial":
        flags.append("reported_serial_conflict")
    if registration == "different" or (
        registered_july is not None and registered_december is not None
        and registered_july != registered_december
    ):
        flags.append("reported_first_registration_conflict")
    if any(
        d is not None and d > observed
        for d, observed in ((registered_july, july), (registered_december, december))
    ):
        flags.append("registration_after_observation")
    return {
        "plate": plate,
        "identity": {
            "observation_pair": "plate_only",
            "direct_vin": None,
            "july_registry_identity": "not_established",
            "later_registry_corroboration": "not_in_input",
            "reported_engine_serial_evidence": engine,
        },
        "observations": [
            {
                "source_role": role,
                "observed_on": observed,
                "source_snapshot_date": optional_day(snapshot),
                "provider_capture_epoch_us": captured,
                "reported_latest_test_km": km,
                "verified_measurement_date": None,
                "reported_first_registration_date": optional_day(registered),
            }
            for role, observed, snapshot, captured, km, registered in (
                ("july", july_iso, snapshot_july, capture_us, km_july, registered_july),
                ("december", december_iso, snapshot_december, None, km_december, registered_december),
            )
        ],
        "reported_first_registration_evidence": registration,
        "source_delta_km": source_delta,
        "computed_delta_km": delta,
        "quality_flags": flags,
    }


def analyze(connection, emit):
    # A plain table is required: do not execute an arbitrary local view.
    tables = connection.execute(
        "SELECT table_type FROM information_schema.tables "
        "WHERE table_schema = 'main' AND table_name = 'comparable_fact'"
    ).fetchall()
    if tables != [("BASE TABLE",)]:
        raise ValueError("expected physical comparable_fact table")
    # Check every row, including unchanged pairs omitted by QUERY. This
    # comparison uses exact source keys without normalizing padded aliases.
    source_rows, source_exact_plate_keys = connection.execute(
        "SELECT COUNT(*), COUNT(DISTINCT plate) FROM comparable_fact"
    ).fetchone()
    if source_rows != source_exact_plate_keys:
        raise ValueError("expected non-null unique exact plate keys in comparable_fact")
    cursor = connection.execute(QUERY)
    summary = Counter(
        source_rows=source_rows,
        source_exact_plate_keys=source_exact_plate_keys,
        candidate_rows=0,
    )
    while batch := cursor.fetchmany(8_192):
        for row in batch:
            evidence = normalized_pair(row)
            delta = evidence["computed_delta_km"]
            summary["candidate_rows"] += 1
            summary["decreases" if delta < 0 else "increases" if delta > 0 else "zero"] += 1
            summary.update(evidence["quality_flags"])
            emit(evidence)
    return dict(summary)
