import argparse
import hashlib
import json
import re
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path

if sys.argv[1:] != ["--worker"]:
    from footer import MAX_FOOTER, compare_catalog, decode_footer, read_manifest

DUCKDB_VERSION = "1.4.4"
ROLES = {
    "vehicle_key": "mispar_rechev", "manufacture_year": "shnat_yitzur",
    "first_road_year": "moed_aliya_lakvish", "first_registration_year": "rishum_rishon_dt",
    "odometer": "kilometer_test_aharon", "inspection_date": "mivchan_acharon_dt",
    "vin": "misgeret", "engine_serial": "mispar_manoa", "start": "first_seen", "end": "last_seen",
}
AXES = ("manufacture_year", "first_road_year", "first_registration_year")


def quote(identifier):
    return '"' + identifier.replace('"', '""') + '"'


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def full_year(value, manufacture=False):
    value = f"trim(cast({value} AS VARCHAR))"
    if manufacture:
        year = f"CASE WHEN regexp_full_match({value}, '[0-9]{{4}}') THEN try_cast({value} AS INTEGER) END"
    else:
        patterns = (
            ("[0-9]{4}-[0-9]{2}-[0-9]{2}", "%Y-%m-%d"),
            ("[0-9]{4}-[0-9]{2}", "%Y-%m"),
            ("[0-9]{8}", "%Y%m%d"),
            ("[0-9]{6}", "%Y%m"),
        )
        choices = " ".join(
            f"WHEN regexp_full_match({value}, '{pattern}') THEN year(try_strptime({value}, '{fmt}'))"
            for pattern, fmt in patterns
        )
        year = f"CASE {choices} END"
    return f"CASE WHEN ({year}) BETWEEN 1886 AND year(current_date) THEN ({year}) END"


def find_paths(columns, dataset):
    found = {role: field if field in columns else None for role, field in ROLES.items()}
    if not found["vehicle_key"]:
        raise ValueError("expected plate column is absent")
    return found


def scalar_field(roles, role):
    field = roles[role]
    return quote(field) if field else "NULL"


def aggregate_sql(paths, roles, as_of=None, suspicious_above=1_000_000):
    source = ", ".join(literal(path) for path in paths)
    mileage = scalar_field(roles, "odometer")

    def clean_text(role):
        return f"nullif(trim(cast({scalar_field(roles, role)} AS VARCHAR)), '')"

    years = ", ".join(
        f"{full_year(scalar_field(roles, axis), axis == 'manufacture_year')} AS {axis}"
        for axis in AXES
    )
    predicate = ""
    if as_of is not None:
        start = scalar_field(roles, "start")
        end = scalar_field(roles, "end")
        instant = f"TIMESTAMPTZ {literal(as_of)}"
        predicate = (f" WHERE try_cast({start} AS TIMESTAMPTZ) <= {instant}"
                     f" AND ({end} IS NULL OR try_cast({end} AS TIMESTAMPTZ) > {instant})")

    status = (
        "CASE WHEN mileage_raw IS NULL THEN 'missing' "
        "WHEN NOT regexp_full_match(trim(cast(mileage_raw AS VARCHAR)), '[0-9]+(\\.0+)?') "
        "OR mileage IS NULL THEN 'invalid' WHEN mileage = 0 THEN 'zero' "
        f"WHEN mileage > {suspicious_above} THEN 'suspicious' ELSE 'positive' END"
        if roles["odometer"] else "'field_absent'"
    )
    axes = ", ".join(
        f"('{axis}', CASE WHEN {axis} IS NULL THEN 'unknown' "
        f"WHEN {axis} < 2017 THEN 'before_2017' ELSE 'since_2017' END)"
        for axis in AXES
    )
    counts = {
        "rows": "count(*)", "rows_with_plate": "count(plate)",
        "distinct_plates": "count(DISTINCT plate)",
        "distinct_plates_with_positive_odometer": "count(DISTINCT plate) FILTER (WHERE status = 'positive')",
        "rows_with_inspection_date_value": "count(inspection_date)",
        "rows_with_vin_value": "count(vin)",
        "rows_with_engine_serial_value": "count(engine_serial)",
    }
    counts.update({f"odometer_{label}": f"count(*) FILTER (WHERE status = '{label}')"
                   for label in ("missing", "field_absent", "invalid", "zero", "positive", "suspicious")})
    totals = ", ".join(f"{expression} AS {name}" for name, expression in counts.items())
    dedup = "DISTINCT " if len(paths) > 1 else ""
    return f"""
      WITH input AS (SELECT {dedup}* FROM read_parquet([{source}]){predicate}),
      cleaned AS (
        SELECT {clean_text("vehicle_key")} AS plate, {years},
               {mileage} AS mileage_raw, try_cast({mileage} AS BIGINT) AS mileage,
               {clean_text("inspection_date")} AS inspection_date, {clean_text("vin")} AS vin,
               {clean_text("engine_serial")} AS engine_serial
        FROM input
      ),
      classified AS (SELECT *, {status} AS status FROM cleaned),
      cohorts AS (
        SELECT c.*, axis, cohort FROM classified c CROSS JOIN LATERAL
        (VALUES ('all', 'all'), {axes}) AS labels(axis, cohort)
      ),
      coverage AS (
        SELECT axis, cohort, {totals} FROM cohorts GROUP BY 1, 2
      ),
      repeats AS (
        SELECT axis, cohort, count(*) AS distinct_plates_with_multiple_positive_values
        FROM (
          SELECT axis, cohort, plate FROM cohorts
          WHERE status = 'positive' AND plate IS NOT NULL
          GROUP BY 1, 2, 3 HAVING count(DISTINCT mileage) >= 2
        ) candidate_plates GROUP BY 1, 2
      ),
      labels AS (
        SELECT 'all' AS axis, 'all' AS cohort
        UNION ALL SELECT * FROM (VALUES {", ".join(f"('{axis}', '{cohort}')" for axis in AXES for cohort in ("before_2017", "since_2017", "unknown"))})
      )
      SELECT labels.*, {", ".join(f"coalesce(coverage.{name}, 0) AS {name}" for name in counts)},
             coalesce(repeats.distinct_plates_with_multiple_positive_values, 0)
               AS distinct_plates_with_multiple_positive_values
      FROM labels LEFT JOIN coverage USING (axis, cohort) LEFT JOIN repeats USING (axis, cohort)
      ORDER BY axis, cohort;
    """


def run_worker():
    import duckdb

    if duckdb.__version__ != DUCKDB_VERSION:
        raise ValueError("unexpected DuckDB version")
    request = json.load(sys.stdin)
    with duckdb.connect(config={
        "autoload_known_extensions": "false", "autoinstall_known_extensions": "false",
        "allow_unsigned_extensions": "false", "threads": "2", "memory_limit": "512MB",
        "temp_directory": request["scratch"], "max_temp_directory_size": "512MB",
    }) as con:
        con.execute("SET TimeZone = 'UTC'")
        con.execute("SET allowed_paths = ?", [request["paths"]])
        con.execute("SET enable_external_access = false")
        con.execute("SET lock_configuration = true")
        # Time-zone settings and all I/O restrictions are locked before reading.
        if request["decode"]:
            for path in request["paths"]:
                con.execute("SELECT bit_xor(hash(COLUMNS(*))) FROM read_parquet(?)", [path]).fetchone()
        if request["as_of"]:
            paths = ", ".join(map(literal, request["paths"]))
            start = scalar_field(request["roles"], "start")
            end = scalar_field(request["roles"], "end")
            invalid = con.execute(f"""
                SELECT count(*) FROM read_parquet([{paths}])
                WHERE try_cast({start} AS TIMESTAMPTZ) IS NULL
                   OR ({end} IS NOT NULL AND
                       (try_cast({end} AS TIMESTAMPTZ) IS NULL OR
                        try_cast({end} AS TIMESTAMPTZ) <= try_cast({start} AS TIMESTAMPTZ)))
            """).fetchone()[0]
            if invalid:
                raise ValueError("invalid observation interval")
        cursor = con.execute(request["sql"])
        keys = [column[0] for column in cursor.description]
        print(json.dumps([dict(zip(keys, row)) for row in cursor.fetchall()]))

def duckdb_query(sql, files, decode=False, as_of=False, roles=None, timeout=300):
    request = {"paths": list(map(str, files)), "sql": sql, "decode": decode, "as_of": as_of, "roles": roles}
    # Keep intermediate spill in the same approved storage as the input. The
    # parent removes it even when the worker hits its process deadline.
    with tempfile.TemporaryDirectory(prefix="myoto-audit-", dir=files[0].parent) as scratch:
        request["scratch"] = scratch
        proc = subprocess.run(
            [sys.executable, "-I", str(Path(__file__).resolve()), "--worker"],
            input=json.dumps(request), text=True, encoding="utf-8", capture_output=True, timeout=timeout,
        )
    if proc.returncode:
        raise ValueError("DuckDB validation failed")
    return json.loads(proc.stdout)


def inspect_local(file, entry, independently_expected=None):
    before = file.stat()
    if before.st_size != entry["bytes"]:
        raise ValueError("file length does not match manifest")
    with file.open("rb") as stream:
        checksum = hashlib.file_digest(stream, "sha256").hexdigest()
        if independently_expected and checksum != independently_expected:
            raise ValueError("file SHA-256 differs from independently supplied hash")
        stream.seek(0)
        header = stream.read(4)
        stream.seek(-8, 2)
        trailer = stream.read(8)
        if header != b"PAR1" or trailer[4:] != b"PAR1":
            raise ValueError("invalid Parquet framing")
        size = int.from_bytes(trailer[:4], "little")
        if not 0 < size <= MAX_FOOTER or size > before.st_size - 12:
            raise ValueError("invalid Parquet footer length")
        stream.seek(-8 - size, 2)
        content = stream.read(size)
        footer = decode_footer(content)
    if footer["rows"] != entry["rows"]:
        raise ValueError("manifest and footer row counts differ")
    return before, checksum, hashlib.sha256(content).hexdigest(), footer


def same_state(left, right):
    return all(getattr(left, name) == getattr(right, name)
               for name in ("st_dev", "st_ino", "st_size", "st_mtime_ns", "st_ctime_ns"))


def verify_unchanged(file, stat, checksum):
    if not same_state(stat, file.stat()):
        raise ValueError("input changed during audit")
    with file.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != checksum or not same_state(stat, file.stat()):
            raise ValueError("input changed during audit")


def inspect_parts(files, entries, expected_sha=None, expected_footer=None, decode=False, as_of=None,
                  suspicious_above=1_000_000):
    snapshot_fields = ("dataset", "kind", "closed_month")
    if len(set(files)) != len(files) or len({entry["id"] for entry in entries}) != len(entries):
        raise ValueError("duplicate input part")
    if len({tuple(entry[key] for key in snapshot_fields) for entry in entries}) != 1:
        raise ValueError("parts must share a dataset, archive kind and close month")
    if entries[0]["kind"] == "full" and len({
        (entry.get("first_seen_min"), entry.get("first_seen_max")) for entry in entries
    }) != 1:
        raise ValueError("full parts do not share a capture window")
    observed = [inspect_local(file, entry, expected_sha) for file, entry in zip(files, entries)]
    if expected_footer and observed[0][2] != expected_footer:
        raise ValueError("local footer differs from the recorded remote footer")
    columns = observed[0][3]["columns"]
    if any(item[3]["columns"] != columns for item in observed):
        raise ValueError("parts have different footer schemas")
    roles = find_paths({column["name"] for column in columns if not column["children"]}, entries[0]["dataset"])
    if as_of and not (roles["start"] and roles["end"]):
        raise ValueError("file lacks explicit validity interval fields")
    if any(not same_state(stat, f.stat()) for f, (stat, *_rest) in zip(files, observed)):
        raise ValueError("input changed before audit")
    coverage = duckdb_query(aggregate_sql(files, roles, as_of, suspicious_above), files, decode, as_of, roles)
    source_rows = sum(footer["rows"] for _, _, _, footer in observed)
    totals = next(row for row in coverage if row["axis"] == "all")
    if totals["rows"] > source_rows or (as_of is None and len(files) == 1 and totals["rows"] != source_rows):
        raise ValueError("decoded population differs from Parquet metadata")
    for file, (stat, checksum, _, _) in zip(files, observed):
        verify_unchanged(file, stat, checksum)
    return {
        "validation_level": "all_columns_decoded" if decode or len(files) > 1 else "coverage_columns_decoded",
        "parts": [{
            "id": entry["id"], "bytes": stat.st_size, "file_sha256_computed": sha,
            "file_sha256_independently_matched": bool(expected_sha), "footer_sha256": footer_sha,
            "footer_sha256_matched": bool(expected_footer),
            "footer_rows": footer["rows"], "row_groups": footer["row_groups"],
        } for entry, (stat, sha, footer_sha, footer) in zip(entries, observed)],
        "footer_schema": columns, "roles": roles,
        "catalog_comparison": compare_catalog(columns, entries[0]["provider_fields"]),
        "as_of_fragment_utc": as_of, "source_rows": source_rows,
        "exact_duplicate_rows": source_rows - totals["rows"] if as_of is None else None,
        "all_columns_decoded": decode or len(files) > 1,
        "positive_odometer_ceiling_km": suspicious_above,
        "verified_vehicle_identities": None, "readings_with_proven_measurement_date": None,
        "coverage": coverage,
    }


def main():
    parser = argparse.ArgumentParser(description="Audit already acquired local OVER Parquet parts.")
    parser.add_argument("--id", required=True, action="append")
    parser.add_argument("--file", type=Path, required=True, action="append")
    parser.add_argument("--sha256", help="Independently supplied full-file SHA-256 for one part.")
    parser.add_argument("--footer-sha256", help="Previously verified footer SHA-256 for one part.")
    parser.add_argument("--decode", action="store_true", help="Force DuckDB to read every column.")
    parser.add_argument("--as-of", help="ISO UTC instant, for fleet closed-history fragments only.")
    parser.add_argument("--suspicious-above-km", type=int, default=1_000_000)
    args = parser.parse_args()
    manifest = {entry["id"]: entry for entry in read_manifest()}
    if len(args.id) != len(args.file) or set(args.id) - manifest.keys():
        parser.error("provide one known --id per --file")
    if (args.sha256 or args.footer_sha256) and len(args.id) != 1:
        parser.error("independent checksum checks require a single part")
    if args.suspicious_above_km < 1:
        parser.error("odometer threshold must be positive")
    for expected in (args.sha256, args.footer_sha256):
        if expected and not re.fullmatch(r"[0-9a-fA-F]{64}", expected):
            parser.error("hashes must be 64 hexadecimal characters")
    as_of = None
    if args.as_of:
        try:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)", args.as_of):
                raise ValueError()
            date = datetime.fromisoformat(args.as_of.replace("Z", "+00:00"))
            if date.utcoffset() is None or date.utcoffset().total_seconds() != 0:
                raise ValueError()
            if any(manifest[part]["dataset"] != "fleet" for part in args.id):
                raise ValueError()
            as_of = date.isoformat()
        except ValueError:
            parser.error("as-of requires a UTC timestamp and fleet history parts")
    try:
        files = [file.resolve(strict=True) for file in args.file]
        for file in files:
            if (not file.is_file() or not re.fullmatch(r"[A-Za-z0-9_. -]+\.parquet", file.name, re.I)
                    or any((parent / ".git").exists() for parent in file.parents)
                    or any(char in str(file) for char in ("*", "?", "[", "]"))):
                raise ValueError("use a regular Parquet file outside Git and without wildcard characters")
        report = inspect_parts(
            files, [manifest[part] for part in args.id], args.sha256.lower() if args.sha256 else None,
            args.footer_sha256.lower() if args.footer_sha256 else None, args.decode, as_of,
            args.suspicious_above_km,
        )
    except (ValueError, OSError, subprocess.SubprocessError, KeyError, StopIteration):
        raise SystemExit("local audit failed; check file access, manifest agreement, integrity and DuckDB setup") from None
    print(json.dumps(report, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    if sys.argv[1:] == ["--worker"]:
        try:
            run_worker()
        except Exception:
            raise SystemExit("local DuckDB worker failed") from None
    else:
        main()
