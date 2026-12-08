"""Private report over the pre-existing, bounded three-observation sidecar."""

from datetime import date
import re


SOURCES = {
    date(2026, 7, 29): ("july", "OVER July provider snapshot"),
    date(2026, 11, 15): ("november", "local November ministry snapshot"),
    date(2026, 12, 1): ("december", "local December ministry snapshot"),
}
REGISTRY_DAY = date(2026, 11, 15)
REGISTRY_SOURCE = "November registry snapshot vehicles.moed_aliya_lakvish"


def local_history_report(connection, plate):
    """Use a trusted read-only local connection; never serialize to public output."""
    if not isinstance(plate, str) or not re.fullmatch(r"[0-9]{1,12}", plate):
        raise ValueError("invalid local history lookup key")
    tables = connection.execute(
        "SELECT table_name, table_type FROM information_schema.tables "
        "WHERE table_schema = 'main' AND "
        "table_name IN ('observations', 'registry_evidence') "
        "ORDER BY table_name"
    ).fetchall()
    if tables != [
        ("observations", "BASE TABLE"), ("registry_evidence", "BASE TABLE")
    ]:
        raise ValueError("expected physical older-history sidecar tables")
    rows = connection.execute(
        """
        SELECT observation_date, source_label, latest_test_value_km,
               reported_first_registration_date, source_vin_present,
               verified_measurement_date, verified_vin, identity_basis
        FROM observations WHERE plate=? ORDER BY observation_date LIMIT 4
        """,
        [plate],
    ).fetchall()
    registry = connection.execute(
        """
        SELECT first_road_date_lower, first_road_date_upper, first_road_authority,
               registry_snapshot_date, registry_vin_present,
               november_vin_corroborated_registry_only,
               distinct_matching_catalog_dates, distinct_matching_catalog_sources
        FROM registry_evidence WHERE plate=? LIMIT 2
        """,
        [plate],
    ).fetchall()
    if not rows and not registry:
        return None
    if [row[0] for row in rows] != list(SOURCES) or len(registry) != 1:
        raise ValueError("expected one observation per sidecar date and one registry context")

    observations = []
    for day, label, km, registration, source_vin, verified_date, verified_vin, basis in rows:
        role, source = SOURCES[day]
        if (
            label != source or basis != "plate_only"
            or verified_date is not None or verified_vin is not None
            or type(source_vin) is not bool
            or type(km) is not int or not 0 < km < 10**12
            or (registration is not None and type(registration) is not date)
        ):
            raise ValueError("unsupported mileage observation evidence")
        observations.append({
            "source_role": role,
            "observation_day": day.isoformat(),
            "reported_latest_test_km": km,
            "source_reported_test_day": None,
            "verified_measurement_day": None,
            "source_reported_first_registration_day": (
                registration.isoformat() if registration is not None else None
            ),
            "identity": "plate_only",
        })

    lo, hi, authority, day, vin_present, corroborated, date_count, source_count = registry[0]
    if (
        day != REGISTRY_DAY or authority != REGISTRY_SOURCE
        or type(lo) is not date or type(hi) is not date or lo > hi or hi > day
        or type(vin_present) is not bool or type(corroborated) is not bool
        or type(date_count) is not int or date_count < 0
        or type(source_count) is not int or source_count < 0
        or (corroborated and (not vin_present or date_count < 2 or source_count < 2))
    ):
        raise ValueError("unsupported later registry context")
    return {
        "schema_version": "myoto-private-older-mileage-history/1",
        "observations": observations,
        "registry_context": {
            "snapshot_day": day.isoformat(),
            "reported_first_road_day_range": [lo.isoformat(), hi.isoformat()],
            "identity": "later_registry_corroborated" if corroborated else "plate_only",
            "applies_to_mileage_identity": False,
        },
        "verified_measurements": [],
    }
