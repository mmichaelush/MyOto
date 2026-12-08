"""Synthetic contract tests for the read-only July–December adapter."""

from datetime import date
from importlib import import_module
import json
import os
from pathlib import Path
import sqlite3
import stat
import subprocess
import sys
import tempfile
import unittest

import duckdb

adapter = import_module("over-comparable-evidence")
study = import_module("local-mileage-study")

COLUMNS = """
    plate VARCHAR, july_observation_date DATE, december_observation_date DATE,
    july_provider_capture_epoch_us BIGINT, july_source_snapshot_date DATE,
    december_source_snapshot_date DATE, july_verified_measurement_date DATE,
    december_verified_measurement_date DATE, verified_vin VARCHAR, identity_basis VARCHAR,
    july_reported_latest_test_value_km BIGINT, december_reported_latest_test_value_km BIGINT,
    value_difference_km BIGINT, july_reported_first_registration_date DATE,
    december_reported_first_registration_date DATE, registration_evidence VARCHAR,
    engine_serial_evidence VARCHAR
"""


JULY_DAY = date(2025, 7, 29)
JULY_CAPTURE_US = (JULY_DAY - date(1970, 1, 1)).days * 86_400_000_000


def pair(plate="00001001"):
    return [
        plate, JULY_DAY, date(2025, 12, 1), JULY_CAPTURE_US,
        None, date(2025, 12, 1), None, None, None, "plate_only", 100, 110, 10,
        date(2020, 1, 1), date(2020, 1, 1), "equal", "equal_reported_nonblank_serial",
    ]


class OverEvidenceTest(unittest.TestCase):
    def test_normalized_fields_have_separate_date_and_identity_scopes(self):
        result = adapter.normalized_pair(pair())
        july, dec = result["observations"]
        self.assertEqual(result["plate"], "00001001")
        self.assertEqual(july["observed_on"], "2025-07-29")
        self.assertEqual(july["provider_capture_epoch_us"], JULY_CAPTURE_US)
        self.assertIsNone(july["source_snapshot_date"])
        self.assertIsNone(dec["verified_measurement_date"])
        self.assertEqual(dec["reported_first_registration_date"], "2020-01-01")
        self.assertEqual(result["identity"]["observation_pair"], "plate_only")
        self.assertEqual(result["identity"]["later_registry_corroboration"], "not_in_input")
        self.assertIsNone(result["identity"]["direct_vin"])

    def test_retain_conflicts_without_inferring_the_cause(self):
        row = pair()
        row[11:17] = [99, 100, date(2027, 1, 1), date(2020, 1, 1),
                      "different", "different_reported_nonblank_serial"]
        result = adapter.normalized_pair(row)
        self.assertEqual((result["source_delta_km"], result["computed_delta_km"]), (100, -1))
        self.assertEqual(set(result["quality_flags"]), {
            "source_delta_conflict", "lower_later_value_requires_review",
            "reported_serial_conflict", "reported_first_registration_conflict",
            "registration_after_observation",
        })
        self.assertEqual([x["reported_latest_test_km"] for x in result["observations"]], [100, 99])

    def test_registration_label_disagreement_preserves_typed_dates_and_label(self):
        for label, july, december in (
            ("different", date(2020, 1, 1), date(2020, 1, 1)),
            ("equal", date(2020, 1, 1), date(2020, 1, 2)),
            ("missing", date(2020, 1, 1), date(2020, 1, 1)),
            ("equal", date(2020, 1, 1), None),
        ):
            with self.subTest(label=label, july=july, december=december):
                row = pair()
                row[13:16] = [july, december, label]
                evidence = adapter.normalized_pair(row)
                self.assertIn(
                    "reported_first_registration_label_conflict", evidence["quality_flags"]
                )
                self.assertEqual(
                    "reported_first_registration_conflict" in evidence["quality_flags"],
                    july is not None and december is not None and july != december,
                )
                self.assertEqual(evidence["reported_first_registration_evidence"], label)
                self.assertEqual(
                    [obs["reported_first_registration_date"] for obs in evidence["observations"]],
                    [d.isoformat() if d is not None else None for d in (july, december)],
                )

    def test_provider_utc_capture_day_does_not_become_a_measurement_day(self):
        row = pair()
        capture = (row[1] - date(1970, 1, 1)).days * 86_400_000_000
        for value, flag in (
            (capture, None),
            (capture - 1, "july_provider_capture_utc_day_differs"),
            (None, "july_provider_capture_day_unavailable"),
            (2**63 - 1, "july_provider_capture_day_unavailable"),
        ):
            with self.subTest(value=value):
                row[3] = value
                evidence = adapter.normalized_pair(row)
                self.assertEqual(
                    [f for f in evidence["quality_flags"] if f.startswith("july_provider_capture")],
                    [flag] if flag else [],
                )
                july, december = evidence["observations"]
                self.assertEqual(july["observed_on"], row[1].isoformat())
                self.assertEqual(july["provider_capture_epoch_us"], value)
                self.assertIsNone(july["verified_measurement_date"])
                self.assertIsNone(december["provider_capture_epoch_us"])
                self.assertIsNone(december["verified_measurement_date"])

    def test_same_day_disagreement_is_not_an_ordered_measurement(self):
        row = pair()
        row[2] = row[1]
        result = adapter.normalized_pair(row)
        self.assertIn("observation_order_not_established", result["quality_flags"])
        self.assertTrue(all(x["verified_measurement_date"] is None for x in result["observations"]))
        self.assertEqual(result["computed_delta_km"], 10)

    def test_lower_value_label_requires_an_established_observation_order(self):
        for december, expected in (
            (date(2025, 12, 1), "lower_later_value_requires_review"),
            (date(2025, 7, 29), "lower_comparison_value_with_unresolved_order"),
            (date(2025, 7, 28), "lower_comparison_value_with_unresolved_order"),
        ):
            with self.subTest(december=december):
                row = pair()
                row[2] = december
                row[11:13] = [99, -1]
                result = adapter.normalized_pair(row)
                self.assertEqual(result["computed_delta_km"], -1)
                self.assertEqual(
                    [obs["reported_latest_test_km"] for obs in result["observations"]],
                    [100, 99],
                )
                flags = result["quality_flags"]
                self.assertIn(expected, flags)
                if december <= row[1]:
                    self.assertIn("observation_order_not_established", flags)
                    self.assertNotIn("lower_later_value_requires_review", flags)
                else:
                    self.assertNotIn("observation_order_not_established", flags)
                    self.assertNotIn("lower_comparison_value_with_unresolved_order", flags)

    def test_unlinked_upgrades_fail_closed(self):
        for index, value in ((6, date(2024, 1, 1)), (8, "SYNTHETIC"), (9, "registry_corroborated")):
            with self.subTest(index=index):
                row = pair()
                row[index] = value
                with self.assertRaises(ValueError):
                    adapter.normalized_pair(row)

    def test_aggregate_and_guarded_extract(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            db = root / "fixture.duckdb"
            with duckdb.connect(str(db)) as conn:
                conn.execute(f"CREATE TABLE comparable_fact ({COLUMNS})")
                insert = "INSERT INTO comparable_fact VALUES (" + ",".join(["?"] * 17) + ")"
                conn.execute(insert, pair())
                same = pair("00001002")
                same[11:13] = [100, 0]
                conn.execute(insert, same)
                contradictory = pair("00001003")
                contradictory[11:13] = [100, 11]
                conn.execute(insert, contradictory)
            baseline = db.read_bytes()
            summary = study.over_comparable(db, None, [])
            self.assertEqual(summary, {
                **dict.fromkeys(adapter.COUNTER_KEYS, 0),
                "source_rows": 3,
                "skipped_unchanged_rows": 1,
                "source_exact_plate_keys": 3,
                "candidate_rows": 2,
                "increases": 1,
                "zero": 1,
                "source_delta_conflict": 1,
            })
            self.assertEqual(list(root.glob("*.jsonl")), [])
            self.assertNotIn("00001001", str(summary))
            self.assertEqual(study.over_comparable(db, root, []), summary)
            result = root / "over-comparable-evidence-v1.jsonl"
            rows = [json.loads(line) for line in result.read_text().splitlines()]
            self.assertEqual([r["kind"] for r in rows], ["input_file", "plate_pair", "plate_pair"])
            self.assertEqual(len(rows[0]["input_sha256"]), 64)
            with self.assertRaises(ValueError):
                study.over_comparable(db, root, [])
            with self.assertRaises(ValueError):
                study.over_comparable(db, None, [root])
            self.assertEqual(db.read_bytes(), baseline)

            scratch = root / "nested"
            scratch.mkdir()
            with self.assertRaises(ValueError):
                study.over_comparable(db, None, [scratch / ".."])

    def test_rejects_duplicate_plate_keys_before_emitting_even_when_rows_are_filtered(self):
        original = pair()
        contradictory = pair()
        contradictory[11:13] = [90, -10]
        unchanged = pair()
        unchanged[11:13] = [100, 0]
        for case, duplicate in (
            ("identical changed", original),
            ("conflicting changed", contradictory),
            ("changed plus unchanged", unchanged),
        ):
            with self.subTest(case=case), duckdb.connect() as conn:
                conn.execute(f"CREATE TABLE comparable_fact ({COLUMNS})")
                insert = "INSERT INTO comparable_fact VALUES (" + ",".join(["?"] * 17) + ")"
                conn.executemany(insert, [pair("00001002"), original, duplicate])
                emitted = []
                with self.assertRaisesRegex(ValueError, "unique exact plate keys"):
                    adapter.analyze(conn, emitted.append)
                self.assertEqual(emitted, [])

    def test_rejects_asserted_upgrades_even_on_unchanged_pairs(self):
        for index, value in (
            (6, date(2024, 1, 1)),
            (7, date(2024, 1, 1)),
            (8, "SYNTHETIC"),
            (9, "registry_corroborated"),
            (9, None),
        ):
            with self.subTest(index=index, value=value), duckdb.connect() as conn:
                conn.execute(f"CREATE TABLE comparable_fact ({COLUMNS})")
                insert = "INSERT INTO comparable_fact VALUES (" + ",".join(["?"] * 17) + ")"
                unchanged = pair("00001002")
                unchanged[11:13] = [100, 0]
                unchanged[index] = value
                conn.executemany(insert, [pair(), unchanged])
                emitted = []
                with self.assertRaisesRegex(ValueError, "not a verified VIN or measurement-date source"):
                    adapter.analyze(conn, emitted.append)
                self.assertEqual(emitted, [])

    def test_rejected_comparable_table_keeps_input_and_does_not_write_extract(self):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            db = root / "fixture.duckdb"
            output = root / "extracts"
            output.mkdir()
            unchanged = pair()
            unchanged[11:13] = [100, 0]
            with duckdb.connect(str(db)) as conn:
                conn.execute(f"CREATE TABLE comparable_fact ({COLUMNS})")
                insert = "INSERT INTO comparable_fact VALUES (" + ",".join(["?"] * 17) + ")"
                conn.executemany(insert, [pair(), unchanged])
            baseline = db.read_bytes()
            for destination in (None, output):
                with self.assertRaisesRegex(ValueError, "unique exact plate keys"):
                    study.over_comparable(db, destination, [])
            self.assertEqual(list(output.iterdir()), [])
            self.assertEqual(db.read_bytes(), baseline)

    def test_retains_two_exact_plate_keys_without_inferred_aliases(self):
        with duckdb.connect() as conn:
            conn.execute(f"CREATE TABLE comparable_fact ({COLUMNS})")
            insert = "INSERT INTO comparable_fact VALUES (" + ",".join(["?"] * 17) + ")"
            conn.executemany(insert, [pair("00001001"), pair("1001")])
            emitted = []
            self.assertEqual(adapter.analyze(conn, emitted.append), {
                **dict.fromkeys(adapter.COUNTER_KEYS, 0),
                "source_rows": 2,
                "source_exact_plate_keys": 2,
                "candidate_rows": 2,
                "increases": 2,
            })
            self.assertEqual({row["plate"] for row in emitted}, {"00001001", "1001"})
            self.assertTrue(all(row["identity"]["observation_pair"] == "plate_only" for row in emitted))

    def test_zero_candidate_summary_omits_no_quality_categories(self):
        with duckdb.connect() as conn:
            conn.execute(f"CREATE TABLE comparable_fact ({COLUMNS})")
            insert = "INSERT INTO comparable_fact VALUES (" + ",".join(["?"] * 17) + ")"
            unchanged = pair()
            unchanged[11:13] = [100, 0]
            conn.execute(insert, unchanged)
            emitted = []
            self.assertEqual(adapter.analyze(conn, emitted.append), {
                **dict.fromkeys(adapter.COUNTER_KEYS, 0),
                "source_rows": 1,
                "source_exact_plate_keys": 1,
                "candidate_rows": 0,
                "skipped_unchanged_rows": 1,
            })
            self.assertEqual(emitted, [])

    def test_views_are_not_read_as_input(self):
        with duckdb.connect() as conn:
            conn.execute("CREATE VIEW comparable_fact AS SELECT 1 AS plate")
            with self.assertRaises(ValueError):
                adapter.analyze(conn, self.fail)


@unittest.skipUnless(os.name == "posix", "POSIX permission bits do not verify Windows ACLs")
class PrivateExtractModeTest(unittest.TestCase):
    def run_cli(self, args, expected=0):
        result = subprocess.run(
            [sys.executable, "-B", str(Path(study.__file__).resolve()), *map(str, args)],
            capture_output=True,
            text=True,
            check=False,
            umask=0o022,
        )
        self.assertEqual(result.returncode, expected, result.stderr)
        return result

    def assert_private_publication(self, args, path, synthetic_value):
        result = self.run_cli(args)
        self.assertIsInstance(json.loads(result.stdout), dict)
        self.assertNotIn(synthetic_value, result.stdout)
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        contents = path.read_bytes()
        self.assertIn(synthetic_value.encode(), contents)
        self.run_cli(args, expected=2)
        self.assertEqual(path.read_bytes(), contents)
        self.assertEqual(list(path.parent.iterdir()), [path])

    def test_sqlite_cli_publishes_owner_only_extract_without_clobbering(self):
        vin = "ZZZAB23D5PX456789"  # Synthetic fixture only.
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            legacy, phase = root / "legacy.sqlite", root / "phase.sqlite"
            output = root / "output"
            output.mkdir()
            with sqlite3.connect(legacy) as conn:
                conn.executescript("""
                    CREATE TABLE mileage_history (mispar_rechev INT, kilometer_test_aharon TEXT,
                        rishum_rishon_dt TEXT);
                    CREATE TABLE vehicles (plate INTEGER PRIMARY KEY, shnat_yitzur INT,
                        moed_aliya_lakvish TEXT, misgeret TEXT, category TEXT, sug_yevu TEXT,
                        sug_degem TEXT, tozeret_cd TEXT, degem_cd TEXT, bitul_dt TEXT,
                        mivchan_acharon_dt TEXT);
                    INSERT INTO mileage_history VALUES (10,'200','2017-01-01');
                """)
                conn.execute("INSERT INTO vehicles VALUES (10,2016,'2016-6',?,'private',"
                             "NULL,NULL,NULL,NULL,NULL,NULL)", (vin,))
            with sqlite3.connect(phase) as conn:
                conn.executescript("""
                    CREATE TABLE odometer_history (license_plate INT, vin TEXT, odometer_km INT,
                        test_date TEXT, observation_date TEXT, source_id TEXT, source_type TEXT,
                        first_on_road TEXT);
                    CREATE TABLE vehicle_observations (plate INT, vin TEXT, observed_on TEXT,
                        source_id TEXT, date_kind TEXT, first_on_road TEXT, vehicle_type TEXT,
                        model_year INT);
                    CREATE TABLE sources (source_id TEXT, evidence_kind TEXT);
                    INSERT INTO sources VALUES ('mileage','ministry_last_test_snapshot');
                """)
                conn.execute("INSERT INTO odometer_history VALUES "
                             "(10,?,200,NULL,'2026-11-15','mileage',?,'2017-01-01')",
                             (vin, study.MINISTRY))
            self.assert_private_publication(
                [legacy, phase, output], output / "local-mileage-evidence.jsonl", vin
            )
            failed_output = root / "failed-output"
            failed_output.mkdir()
            self.run_cli([legacy, legacy, failed_output], expected=2)
            self.assertEqual(list(failed_output.iterdir()), [])

    def test_over_cli_publishes_owner_only_extract_and_aggregate_mode_creates_none(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            db, output = root / "fixture.duckdb", root / "output"
            output.mkdir()
            with duckdb.connect(str(db)) as conn:
                conn.execute(f"CREATE TABLE comparable_fact ({COLUMNS})")
                placeholders = ",".join(["?"] * 17)
                conn.execute(f"INSERT INTO comparable_fact VALUES ({placeholders})", pair())
            args = ["--over-comparable", db]
            summary = json.loads(self.run_cli(args).stdout)
            self.assertEqual(summary["candidate_rows"], 1)
            self.assertEqual(list(output.iterdir()), [])
            self.assertEqual({item.name for item in root.iterdir()}, {"fixture.duckdb", "output"})
            self.assert_private_publication(
                [*args, "--over-output", output], output / "over-comparable-evidence-v1.jsonl",
                pair()[0],
            )
