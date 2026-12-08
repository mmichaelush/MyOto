"""Normalize the local July–December comparable table, never a test-date feed."""

from collections import Counter
from datetime import date, timedelta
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


QUALITY_FLAGS = (
    "observation_order_not_established",
    "source_delta_conflict",
    "lower_later_value_requires_review",
    "lower_comparison_value_with_unresolved_order",
    "reported_serial_conflict",
    "reported_first_registration_conflict",
    "reported_first_registration_label_conflict",
    "registration_after_observation",
    "july_provider_capture_utc_day_differs",
    "july_provider_capture_day_unavailable",
)
COUNTER_KEYS = ("increases", "decreases", "zero", "skipped_unchanged_rows", *QUALITY_FLAGS)
MICROSECONDS_PER_DAY = 86_400_000_000
UNIX_EPOCH = date(1970, 1, 1)


def provider_utc_day(capture_us):
    if capture_us is None:
        return None
    try:
        return UNIX_EPOCH + timedelta(days=capture_us // MICROSECONDS_PER_DAY)
    except OverflowError:
        return None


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
    registration_days = (optional_day(registered_july), optional_day(registered_december))
    dated_registration = (
        "missing" if None in registration_days
        else "equal" if registration_days[0] == registration_days[1]
        else "different"
    )
    if dated_registration == "different":
        flags.append("reported_first_registration_conflict")
    if registration != dated_registration:
        flags.append("reported_first_registration_label_conflict")
    # The provider timestamp is capture metadata. A day difference flags a
    # disagreement with the reported observation, not the measurement date.
    capture_day = provider_utc_day(capture_us)
    if capture_day is None:
        flags.append("july_provider_capture_day_unavailable")
    elif capture_day != july:
        flags.append("july_provider_capture_utc_day_differs")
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
    source_rows, source_exact_plate_keys, asserted_upgrades = connection.execute(
        """
        SELECT COUNT(*), COUNT(DISTINCT plate),
               COUNT(*) FILTER (
                   WHERE july_verified_measurement_date IS NOT NULL
                      OR december_verified_measurement_date IS NOT NULL
                      OR verified_vin IS NOT NULL
                      OR identity_basis IS DISTINCT FROM 'plate_only'
               )
        FROM comparable_fact
        """
    ).fetchone()
    if source_rows != source_exact_plate_keys:
        raise ValueError("expected non-null unique exact plate keys in comparable_fact")
    if asserted_upgrades:
        raise ValueError("the comparable table is not a verified VIN or measurement-date source")
    cursor = connection.execute(QUERY)
    summary = Counter(dict.fromkeys(COUNTER_KEYS, 0))
    summary.update(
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
    summary["skipped_unchanged_rows"] = source_rows - summary["candidate_rows"]
    return dict(summary)
