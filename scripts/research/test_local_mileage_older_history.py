"""Synthetic bounded sidecar tests; no source rows or real vehicle identifiers."""

from datetime import date
from importlib import import_module
import unittest

import duckdb


history = import_module("older-mileage-history")


class OlderMileageHistoryTest(unittest.TestCase):
    def setUp(self):
        self.db = duckdb.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("""
            CREATE TABLE observations (
                plate VARCHAR, observation_date DATE, source_label VARCHAR,
                latest_test_value_km BIGINT, reported_first_registration_date DATE,
                source_vin_present BOOLEAN, verified_measurement_date DATE,
                verified_vin VARCHAR, identity_basis VARCHAR
            );
            CREATE TABLE registry_evidence (
                plate VARCHAR, first_road_date_lower DATE, first_road_date_upper DATE,
                first_road_authority VARCHAR, registry_snapshot_date DATE,
                registry_vin_present BOOLEAN, november_vin_corroborated_registry_only BOOLEAN,
                distinct_matching_catalog_dates INTEGER, distinct_matching_catalog_sources INTEGER
            )
        """)
        for (seen, (_, source)), km in zip(history.SOURCES.items(), [200, 200, 100]):
            self.db.execute(
                "INSERT INTO observations VALUES ('00001', ?, ?, ?, ?, true, NULL, NULL, 'plate_only')",
                [seen, source, km, date(2020, 1, 1)],
            )
        self.db.execute(
            "INSERT INTO registry_evidence VALUES ('00001', ?, ?, ?, ?, true, true, 2, 2)",
            [date(2010, 1, 1), date(2010, 12, 31), history.REGISTRY_SOURCE, history.REGISTRY_DAY],
        )

    def test_later_registry_context_does_not_upgrade_readings(self):
        result = history.local_history_report(self.db, "00001")
        self.assertNotIn("plate", result)
        self.assertEqual(result["registry_context"]["identity"], "later_registry_corroborated")
        self.assertFalse(result["registry_context"]["applies_to_mileage_identity"])
        self.assertEqual(result["verified_measurements"], [])
        observations = result["observations"]
        self.assertEqual([o["reported_latest_test_km"] for o in observations], [200, 200, 100])
        self.assertEqual([o["source_role"] for o in observations], ["july", "november", "december"])
        self.assertTrue(all(o["identity"] == "plate_only" for o in observations))
        self.assertTrue(all(o["source_reported_test_day"] is None for o in observations))
        self.assertTrue(all(o["verified_measurement_day"] is None for o in observations))
        self.assertEqual(observations[0]["source_reported_first_registration_day"], "2020-01-01")
        self.assertEqual(result["registry_context"]["reported_first_road_day_range"], ["2010-01-01", "2010-12-31"])

    def test_refuses_unsupported_measurement_or_identity(self):
        for column, value in [
            ("verified_measurement_date", date(2025, 1, 1)),
            ("verified_vin", "SYNTHETIC"),
            ("identity_basis", "registry_corroborated"),
        ]:
            with self.subTest(column=column):
                self.db.execute("BEGIN")
                try:
                    self.db.execute(f"UPDATE observations SET {column}=? WHERE observation_date=?", [value, history.REGISTRY_DAY])
                    with self.assertRaisesRegex(ValueError, "unsupported mileage"):
                        history.local_history_report(self.db, "00001")
                finally:
                    self.db.execute("ROLLBACK")

    def test_refuses_missing_or_duplicate_rows(self):
        self.assertIsNone(history.local_history_report(self.db, "00002"))
        self.db.execute("INSERT INTO observations SELECT * FROM observations LIMIT 1")
        with self.assertRaisesRegex(ValueError, "one observation per sidecar date"):
            history.local_history_report(self.db, "00001")

    def test_refuses_unsubstantiated_later_identity_label(self):
        self.db.execute("UPDATE registry_evidence SET distinct_matching_catalog_sources=1")
        with self.assertRaisesRegex(ValueError, "unsupported later registry"):
            history.local_history_report(self.db, "00001")
