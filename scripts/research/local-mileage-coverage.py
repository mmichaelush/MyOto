"""Produce aggregate-only odometer evidence from recovered SQLite research sources."""

import argparse
import json
from pathlib import Path
from contextlib import closing
import sqlite3


def iso_day(column):
    return f"""CASE WHEN {column} LIKE '____-__-__'
        AND date({column}, '+0 days') = {column} THEN {column} END"""


def reading(column):
    return f"""CASE WHEN length(trim({column})) BETWEEN 1 AND 12
        AND trim({column}) NOT GLOB '*[^0-9]*'
        THEN CAST(trim({column}) AS INTEGER) END"""


def summarize(connection, sql):
    return dict(connection.execute(sql).fetchone())


def legacy(connection):
    # The recovered vehicles table has at most one row for each plate.
    # A matching registry row supplies cohort context only.
    return summarize(connection, f"""
        WITH source AS (
            SELECT m.mispar_rechev AS plate,
                   {reading('m.kilometer_test_aharon')} AS km,
                   NULLIF(trim(m.kilometer_test_aharon), '') AS raw_km,
                   {iso_day('m.rishum_rishon_dt')} AS registration,
                   CASE WHEN v.shnat_yitzur BETWEEN 1900 AND 2100
                        THEN v.shnat_yitzur END AS manufacture_year,
                   trim(v.moed_aliya_lakvish) AS road,
                   v.plate IS NOT NULL AS registry_match
            FROM mileage_history AS m LEFT JOIN vehicles AS v
                 ON m.mispar_rechev = v.plate
        ), cohorts AS (
            SELECT *, CASE
                WHEN road GLOB '[0-9][0-9][0-9][0-9]'
                THEN substr(road, 1, 4)
                WHEN road GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]'
                    AND substr(road, 5, 2) BETWEEN '01' AND '12'
                THEN substr(road, 1, 4)
                WHEN road GLOB '[0-9][0-9][0-9][0-9]-[1-9]'
                THEN substr(road, 1, 4)
                WHEN road GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
                    AND substr(road, 6, 2) BETWEEN '01' AND '12'
                THEN substr(road, 1, 4)
                END AS road_year
            FROM source
        ), plates AS (
            SELECT plate, count(*) AS rows, sum(raw_km IS NULL) AS missing,
                   sum(raw_km IS NOT NULL AND km IS NULL) AS invalid,
                   sum(km = 0) AS zero, sum(km > 0) AS positive,
                   sum(km > 1000000) AS above_million,
                   min(km) FILTER (WHERE km > 0) AS min_positive,
                   max(km) AS max_km, max(registry_match) AS registry_match,
                   min(registration) AS first_reg_min, max(registration) AS first_reg_max,
                   max(manufacture_year) AS manufacture_year,
                   max(road_year) FILTER (WHERE road_year BETWEEN '1900' AND '2100') AS road_year
            FROM cohorts GROUP BY plate
        )
        SELECT sum(rows) AS rows, sum(missing) AS blank_reading_rows,
               sum(invalid) AS malformed_reading_rows, sum(zero) AS zero_reading_rows,
               sum(positive) AS positive_reading_rows, sum(above_million) AS above_million_rows,
               count(plate) AS plates, count(plate) FILTER (WHERE rows > 1) AS repeated_plates,
               count(plate) FILTER (WHERE positive > 0) AS positive_plates,
               count(plate) FILTER (WHERE min_positive < max_km) AS different_readings_plates,
               count(plate) FILTER (WHERE first_reg_min <> first_reg_max) AS conflicting_registration_plates,
               count(plate) FILTER (WHERE first_reg_min IS NULL) AS unknown_registration_plates,
               count(plate) FILTER (WHERE first_reg_max < '2017-01-01') AS registered_before_2017_plates,
               count(plate) FILTER (WHERE first_reg_max < '2017-01-01' AND positive > 0)
                   AS positive_registered_before_2017_plates,
               count(plate) FILTER (WHERE registry_match) AS matched_registry_plates,
               count(plate) FILTER (WHERE manufacture_year < 2017 AND positive > 0)
                   AS positive_manufactured_before_2017_plates,
               count(plate) FILTER (WHERE road_year < '2017' AND positive > 0)
                   AS positive_on_road_before_2017_plates,
               count(plate) FILTER (WHERE manufacture_year IS NULL AND positive > 0)
                   AS positive_unknown_manufacture_plates,
               count(plate) FILTER (WHERE road_year IS NULL AND positive > 0)
                   AS positive_unknown_road_entry_plates
        FROM plates
    """)


def consolidated(connection):
    cohorts = {}
    for scope in ("all", "ministry"):
        predicate = "WHERE source_type = 'ministry_last_test_snapshot'" if scope == "ministry" else ""
        cohorts[scope] = summarize(connection, f"""
        WITH source AS (
            SELECT license_plate AS plate, {reading('odometer_km')} AS km,
                   {iso_day('observation_date')} AS seen,
                   {iso_day('test_date')} AS candidate_test,
                   {iso_day('first_on_road')} AS road,
                   model_year, nullif(upper(trim(vin)), '') AS vin,
                   source_type, confidence_level
            FROM odometer_history {predicate}
        ), plates AS (
            SELECT plate, count(*) AS rows, count(vin) AS vin_rows,
                   sum(km > 0) AS positive_rows, count(seen) AS seen_rows,
                   count(*) FILTER (WHERE candidate_test IS NOT NULL AND km > 0
                       AND source_type = 'scanned_vehicle_license'
                       AND confidence_level = 'document_verified') AS document_dated_rows,
                   count(*) FILTER (WHERE km > 0 AND seen IS NOT NULL AND length(vin) = 17
                       AND vin NOT GLOB '*[^A-HJ-NPR-Z0-9]*') AS vin_link_rows,
                   min(vin) FILTER (WHERE km > 0 AND seen IS NOT NULL) AS min_seen_vin,
                   max(vin) FILTER (WHERE km > 0 AND seen IS NOT NULL) AS max_seen_vin,
                   count(*) FILTER (WHERE km > 0 AND seen IS NOT NULL) AS dated_positive_rows,
                   count(candidate_test) AS candidate_test_rows,
                   min(km) FILTER (WHERE km > 0) AS min_positive,
                   max(km) AS max_km,
                   min(km) FILTER (WHERE seen IS NOT NULL AND km > 0) AS min_seen_km,
                   max(km) FILTER (WHERE seen IS NOT NULL AND km > 0) AS max_seen_km,
                   min(seen) FILTER (WHERE km > 0) AS first_seen,
                   max(seen) FILTER (WHERE km > 0) AS last_seen,
                   min(km) FILTER (WHERE candidate_test IS NOT NULL AND km > 0) AS min_test_km,
                   max(km) FILTER (WHERE candidate_test IS NOT NULL AND km > 0) AS max_test_km,
                   min(candidate_test) FILTER (WHERE km > 0) AS first_candidate_test,
                   max(candidate_test) FILTER (WHERE km > 0) AS last_candidate_test,
                   max(road) FILTER (WHERE km > 0) AS road,
                   min(road) FILTER (WHERE km > 0) AS first_road,
                   max(model_year) FILTER (WHERE km > 0 AND model_year BETWEEN 1900 AND 2100)
                       AS model_year
            FROM source GROUP BY plate
        )
        SELECT sum(rows) AS rows, sum(positive_rows) AS positive_rows, sum(vin_rows) AS vin_rows,
               sum(seen_rows) AS observation_date_rows, sum(candidate_test_rows) AS candidate_test_rows,
               sum(document_dated_rows) AS document_dated_rows,
               count(plate) AS plates, count(plate) FILTER (WHERE positive_rows > 0) AS positive_plates,
               count(plate) FILTER (WHERE rows > 1) AS repeated_plates,
               count(plate) FILTER (WHERE min_positive < max_km) AS different_readings_plates,
               count(plate) FILTER (WHERE first_seen < last_seen AND min_seen_km < max_seen_km)
                   AS different_readings_and_observation_days_plates,
               count(plate) FILTER (WHERE first_seen < last_seen AND min_seen_km < max_seen_km
                    AND vin_link_rows = dated_positive_rows AND min_seen_vin = max_seen_vin)
                   AS repeated_plate_candidates_with_matching_vin_shape,
               count(plate) FILTER (WHERE first_seen < last_seen AND min_seen_km < max_seen_km
                    AND first_road = road AND road < '2017-01-01')
                   AS repeated_readings_pre_2017_road_entry,
               count(plate) FILTER (WHERE first_road <> road) AS road_date_disagreement_plates,
               count(plate) FILTER (
                   WHERE first_candidate_test < last_candidate_test AND min_test_km < max_test_km
               ) AS different_readings_and_candidate_test_days_plates,
               count(plate) FILTER (WHERE first_road = road AND road < '2017-01-01') AS positive_on_road_before_2017_plates,
               count(plate) FILTER (WHERE model_year < 2017) AS positive_model_year_before_2017_plates
        FROM plates
        """)
    return cohorts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("layout", choices=["legacy", "consolidated"])
    parser.add_argument("sqlite_file", type=Path)
    args = parser.parse_args()
    try:
        path = args.sqlite_file.resolve(strict=True)
        repository = Path(__file__).resolve().parents[2]
        if path.is_relative_to(repository):
            parser.error("select an input outside the repository")
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as connection:
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA query_only=ON")
            connection.execute("PRAGMA trusted_schema=OFF")
            connection.execute("PRAGMA cache_size=-65536")
            connection.execute("BEGIN")
            result = {"legacy": legacy, "consolidated": consolidated}[args.layout](connection)
        print(json.dumps(result, indent=2))
    except (OSError, sqlite3.Error):
        parser.exit(2, "Unable to audit the selected SQLite layout in read-only mode.\n")


if __name__ == "__main__":
    main()
