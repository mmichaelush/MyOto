import hashlib
import io
import json
import struct
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

import duckdb

from footer import MAX_FOOTER, CompactReader, RangeBudget, decode_footer, fetch_range, inspect_remote, schema_tree
from local_audit import DUCKDB_VERSION, inspect_local, inspect_parts
from manifest_tools import compare, downloads

URL = "https://pub-63c02556dabd4956af9500eb8fe7198c.r2.dev/history/synthetic.parquet"
VERSION = '"synthetic-version"'


def response(status=206, content_range="bytes 20-30/1000", body=b"12345678901", version=VERSION):
    result = MagicMock()
    result.__enter__.return_value = result
    result.status = status
    result.headers = {"Content-Range": content_range, "Content-Length": "11", "ETag": version}
    result.read.return_value = body
    return result


class RangeTests(unittest.TestCase):
    def test_exact_response_and_conditional_etag(self):
        opener = Mock()
        opener.open.return_value = response()
        with patch("footer.urllib.request.build_opener", return_value=opener):
            self.assertEqual(fetch_range(URL, 1000, 20, 30, etag=VERSION), (b"12345678901", VERSION))
        self.assertEqual(opener.open.call_args.args[0].get_header("If-match"), VERSION)

    def test_rejected_responses_do_not_read_body(self):
        for result in (response(status=200), response(content_range="bytes 20-31/1000"),
                       response(version='"changed"'), response(version='W/"synthetic-version"')):
            opener = Mock()
            opener.open.return_value = result
            with patch("footer.urllib.request.build_opener", return_value=opener):
                with self.assertRaises(ValueError):
                    fetch_range(URL, 1000, 20, 30, etag=VERSION)
            result.read.assert_not_called()

    def test_short_response_and_disconnection(self):
        for body, error in ((b"short", ValueError), (ConnectionResetError(), ConnectionResetError)):
            result = response(body=body)
            if isinstance(body, Exception):
                result.read.side_effect = body
            opener = Mock()
            opener.open.return_value = result
            with patch("footer.urllib.request.build_opener", return_value=opener), self.assertRaises(error):
                fetch_range(URL, 1000, 20, 30)

    def test_limits_and_origin(self):
        with self.assertRaises(ValueError):
            fetch_range("https://example.net/any.parquet", 1000, 20, 30)
        with self.assertRaises(TimeoutError):
            fetch_range(URL, 1000, 20, 30, budget=RangeBudget(max_bytes=10))
        with self.assertRaises(TimeoutError):
            RangeBudget(seconds=0).request(lambda: None, 1)
        fetch = Mock(return_value=(struct.pack("<I", MAX_FOOTER + 1) + b"PAR1", VERSION))
        with self.assertRaisesRegex(ValueError, "invalid footer length"):
            inspect_remote({"url": URL, "bytes": 500000}, fetch=fetch)
        fetch.assert_called_once()

    def test_provider_rate_limit_stops_the_run(self):
        from footer import main

        entry = {"url": URL, "bytes": 1, "id": "part-1"}
        for status in (401, 403, 429):
            failure = urllib.error.HTTPError(URL, status, "Synthetic error", {}, io.BytesIO())
            with patch("sys.argv", ["footer.py"]), patch("sys.stdout", new_callable=io.StringIO) as out, \
                    patch("footer.read_manifest", return_value=[entry, {**entry, "id": "part-2"}]), \
                    patch("footer.time.sleep"), patch("footer.inspect_remote", side_effect=failure) as inspect:
                self.assertEqual(main(), 1)
                self.assertEqual([row["outcome"] for row in map(json.loads, out.getvalue().splitlines())],
                                 ["http-error", "deferred-after-provider-or-network-failure"])
                inspect.assert_called_once()


class SchemaTests(unittest.TestCase):
    def test_malformed_schema_tree(self):
        root = {4: "root", 5: 1}
        leaf = {4: "column", 1: 2, 3: 1}
        for schema in ([{**root, 5: 2}, leaf], [root, leaf, leaf],
                       [{**root, 5: 2}, leaf, leaf], [root, {**leaf, 1: 99}],
                       [root, {4: "column", 1: 2}], [root, {**leaf, 6: 99}]):
            with self.subTest(schema=schema), self.assertRaises(ValueError):
                schema_tree(schema)

    def test_duplicate_unselected_compact_field(self):
        with self.assertRaisesRegex(ValueError, "duplicate"):
            CompactReader(bytes.fromhex("150005020000")).fields({})


class LocalDuckDBTests(unittest.TestCase):
    def setUp(self):
        self.assertEqual(duckdb.__version__, DUCKDB_VERSION)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.storage = Path(temp.name)
        self.db = duckdb.connect()
        self.addCleanup(self.db.close)

    def write(self, name, query, expected, dataset="odometer"):
        path = self.storage / f"{name}.parquet"
        self.db.execute(f"COPY ({query}) TO ? (FORMAT PARQUET, ROW_GROUP_SIZE 2048)", [str(path)])
        return path, {
            "id": name, "bytes": path.stat().st_size, "rows": expected, "dataset": dataset,
            "kind": "full" if dataset == "odometer" else "closed", "closed_month": "2026-10",
            "provider_fields": ["mispar_rechev"],
        }

    def footer(self, path):
        with path.open("rb") as stream:
            stream.seek(-8, 2)
            size = int.from_bytes(stream.read(4), "little")
            stream.seek(-8 - size, 2)
            return stream.read(size)

    def test_compare_nested_footer_to_native_duckdb(self):
        path, _ = self.write("nested", """
            SELECT n, date '2016-02-29' AS registered, n::DECIMAL(14, 2) AS precise,
                   {'items': [1, 2], 'also': {'items': 3}} AS nested
            FROM range(5000) t(n)
        """, 5000)
        data = self.footer(path)
        decoded = decode_footer(data)
        native_groups = self.db.execute("""
            SELECT row_group_id, max(row_group_num_rows) FROM parquet_metadata(?) GROUP BY 1 ORDER BY 1
        """, [str(path)]).fetchall()
        self.assertEqual(decoded["rows_by_group"], [row[1] for row in native_groups])
        native_leaves = self.db.execute("""
            SELECT DISTINCT path_in_schema, type FROM parquet_metadata(?)
        """, [str(path)]).fetchall()
        expected = {(name.replace(", ", "."), physical) for name, physical in native_leaves}
        self.assertEqual({(col["name"], col["physical"]) for col in decoded["columns"] if col["physical"]},
                         expected)
        # Change the root element's child count in a compact synthetic footer.
        marker = bytes.fromhex("180d6475636b64625f736368656d611508")
        self.assertIn(marker, data)
        wrong_root = data.replace(marker, marker[:-1] + b"\x0a", 1)
        for invalid in (data[:-3], data + b"\x00", wrong_root):
            with self.assertRaises(ValueError):
                decode_footer(invalid)

    def test_pins_range_version_and_manifest_counts(self):
        path, entry = self.write("range", "SELECT 1 AS x", 1)
        data = self.footer(path)
        trailer = struct.pack("<I", len(data)) + b"PAR1"
        fetch = Mock(side_effect=[(trailer, VERSION), (data, VERSION)])
        result = inspect_remote({**entry, "url": URL}, fetch=fetch, pace=lambda _: None)
        self.assertEqual(result["rows"], 1)
        self.assertEqual(fetch.call_args_list[1].kwargs["etag"], VERSION)
        for rows, version in ((2, VERSION), (1, '"different"')):
            bad = Mock(side_effect=[(trailer, VERSION), (data, version)])
            with self.assertRaises(ValueError):
                inspect_remote({**entry, "url": URL, "rows": rows}, fetch=bad, pace=lambda _: None)

    def test_distinct_plates_cohorts_and_full_file_integrity(self):
        projection = """
            SELECT plate AS mispar_rechev, km AS kilometer_test_aharon, registered AS rishum_rishon_dt,
                   road AS moed_aliya_lakvish, manufactured AS shnat_yitzur
        """
        first, one = self.write("part1", projection + """
            FROM (VALUES ('SYNTHETIC-01', '120', '2016-02-29', '2017-01', '2016'),
                         ('SYNTHETIC-02', NULL, '2015-02-29', '2016-12', '0000'),
                         ('SYNTHETIC-03', '0', '2017-01-01', '2017-01', '2017'))
                t(plate,km,registered,road,manufactured)
        """, 3)
        second, two = self.write("part2", projection + """
            FROM (VALUES ('SYNTHETIC-01', '120', '2016-02-29', '2017-01', '2016'),
                         ('SYNTHETIC-01', '240', '2016-02-29', '2017-01', '2016'),
                         ('SYNTHETIC-04', '1000001', '2016-12', '2016-12', '2016'),
                         ('SYNTHETIC-05', '1.2', '2016-12', '2016-12', '2016'))
                t(plate,km,registered,road,manufactured)
        """, 4)
        report = inspect_parts([first, second], [one, two])
        rows = {(row["axis"], row["cohort"]): row for row in report["coverage"]}
        total = rows["all", "all"]
        self.assertEqual(report["exact_duplicate_rows"], 1)
        self.assertEqual(total["distinct_plates"], 5)
        self.assertEqual(total["distinct_plates_with_multiple_positive_values"], 1)
        self.assertEqual([total[f"odometer_{s}"] for s in ("positive", "zero", "missing", "suspicious", "invalid")],
                         [2, 1, 1, 1, 1])
        self.assertEqual(rows["first_registration_year", "before_2017"]["distinct_plates_with_positive_odometer"], 1)
        self.assertEqual(rows["first_road_year", "before_2017"]["distinct_plates_with_positive_odometer"], 0)
        self.assertEqual(rows["first_registration_year", "unknown"]["rows"], 1)
        self.assertIsNone(report["verified_vehicle_identities"])
        checksum = hashlib.sha256(first.read_bytes()).hexdigest()
        single = inspect_parts([first], [one], expected_sha=checksum, decode=True)
        self.assertTrue(single["parts"][0]["file_sha256_independently_matched"])
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            inspect_local(first, one, "0" * 64)
        def mutate(*_args):
            first.write_bytes(first.read_bytes()[:-1] + b"X")
            return [{"axis": "all", "rows": 3}]
        with patch("local_audit.duckdb_query", side_effect=mutate), self.assertRaisesRegex(ValueError, "changed"):
            inspect_parts([first], [one])

    def test_absent_field_and_exclusive_end(self):
        path, entry = self.write("fleet", """
            SELECT 'SYNTHETIC-01' AS mispar_rechev,
                   timestamptz '2026-10-20 00:00:00+00' AS first_seen,
                   timestamptz '2026-10-21 00:00:00+00' AS last_seen
        """, 1, "fleet")
        before = inspect_parts([path], [entry], as_of="2026-10-20T00:00:00+00:00")
        after = inspect_parts([path], [entry], as_of="2026-10-21T00:00:00+00:00")
        self.assertEqual(before["coverage"][0]["odometer_field_absent"], 1)
        self.assertEqual(before["coverage"][0]["odometer_missing"], 0)
        self.assertEqual(after["coverage"][0]["rows"], 0)

    def test_worker_denies_unapproved_paths(self):
        from local_audit import duckdb_query, literal

        path, _ = self.write("allowed", "SELECT 1 AS x", 1)
        denied, _ = self.write("denied", "SELECT 1 AS x", 1)
        with self.assertRaisesRegex(ValueError, "^DuckDB validation failed$"):
            duckdb_query(f"SELECT * FROM read_parquet({literal(denied)})", [path])


class ManifestTests(unittest.TestCase):
    def test_compare_versions_and_download_inventory(self):
        a = {"id": "a", "dataset": "fleet", "url": URL, "bytes": 1, "rows": 1, "deleted_from_sql": False,
             "first_seen_min": "2026-07-08T01:00:00+00:00", "first_seen_max": "2026-07-08T02:00:00+00:00"}
        b = {**a, "id": "b", "first_seen_min": "2026-07-08T02:00:00+00:00"}
        old = {"objects": [a, {**b, "id": "c", "first_seen_min": None}],
               "sources": [{"dataset": "fleet", "resource_id": "synthetic", "provider_schema": {"fields": ["a"]}}]}
        new = {"objects": [{**a, "bytes": 2, "rows": 2, "deleted_from_sql": True}, b],
               "sources": [{"dataset": "fleet", "resource_id": "synthetic", "provider_schema": {"fields": ["b"]}}]}
        result = compare(old, new)
        self.assertEqual(result["added"], ["b"])
        self.assertEqual(result["removed"], ["c"])
        self.assertEqual(set(result["changed"]["a"]), {"bytes", "rows", "deleted_from_sql"})
        self.assertIn("fleet", result["schema_changes"])
        self.assertEqual(result["overlaps_added"], [{"ids": ["a", "b"], "axis": "first_seen"}])
        out = io.StringIO()
        downloads(new, out)
        self.assertIn("a.parquet,OVER,synthetic,a,", out.getvalue())


if __name__ == "__main__":
    unittest.main()
