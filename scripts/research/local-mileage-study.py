"""Reconcile the recovered odometer and registry databases in private local storage."""
import argparse
from calendar import monthrange
from collections import Counter, defaultdict
from contextlib import closing
from datetime import date
from hashlib import file_digest
import json
from importlib import import_module
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile

MINISTRY = "ministry_last_test_snapshot"
REGISTRY_KINDS = {"registry", "over_registry_snapshot"}
VIN_SHAPE = re.compile(r"[A-HJ-NPR-Z0-9]{17}")
PLACEHOLDER = re.compile(r"TEST|SYNTHET|PLACEHOLDER|DUMMY|UNKNOWN|UNAVAL|FAKE|NOTAPPL")
MILEAGE = "SELECT rowid AS evidence_row, * FROM odometer_history"
REGISTRY = "SELECT * FROM vehicle_observations"


def vin_key(value):
    if not isinstance(value, str):
        return None
    value = value.strip(' \t\n\v\f\r')
    if not value.isascii():
        return None
    value = value.upper()
    if not VIN_SHAPE.fullmatch(value) or value in {"12345678901234567", "01234567890123456",
                                                   "98765432109876543", "ABCDEFGHJKLMNPRST"}:
        return None
    if len(set(value)) == 1 or re.search(r"0{8,}", value) or PLACEHOLDER.search(value):
        return None
    if any(value == (value[:width] * 17)[:17] for width in (2, 3, 4)):
        return None
    return value


def day(value):
    if isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    return None


def road_date(value):
    """A year or month is a precision-limited interval inclusive of both ends."""
    value = str(value or "").strip()
    exact = day(value)
    if exact:
        return exact, exact
    match = re.fullmatch(r"(\d{4})(?:-(\d{1,2})|(\d{2}))?", value)
    if not match:
        return None
    year = int(match[1])
    month = match[2] or match[3]
    if not 1900 <= year <= 2100:
        return None
    if month is None:
        return date(year, 1, 1), date(year, 12, 31)
    month = int(month)
    if 1 <= month <= 12:
        return date(year, month, 1), date(year, month, monthrange(year, month)[1])
    return None


def positive(value):
    text = str(value).strip()
    return int(text) if re.fullmatch(r"[0-9]{1,12}", text) and int(text) > 0 else None


def groups(keys):
    keys = sorted(keys, key=str)
    for offset in range(0, len(keys), 500):
        batch = keys[offset:offset + 500]
        yield ",".join("?" for _ in batch), batch


def selected(db, query, field, keys):
    for slots, batch in groups(keys):
        yield from db.execute(f"{query} WHERE {field} IN ({slots})", batch)


def open_read(path):
    connection = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA query_only=ON")
    connection.execute("PRAGMA trusted_schema=OFF")
    connection.execute("PRAGMA cache_size=-32768")
    connection.execute("BEGIN")
    return connection


def repeated_plates(db):
    # A sequential scan and disk sort avoids millions of index-to-table lookups.
    return {row[0] for row in db.execute("""
        SELECT license_plate FROM odometer_history NOT INDEXED
        WHERE source_type = ? AND license_plate IS NOT NULL
          AND length(trim(odometer_km)) BETWEEN 1 AND 12
          AND trim(odometer_km) NOT GLOB '*[^0-9]*'
          AND CAST(odometer_km AS INTEGER) > 0
          AND length(observation_date) = 10
          AND date(observation_date, '+0 days') = observation_date
        GROUP BY license_plate
        HAVING min(CAST(odometer_km AS INTEGER)) < max(CAST(odometer_km AS INTEGER))
          AND min(observation_date) < max(observation_date)
    """, (MINISTRY,))}


def legacy_cohorts(db, repeated):
    # Compact membership for numeric SQLite plates and exact keys for other layouts.
    membership = bytearray(12_500_000)
    overflow = set()
    for plate, km in db.execute("SELECT mispar_rechev, kilometer_test_aharon FROM mileage_history NOT INDEXED"):
        if plate is None or positive(km) is None:
            continue
        if isinstance(plate, int) and 0 <= plate < len(membership) * 8:
            slot, bit = divmod(plate, 8)
            membership[slot] |= 1 << bit
        else:
            overflow.add(plate)

    def has_reading(plate):
        if isinstance(plate, int) and 0 <= plate < len(membership) * 8:
            slot, bit = divmod(plate, 8)
            return bool(membership[slot] & (1 << bit))
        return plate in overflow

    older_model, older_road, context = set(), set(), {}
    for row in db.execute("""
        SELECT plate, shnat_yitzur, moed_aliya_lakvish, misgeret, category,
               sug_yevu, sug_degem, tozeret_cd, degem_cd, bitul_dt, mivchan_acharon_dt
        FROM vehicles NOT INDEXED
        WHERE plate IS NOT NULL
    """):
        plate, year = row["plate"], row["shnat_yitzur"]
        road = road_date(row["moed_aliya_lakvish"])
        if has_reading(plate):
            if isinstance(year, int) and 1900 <= year < 2017:
                older_model.add(plate)
            if road and road[1].year < 2017:
                older_road.add(plate)
        if plate in repeated or plate in older_model or plate in older_road:
            context[plate] = row
    return older_model, older_road, context


def aliases(db, query, vin_column, vins):
    # Fetch normalized keys by index, plus noncanonical case and surrounding whitespace.
    yield from selected(db, query, vin_column, vins)
    whitespace = "char(9) || char(10) || char(11) || char(12) || char(13) || ' '"
    yield from (
        row for row in db.execute(f"{query} WHERE {vin_column} <> upper(trim({vin_column}, {whitespace}))")
        if vin_key(row[vin_column]) in vins
    )


def alias_status(key, vin_plates, plate_days, plate_vins):
    spans = sorted(((min(days), max(days), plate)
                    for plate, days in plate_days[key].items() if days), key=lambda span: span[:2])
    if len(spans) != len(vin_plates[key]):
        return "multi_plate_undated"
    if any(previous[1] >= current[0] for previous, current in zip(spans, spans[1:])):
        return "multi_plate_overlap"
    if any(plate_vins.get(plate, set()) != {key} for _, _, plate in spans):
        return "multi_plate_conflicting_link"
    return "possible_plate_change"


def identity(mileage, snapshots, legacy, vin_plates, plate_days, plate_vins):
    reading_vins = {vin_key(row["vin"]) for row in mileage}
    registry_vins = {key for row in snapshots if (key := vin_key(row["vin"]))}
    legacy_vin = vin_key(legacy["misgeret"]) if legacy else None
    if legacy_vin:
        registry_vins.add(legacy_vin)
    if len(reading_vins - {None}) > 1 or len(registry_vins | (reading_vins - {None})) > 1:
        return "conflicting_vins"
    if not mileage or len(reading_vins) != 1 or None in reading_vins:
        return "plate_only"
    key = next(iter(reading_vins))
    if len(vin_plates.get(key, ())) > 1:
        return alias_status(key, vin_plates, plate_days, plate_vins)
    mileage_sources = {row["source_id"] for row in mileage}
    if any(vin_key(row["vin"]) == key and row["date_kind"] == "snapshot_date"
           and row["source_id"] not in mileage_sources and day(row["observed_on"]) for row in snapshots):
        return "registry_corroborated"
    return "consistent_uncorroborated"


def qualified_registry(rows, source_kinds):
    return [
        row for row in rows
        if row["date_kind"] == "snapshot_date"
        and source_kinds.get(row["source_id"]) in REGISTRY_KINDS
        and day(row["observed_on"])
    ]


def observed_pairs(readings):
    values = defaultdict(set)
    for row in readings:
        km, seen = positive(row["odometer_km"]), day(row["observation_date"])
        if km and seen:
            values[seen].add(km)
    pairs = {}
    for before in sorted(values):
        for after in sorted(values):
            if before < after and len(values[before]) == len(values[after]) == 1:
                pairs[before, after] = next(iter(values[after])) - next(iter(values[before]))
    return values, pairs


def interval_status(intervals):
    if not intervals:
        return "unknown"
    start, end = max(x[0] for x in intervals), min(x[1] for x in intervals)
    if start > end:
        return "conflict"
    return "before_2017" if end.year < 2017 else "2017_or_later"


def record(out, kind, row):
    out.write(json.dumps({"kind": kind, **dict(row)}, ensure_ascii=False, default=str) + "\n")


def study(legacy, phase, out):
    repeated = repeated_plates(phase)
    older_model, older_road, context = legacy_cohorts(legacy, repeated)
    keys = repeated | older_model | older_road
    readings, snapshots = defaultdict(list), defaultdict(list)
    sources = list(phase.execute("SELECT * FROM sources"))
    source_kinds = {row["source_id"]: row["evidence_kind"] for row in sources}
    vin_plates, plate_days, plate_vins = defaultdict(set), defaultdict(lambda: defaultdict(set)), defaultdict(set)
    for row in selected(phase, MILEAGE, "license_plate", keys):
        readings[row["license_plate"]].append(row)
        record(out, "odometer_observation", {
            **dict(row), "plate": str(row["license_plate"]), "normalized_vin": vin_key(row["vin"]),
            "observation_day": day(row["observation_date"]), "measurement_date": None,
            "reported_measurement_date_candidate": day(row["test_date"]),
            "first_road_interval": (
                None if row["source_type"] == MINISTRY else road_date(row["first_on_road"])
            ),
            "first_registration_date": (
                day(row["first_on_road"]) if row["source_type"] == MINISTRY else None
            ),
            "first_road_field_lineage": (
                "rishum_rishon_dt" if row["source_type"] == MINISTRY else "source_specific"
            ),
            "positive_reading_km": positive(row["odometer_km"]),
        })
    for row in selected(phase, REGISTRY, "plate", keys):
        snapshots[row["plate"]].append(row)
        record(out, "registry_observation", row)
    for row in selected(legacy, "SELECT * FROM mileage_history", "mispar_rechev", keys):
        record(out, "legacy_mileage", {
            **dict(row), "first_registration_date": day(row["rishum_rishon_dt"]),
            "measurement_date": None,
        })
    for row in context.values():
        record(out, "legacy_registry", row)
    for row in sources:
        record(out, "source", row)

    vins = {key for rows in readings.values() for row in rows if (key := vin_key(row["vin"]))}
    vins.update(key for rows in snapshots.values() for row in rows if (key := vin_key(row["vin"])))
    vins.update(key for row in context.values() if (key := vin_key(row["misgeret"])))
    for query, plate_col, date_col, kind in (
        (MILEAGE, "license_plate", "observation_date", "odometer_alias"),
        (REGISTRY, "plate", "observed_on", "registry_alias"),
    ):
        rows = (phase.execute('SELECT rowid AS evidence_row, license_plate, vin, observation_date, source_id '
                              'FROM odometer_history NOT INDEXED WHERE vin IS NOT NULL')
                if kind == "odometer_alias" else aliases(phase, query, "vin", vins))
        for row in rows:
            key, plate = vin_key(row["vin"]), row[plate_col]
            if key not in vins or plate is None:
                continue
            vin_plates[key].add(plate)
            plate_vins[plate].add(key)
            seen = day(row[date_col])
            if kind == "registry_alias" and row["date_kind"] != "snapshot_date":
                seen = None
            if seen:
                plate_days[key][plate].add(seen)
            if plate not in keys:
                record(out, kind, row)

    for row in legacy.execute('SELECT plate, misgeret FROM vehicles NOT INDEXED WHERE misgeret IS NOT NULL'):
        if (key := vin_key(row['misgeret'])) in vins:
            vin_plates[key].add(row['plate'])
            plate_vins[row['plate']].add(key)
            if row['plate'] not in keys:
                record(out, 'legacy_registry_alias', row)

    # Check all usable VINs under external alias plates, including VINs outside the study.
    other_plates = {plate for plates in vin_plates.values() for plate in plates if plate not in keys}
    for query, col in ((MILEAGE, "license_plate"), (REGISTRY, "plate")):
        for row in selected(phase, query, col, other_plates):
            if key := vin_key(row["vin"]):
                plate_vins[row[col]].add(key)
                if key not in vins:
                    record(out, "alias_plate_conflict", row)
    for item in selected(legacy, 'SELECT plate, misgeret FROM vehicles', 'plate', other_plates):
        if key := vin_key(item['misgeret']):
            plate_vins[item['plate']].add(key)

    group_names = ("older_manufacture", "older_road_legacy_plate_join", "older_road_repeated_plate_join", "repeated")
    result = {name: Counter() for name in group_names}
    distinct_values, observations, observation_days, delta_buckets, days_buckets = (Counter() for _ in range(5))
    decline_buckets, decline_identity = Counter(), Counter()
    november_december = (date(2026, 11, 15), date(2026, 12, 1))
    for plate in sorted(keys, key=str):
        row = context.get(plate)
        dated_registry = qualified_registry(snapshots[plate], source_kinds)
        ministry = [r for r in readings[plate] if r["source_type"] == MINISTRY]
        dated_positive = [r for r in ministry if positive(r["odometer_km"]) and day(r["observation_date"])]
        state = identity(dated_positive, dated_registry, row, vin_plates, plate_days, plate_vins)
        registry_intervals = [
            interval for candidate in dated_registry if candidate["date_kind"] == "snapshot_date"
            and (interval := road_date(candidate["first_on_road"]))
        ]
        if row and (interval := road_date(row["moed_aliya_lakvish"])):
            registry_intervals.append(interval)
        # Keep this comparison to explain the old result: registration supplies no road-entry evidence.
        plus_registration = registry_intervals + [
            interval for item in ministry if (interval := road_date(item["first_on_road"]))
        ]
        road_state = interval_status(registry_intervals)
        all_road_state = interval_status(plus_registration)
        observed, pairs = observed_pairs(ministry)
        decline = pairs.get(november_december, 0) < 0
        legacy_road = road_date(row['moed_aliya_lakvish']) if row else None
        membership = (plate in older_model, plate in older_road,
                      plate in repeated and bool(legacy_road and legacy_road[1].year < 2017), plate in repeated)
        for name, included in zip(group_names, membership):
            if not included:
                continue
            bucket = result[name]
            bucket["plates"] += 1
            bucket["identity_" + state] += 1
            bucket["registry_road_" + road_state] += 1
            bucket["all_road_" + all_road_state] += 1
            bucket["older_road_corroborated_identity_and_uncontested_date"] += (
                state == "registry_corroborated" and road_state == "before_2017"
            )
            bucket["dated_registry_plate_matches"] += any(
                r["date_kind"] == "snapshot_date" and day(r["observed_on"]) for r in dated_registry
            )
            bucket["repeated_different_dates"] += plate in repeated
            bucket["repeated_unambiguous_dates"] += any(delta != 0 for delta in pairs.values())
            bucket["nov_dec_decreased"] += decline
            bucket['registry_snapshot_vin_same_day'] += any(
                item['date_kind'] == 'snapshot_date' and day(item['observed_on']) == day(reading['observation_date'])
                and vin_key(item['vin']) and vin_key(item['vin']) == vin_key(reading['vin'])
                and item['source_id'] != reading['source_id']
                for item in dated_registry for reading in dated_positive
            )
            bucket['different_registry_vehicle_types'] += len({
                str(item['vehicle_type']).strip() for item in dated_registry if item['vehicle_type']
            }) > 1
            bucket['different_registry_model_years'] += len({
                item['model_year'] for item in dated_registry if item['model_year']
            }) > 1
            bucket["legacy_import_type_present"] += bool(row and row["sug_yevu"])
            bucket["legacy_category_and_snapshot_types_present"] += bool(
                row and row["category"] and any(r["vehicle_type"] for r in dated_registry)
            )
        if plate in repeated:
            if decline:
                magnitude = -pairs[november_december]
                band = next((edge for edge in (100, 1000, 10000, 100000) if magnitude <= edge), 'over_100000')
                decline_buckets[band] += 1
                decline_identity[state] += 1
            distinct_values[len(set().union(*observed.values()))] += 1
            observations[len(dated_positive)] += 1
            for seen, values in observed.items():
                observation_days[seen.isoformat()] += 1
                result["repeated"]["conflicting_observation_day_groups"] += len(values) > 1
            for (left, right), delta in pairs.items():
                days_buckets[(right - left).days] += 1
                magnitude = abs(delta)
                band = next((edge for edge in (0, 100, 1000, 10000, 100000) if magnitude <= edge), "over_100000")
                direction = "decrease" if delta < 0 else "increase" if delta > 0 else "unchanged"
                delta_buckets[f"{direction}:{band}"] += 1
        record(out, "plate_assessment", {
            "plate": str(plate), "identity": state, "legacy_manufacture_before_2017": membership[0],
            "legacy_road_before_2017": membership[1], "registry_road_status": road_state,
            "including_mileage_road_status": all_road_state,
            "observation_days": [
                {"day": seen.isoformat(), "readings_km": sorted(values)}
                for seen, values in sorted(observed.items())
            ],
            "pairs": [
                {"from_observation": a.isoformat(), "to_observation": b.isoformat(), "delta_km": delta}
                for (a, b), delta in pairs.items()
            ],
        })
    return {
        "cohorts": result, "different_values_per_repeat_plate": distinct_values,
        "observations_per_repeat_plate": observations, "repeat_plate_dates": observation_days,
        "pair_elapsed_days": days_buckets, "pair_delta_bands_km": delta_buckets,
        "november_december_decrease_bands_km": decline_buckets,
        "november_december_decrease_identity": decline_identity,
        "vin_keys_multiple_plates_in_study_sources": sum(len(plates) > 1 for plates in vin_plates.values()),
        "vin_alias_states": Counter(alias_status(key, vin_plates, plate_days, plate_vins)
                                    for key, plates in vin_plates.items() if len(plates) > 1),
        "confirmed_measurement_dates": 0,
    }


def extract_records(path):
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            yield json.loads(line)


def audit_extract(path):
    legacy_dates = defaultdict(set)
    older, older_repeated, older_model = set(), set(), set()
    source_kinds = {}
    observed_pair_counts = Counter()
    vin_plates, plate_days, plate_vins = defaultdict(set), defaultdict(lambda: defaultdict(set)), defaultdict(set)
    for row in extract_records(path):
        kind = row["kind"]
        if kind == "source":
            source_kinds[row["source_id"]] = row["evidence_kind"]
        if kind == "plate_assessment":
            if row["legacy_manufacture_before_2017"]:
                older_model.add(str(row["plate"]))
            for pair in row["pairs"]:
                if (pair["from_observation"], pair["to_observation"]) == ("2026-11-15", "2026-12-01"):
                    observed_pair_counts["changed" if pair["delta_km"] else "unchanged"] += 1
        plate = row.get("license_plate", row.get("mispar_rechev", row.get("plate")))
        if plate is None:
            continue
        plate = str(plate)
        if kind == "legacy_mileage" and (first := day(row.get("rishum_rishon_dt"))):
            legacy_dates[plate].add(first)
        if kind == "plate_assessment" and row["legacy_road_before_2017"]:
            older.add(plate)
            if any(pair["delta_km"] for pair in row["pairs"]):
                older_repeated.add(plate)
        key = vin_key(row.get("vin", row.get("misgeret")))
        if key:
            vin_plates[key].add(plate)
            plate_vins[plate].add(key)
            seen = (day(row.get("observed_on")) if row.get("date_kind") == "snapshot_date"
                    else day(row.get("observation_date")))
            if seen:
                plate_days[key][plate].add(seen)
    comparison, import_values, decline_hints, age_acceptance, plausible = (Counter() for _ in range(5))
    old_registry, old_mileage, old_context = defaultdict(list), defaultdict(list), {}
    older_scope = older | older_model
    for row in extract_records(path):
        plate_key = str(row.get("plate"))
        if plate_key in older_scope:
            if row["kind"] == "registry_observation":
                old_registry[plate_key].append(row)
            elif row["kind"] == "odometer_observation" and row.get("source_type") == MINISTRY:
                if positive(row["odometer_km"]) and day(row["observation_date"]):
                    old_mileage[plate_key].append(row)
            elif row["kind"] == "legacy_registry":
                old_context[plate_key] = row
        if row["kind"] == "plate_assessment":
            plate = str(row["plate"])
            if plate in older and row["including_mileage_road_status"] == "before_2017":
                age_acceptance["uncontested_road_plates"] += 1
                age_acceptance["uncontested_road_and_corroborated_identity"] += (
                    row["identity"] == "registry_corroborated"
                )
            measurements = {item["day"]: item["readings_km"] for item in row["observation_days"]}
            has_distinct_plausible_pair = any(
                pair["delta_km"] and all(
                    0 < measurements[pair[edge]][0] <= 1_000_000
                    for edge in ("from_observation", "to_observation")
                ) for pair in row["pairs"]
            )
            plausible["all_repeated_plates"] += has_distinct_plausible_pair
            plausible["older_road_repeated_plates"] += plate in older_repeated and has_distinct_plausible_pair
            start, end = measurements.get("2026-11-15", []), measurements.get("2026-12-01", [])
            if len(start) == len(end) == 1 and 0 < end[0] < start[0]:
                decline_hints["total"] += 1
                ratio = start[0] / end[0]
                decline_hints["ratio_near_miles_km"] += abs(ratio / 1.609344 - 1) <= 0.02
                decline_hints["ratio_near_power_of_ten"] += any(
                    abs(ratio / factor - 1) <= 0.02 for factor in (10, 100, 1000)
                )
                decline_hints["near_million_then_low"] += (
                    950_000 <= start[0] < 1_000_000 and end[0] <= 50_000
                )
        if row["kind"] == "legacy_registry" and str(row["plate"]) in older:
            value = str(row.get("sug_yevu") or "").strip()
            if not value:
                import_values["missing"] += 1
            elif value in {"חדש", "משומש"}:
                import_values["new" if value == "חדש" else "used"] += 1
            else:
                import_values["other_recorded_value"] += 1
        if row["kind"] != "odometer_observation" or row.get("source_type") != MINISTRY:
            continue
        plate = str(row["plate"])
        if plate not in older:
            continue
        legacy = legacy_dates[plate]
        projected = day(row.get("first_on_road"))
        match = len(legacy) == 1 and projected in legacy
        comparison["older_rows"] += 1
        comparison["older_rows_equal_legacy_registration"] += match
        if plate in older_repeated:
            comparison["older_repeat_rows"] += 1
            comparison["older_repeat_rows_equal_legacy_registration"] += match
    qualified = {}
    for name, plates in (("older_manufacture", older_model), ("older_road", older),
                         ("older_road_repeated", older_repeated)):
        counts = Counter()
        for plate in plates:
            context = old_context.get(plate)
            dated = qualified_registry(old_registry[plate], source_kinds)
            evidence = [interval for row in dated if (interval := road_date(row["first_on_road"]))]
            if context and (legacy_road := road_date(context["moed_aliya_lakvish"])):
                evidence.append(legacy_road)
            road = interval_status(evidence)
            state = identity(old_mileage[plate], dated, context, vin_plates, plate_days, plate_vins)
            counts["plates"] += 1
            counts["independent_road_" + road] += 1
            counts["identity_" + state] += 1
            counts["corroborated_identity_and_older_road"] += (
                road == "before_2017" and state == "registry_corroborated"
            )
            counts["distinct_positive_observed_values"] += plate in older_repeated
            counts["independent_dated_registry_plates"] += bool(dated)
        qualified[name] = counts
    return {
        "qualified_older_cohorts": qualified,
        "november_december_pair": observed_pair_counts,
        "legacy_and_consolidated_date_comparison": comparison,
        "older_registration_years": Counter(d.year for plate in older for d in legacy_dates[plate]),
        "older_import_field": import_values,
        "previous_road_registration_comparison": age_acceptance,
        "november_december_decline_check_flags": decline_hints,
        "repeated_plates_with_values_at_most_one_million": plausible,
        "vin_alias_states": Counter(alias_status(key, vin_plates, plate_days, plate_vins)
                                    for key, plates in vin_plates.items() if len(plates) > 1),
    }


def open_private_extract(path):
    # Create the inode owner-only before publishing it by hard link.
    # Windows relies on the private output directory's ACL instead.
    return open(path, "x", encoding="utf-8",
                opener=lambda filename, flags: os.open(filename, flags, 0o600))


def over_comparable(input_file, output_directory, roots):
    import duckdb

    adapter = import_module("over-comparable-evidence")
    canonical_roots = [Path(root).resolve() for root in roots]

    def private_path(candidate):
        path = candidate.resolve(strict=True)
        if any(path.is_relative_to(root) for root in canonical_roots):
            raise ValueError("select an existing private path outside MyOto worktrees")
        return path

    source = private_path(input_file)
    if source.with_name(source.name + ".wal").exists():
        raise ValueError("close the DuckDB database before reading it")
    directory = private_path(output_directory) if output_directory else None
    if duckdb.__version__ != "1.4.4":
        raise ValueError("the OVER adapter requires pinned DuckDB 1.4.4")
    options = {
        "threads": "2", "temp_directory": "", "autoload_known_extensions": "false",
        "autoinstall_known_extensions": "false", "allow_unsigned_extensions": "false",
    }
    try:
        with duckdb.connect(str(source), read_only=True, config=options) as connection:
            # Open only the approved database, then lock down external access
            # before inspecting its schema. Starting with external access off
            # can prevent opening that file on Windows.
            connection.execute("SET enable_external_access = false")
            connection.execute("SET lock_configuration = true")
            if directory is None:
                return adapter.analyze(connection, lambda _row: None)
            output = directory / "over-comparable-evidence-v1.jsonl"
            if output.exists():
                raise ValueError("choose an empty destination")
            with tempfile.TemporaryDirectory(prefix="over-mileage-", dir=directory) as scratch:
                temporary = Path(scratch) / output.name
                with open_private_extract(temporary) as out:
                    record(out, "input_file", {
                        "contract": "over_comparable_evidence_v1",
                        "input_sha256": digest(source),
                        "input_bytes": source.stat().st_size,
                        "relation": "comparable_fact",
                    })
                    summary = adapter.analyze(connection, lambda row: record(out, "plate_pair", row))
                os.link(temporary, output)
            return summary
    except duckdb.Error as error:
        raise ValueError("OVER evidence query failed") from error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("legacy", type=Path, nargs="?")
    parser.add_argument("consolidated", type=Path, nargs="?")
    parser.add_argument("private_output_directory", type=Path, nargs="?")
    parser.add_argument("--audit-extract", type=Path, help="Audit a private JSONL result without reopening SQLite.")
    parser.add_argument("--over-comparable", type=Path, help="Audit the private OVER comparable DuckDB.")
    parser.add_argument("--over-output", type=Path, help="Existing private output directory; omit for aggregate-only mode.")
    args = parser.parse_args()
    try:
        repository = Path(__file__).resolve().parents[2]
        trees = subprocess.check_output(["git", "-C", str(repository), "worktree", "list", "--porcelain", "-z"])
        roots = [Path(os.fsdecode(line[9:])).resolve() for line in trees.split(b"\0") if line.startswith(b"worktree ")]
        supplied = (args.legacy, args.consolidated, args.private_output_directory)
        if args.over_comparable:
            if args.audit_extract or any(supplied):
                parser.error("use --over-comparable independently of the SQLite or extract modes")
            print(json.dumps(over_comparable(args.over_comparable, args.over_output, [repository, *roots]), indent=2))
            return
        if args.over_output:
            parser.error("--over-output requires --over-comparable")
        if args.audit_extract:
            if any(supplied):
                parser.error("use --audit-extract on its own")
            extract = args.audit_extract.resolve(strict=True)
            if any(extract.is_relative_to(root) for root in [repository, *roots]):
                parser.error("extract must be outside every MyOto worktree")
            print(json.dumps(audit_extract(extract), indent=2))
            return
        if not all(supplied):
            parser.error("provide both SQLite inputs and a private output directory")
        directory = args.private_output_directory.resolve(strict=True)
        if any(directory.is_relative_to(root) for root in [repository, *roots]):
            parser.error("output must be outside every MyOto worktree")
        paths = [args.legacy.resolve(strict=True), args.consolidated.resolve(strict=True)]
        if any(path.is_relative_to(root) for path in paths for root in [repository, *roots]):
            parser.error("inputs must be outside every MyOto worktree")
        if any(path.with_name(path.name + '-wal').exists() for path in paths):
            parser.error('choose closed SQLite inputs with no pending WAL file')
        output = directory / "local-mileage-evidence.jsonl"
        if output.exists():
            parser.error('choose an empty output location for the normalized extract')
        with tempfile.TemporaryDirectory(prefix="mileage-", dir=directory) as scratch:
            temporary = Path(scratch) / output.name
            with closing(open_read(paths[0])) as legacy, closing(open_read(paths[1])) as phase:
                phase.execute("PRAGMA temp_store_directory='" + scratch.replace("'", "''") + "'")
                if phase.execute("PRAGMA temp_store_directory").fetchone()[0] != scratch:
                    raise OSError("private SQLite scratch unavailable")
                phase.execute("PRAGMA temp_store=FILE")
                with open_private_extract(temporary) as out:
                    record(out, "input_files", {
                        "legacy_sha256": digest(paths[0]), "consolidated_sha256": digest(paths[1]),
                        "legacy_bytes": paths[0].stat().st_size, "consolidated_bytes": paths[1].stat().st_size,
                    })
                    summary = study(legacy, phase, out)
            os.link(temporary, output)
        print(json.dumps(summary, indent=2))
    except (OSError, sqlite3.Error, subprocess.CalledProcessError, ImportError, TypeError, ValueError):
        parser.exit(2, "Mileage study failed. Check input schemas, private output permissions and free space.\n")


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


if __name__ == "__main__":
    main()
