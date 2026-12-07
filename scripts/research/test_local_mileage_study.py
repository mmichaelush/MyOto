import io
import json
import importlib.util
from pathlib import Path
import sqlite3
import tempfile
import unittest
from collections import defaultdict
from datetime import date

spec = importlib.util.spec_from_file_location(
    "study", Path(__file__).with_name("local-mileage-study.py")
)
study = importlib.util.module_from_spec(spec)
spec.loader.exec_module(study)

# Fictional values for syntax/relationship tests. No source records in CI.
A = "ZZZAB23D5PX456789"
B = "ZZZAB23D5PX456788"


def mileage(vin, km=100, day="2026-11-15"):
    return {"vin": vin, "odometer_km": km, "observation_date": day, "source_id": "mileage"}


def registry(vin, when="2026-11-15", source="registry"):
    return {"vin": vin, "observed_on": when, "date_kind": "snapshot_date", "source_id": source}


class IdentityTest(unittest.TestCase):
    def test_vin_placeholders_and_repetitions(self):
        for value in ("0"*17, "A"*17, "AB"*8+"A", "12345678901234567",
                      "SYNTHETC123456789", "TESTABC1234567890", "ZZZ12345600000000", "X"):
            self.assertIsNone(study.vin_key(value), value)
        self.assertEqual(study.vin_key(A.lower().center(19)), A)

    def test_alias_lookup_handles_ascii_whitespace_and_rejects_unicode(self):
        self.assertIsNone(study.vin_key("ß" + A[2:]))
        with sqlite3.connect(":memory:") as db:
            db.row_factory = sqlite3.Row
            db.execute("CREATE TABLE registry (id INTEGER, vin TEXT)")
            db.executemany("INSERT INTO registry VALUES (?,?)",
                           [(1, A), (2, "\t" + A.lower() + "\r")])
            hits = study.aliases(db, "SELECT * FROM registry", "vin", {A})
            self.assertEqual({row["id"] for row in hits}, {1, 2})

    def test_cross_source_identity_and_conflict(self):
        self.assertEqual(study.identity([mileage(A)], [registry(A)], None, {}, {}, {}),
                         "registry_corroborated")
        self.assertEqual(study.identity([mileage(A)], [registry(A, source="mileage")],
                                        None, {}, {}, {}), "consistent_uncorroborated")
        self.assertEqual(study.identity([mileage(A)], [registry(B)], None, {}, {}, {}),
                         "conflicting_vins")
        self.assertEqual(study.identity([mileage(A), mileage("0"*17)], [registry(A)],
                                        None, {}, {}, {}), "plate_only")

    def test_external_plate_alias_is_not_automatically_verified(self):
        plates = {A: {10, 20}}
        observations = {A: {10: {date(2026, 1, 1)}, 20: {date(2026, 2, 1)}}}
        current = {10: {A}, 20: {A}}
        check = lambda: study.identity([mileage(A)], [registry(A)], None, plates, observations, current)
        self.assertEqual(check(), "possible_plate_change")
        current[20].add(B)
        self.assertEqual(check(), "multi_plate_conflicting_link")
        observations[A][20].add(date(2026, 1, 1))
        self.assertEqual(check(), "multi_plate_overlap")
        observations[A][20].clear()
        self.assertEqual(check(), "multi_plate_undated")


class CoverageTest(unittest.TestCase):
    def test_road_ranges_exclude_conflicts(self):
        intervals = [study.road_date("2016"), study.road_date("2016-9")]
        self.assertEqual(study.interval_status(intervals), "before_2017")
        self.assertEqual(study.interval_status(intervals + [study.road_date("2017-01-01")]), "conflict")
        self.assertEqual(study.interval_status([study.road_date("201601"), study.road_date("2016-1")]),
                         "before_2017")
        self.assertIsNone(study.road_date("2016-13"))

    def test_pairs_collect_observations_and_skip_same_day_conflicts(self):
        rows = [mileage(A, 100), mileage(A, 90, "2026-12-01"),
                mileage(A, 0, "2026-12-02"), mileage(A, 800, "2026-02-30")]
        observed, pairs = study.observed_pairs(rows)
        self.assertEqual(len(observed), 2)
        self.assertEqual(list(pairs.values()), [-10])
        self.assertEqual(study.observed_pairs(rows + [mileage(A, 101)])[1], {})

    def test_full_reconciliation(self):
        legacy, phase = sqlite3.connect(":memory:"), sqlite3.connect(":memory:")
        self.addCleanup(legacy.close)
        self.addCleanup(phase.close)
        legacy.row_factory = phase.row_factory = sqlite3.Row
        legacy.executescript("""
            CREATE TABLE mileage_history (mispar_rechev INT, kilometer_test_aharon TEXT, rishum_rishon_dt TEXT);
            CREATE TABLE vehicles (plate INTEGER PRIMARY KEY, shnat_yitzur INT, moed_aliya_lakvish TEXT,
                misgeret TEXT, category TEXT, sug_yevu TEXT, sug_degem TEXT, tozeret_cd TEXT,
                degem_cd TEXT, bitul_dt TEXT, mivchan_acharon_dt TEXT);
            INSERT INTO mileage_history VALUES (10,'200','2017-01-01');
        """)
        legacy.execute("INSERT INTO vehicles VALUES (10,2016,'2016-6',?,'private',NULL,NULL,NULL,NULL,NULL,NULL)", (A,))
        phase.executescript("""
            CREATE TABLE odometer_history
                (license_plate INT, vin TEXT, odometer_km INT, test_date TEXT, observation_date TEXT,
                 source_id TEXT, source_type TEXT, first_on_road TEXT);
            CREATE TABLE vehicle_observations
                (plate INT, vin TEXT, observed_on TEXT, source_id TEXT, date_kind TEXT,
                 first_on_road TEXT, vehicle_type TEXT, model_year INT);
            CREATE TABLE sources (source_id TEXT, evidence_kind TEXT);
            INSERT INTO sources VALUES ('registry','registry'), ('mileage','ministry_last_test_snapshot');
        """)
        phase.executemany("INSERT INTO odometer_history VALUES (10,?,?,NULL,?,'mileage',?,'2017-01-01')",
                          [(A, 200, "2026-11-15", study.MINISTRY), (A, 180, "2026-12-01", study.MINISTRY)])
        phase.execute("INSERT INTO vehicle_observations VALUES (10,?,'2026-11-15','registry','snapshot_date','2016-6','private',2016)", (A,))
        out = io.StringIO()
        result = study.study(legacy, phase, out)
        cohort = result["cohorts"]["older_road_repeated_plate_join"]
        self.assertEqual(cohort["plates"], 1)
        self.assertEqual(cohort["identity_registry_corroborated"], 1)
        self.assertEqual(cohort["all_road_conflict"], 1)
        self.assertEqual(result["confirmed_measurement_dates"], 0)
        self.assertEqual(result["cohorts"]["repeated"]["nov_dec_decreased"], 1)
        with tempfile.TemporaryDirectory() as root:
            extract = Path(root) / 'synthetic.jsonl'
            extract.write_text(out.getvalue(), encoding='utf-8')
            followup = study.audit_extract(extract)
        self.assertEqual(followup['previous_road_registration_comparison']['uncontested_road_plates'], 0)
        self.assertEqual(followup['legacy_and_consolidated_date_comparison']['older_repeat_rows_equal_legacy_registration'], 2)
        self.assertEqual(followup['repeated_plates_with_values_at_most_one_million']['older_road_repeated_plates'], 1)
        qualified = followup['qualified_older_cohorts']['older_road_repeated']
        self.assertEqual(qualified['independent_road_before_2017'], 1)
        self.assertEqual(qualified['corroborated_identity_and_older_road'], 1)
        self.assertEqual(followup['november_december_pair']['changed'], 1)
        self.assertIn('"first_road_field_lineage": "rishum_rishon_dt"', out.getvalue())
        self.assertIn('"measurement_date": null', out.getvalue())

        # A third positive observation with a repeated value still participates
        # in identity assessment, even though it adds no distinct value.
        phase.execute(
            "INSERT INTO odometer_history VALUES "
            "(10,NULL,200,'2026-07-20','2026-07-29','mileage',?,'2017-01-01')",
            (study.MINISTRY,),
        )
        for july_km, observations, identity in (
            (200, 3, "plate_only"),
            (0, 2, "registry_corroborated"),
        ):
            with self.subTest(july_km=july_km):
                phase.execute(
                    "UPDATE odometer_history SET odometer_km=? WHERE observation_date='2026-07-29'",
                    (july_km,),
                )
                out = io.StringIO()
                result = study.study(legacy, phase, out)
                cohort = result["cohorts"]["older_road_repeated_plate_join"]
                self.assertEqual(cohort["plates"], 1)
                self.assertEqual(cohort["repeated_unambiguous_dates"], 1)
                self.assertEqual(result["observations_per_repeat_plate"], {observations: 1})
                self.assertEqual(result["different_values_per_repeat_plate"], {2: 1})
                self.assertEqual(cohort.get("identity_plate_only", 0), int(july_km > 0))
                self.assertEqual(
                    cohort.get("identity_registry_corroborated", 0), int(july_km == 0)
                )
                self.assertEqual(result["confirmed_measurement_dates"], 0)
                records = [json.loads(line) for line in out.getvalue().splitlines()]
                evidence = [row for row in records if row["kind"] == "odometer_observation"]
                self.assertEqual(len(evidence), 3)
                self.assertTrue(all(row["measurement_date"] is None for row in evidence))
                july = next(row for row in evidence if row["observation_day"] == "2026-07-29")
                self.assertEqual(july["reported_measurement_date_candidate"], "2026-07-20")
                self.assertEqual(july["first_registration_date"], "2017-01-01")
                self.assertIsNone(july["first_road_interval"])
                assessment = next(row for row in records if row["kind"] == "plate_assessment")
                self.assertEqual(assessment["identity"], identity)


if __name__ == "__main__":
    unittest.main()
