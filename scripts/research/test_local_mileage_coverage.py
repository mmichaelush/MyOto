from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import sqlite3
import unittest

spec = spec_from_file_location(
    "mileage_coverage", Path(__file__).with_name("local-mileage-coverage.py")
)
coverage = module_from_spec(spec)
spec.loader.exec_module(coverage)


class ConsolidatedCoverageTest(unittest.TestCase):
    def test_projection_reports_registration_without_road_counts(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.executescript("""
            CREATE TABLE odometer_history (
                license_plate INTEGER, odometer_km INTEGER, observation_date TEXT,
                test_date TEXT, first_on_road TEXT, model_year INTEGER, vin TEXT,
                source_type TEXT, confidence_level TEXT
            );
            INSERT INTO odometer_history VALUES
                (1, 100, '2026-11-15', NULL, '2016-12-01', 2016, NULL,
                  'ministry_last_test_snapshot', NULL),
                (1, 200, '2026-12-01', NULL, '2017-01-01', 2016, NULL,
                  'ministry_last_test_snapshot', NULL),
                (2, 300, '2026-12-01', NULL, '2017-02-30', 2015, NULL,
                  'ministry_last_test_snapshot', NULL),
                (3, 100, NULL, '2023-01-01', '2016-10-01', 2016, NULL,
                  'scanned_vehicle_license', 'document_verified');
        """)
        for view in coverage.consolidated(db).values():
            self.assertEqual(view["ministry_projected_first_registration_rows"], 2)
            self.assertEqual(view["road_entry_status"], "requires_qualified_registry_join")
            self.assertNotIn("positive_on_road_before_2017_plates", view)
            self.assertNotIn("road_date_disagreement_plates", view)
            self.assertEqual(view["different_readings_and_observation_days_plates"], 1)
