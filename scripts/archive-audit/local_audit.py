import argparse
import hashlib
import json
import re
import shutil
import subprocess
from datetime import datetime
from pathlib import Path

from footer import MAX_FOOTER, compare_catalog, decode_footer, read_manifest


def quote(identifier):
    return '"' + identifier.replace('"', '""') + '"'


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def full_year(value, manufacture=False):
    value = f"trim(cast({value} AS VARCHAR))"
    if manufacture:
        return f"CASE WHEN regexp_full_match({value}, '[0-9]{{4}}') THEN try_cast({value} AS INTEGER) END"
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
    return f"CASE {choices} END"


def find_paths(columns, dataset):
    roles = {
        "vehicle_key": "mispar_rechev",
        "manufacture_year": "shnat_yitzur",
        "first_road_year": "moed_aliya_lakvish",
        "first_registration_year": "rishum_rishon_dt",
        "odometer": "kilometer_test_aharon",
        "inspection_date": "mivchan_acharon_dt",
        "vin": "misgeret",
        "engine_serial": "mispar_manoa",
        "start": "first_seen",
        "end": "last_seen",
    }
    found = {role: field if field in columns else None for role, field in roles.items()}
    if not found["vehicle_key"]:
        raise ValueError(f"expected vehicle key not found for {dataset}")
    return found


def scalar_field(roles, role):
    field = roles[role]
    return quote(field) if field else "NULL"


def aggregate_sql(path, roles, as_of=None):
    key = scalar_field(roles, "vehicle_key")
    mileage = scalar_field(roles, "odometer")
    def present(role):
        expr = scalar_field(roles, role)
        return f"count(*) FILTER (WHERE nullif(trim(cast({expr} AS VARCHAR)), '') IS NOT NULL)"
    select = f"""
        nullif(trim(cast({key} AS VARCHAR)), '') AS vehicle_key,
        {full_year(scalar_field(roles, "manufacture_year"), manufacture=True)} AS manufacture_year,
        {full_year(scalar_field(roles, "first_road_year"))} AS first_road_year,
        {full_year(scalar_field(roles, "first_registration_year"))} AS first_registration_year,
        {mileage} AS mileage_raw,
        try_cast({mileage} AS DOUBLE) AS mileage
    """
    predicate = ""
    if as_of is not None:
        start = scalar_field(roles, "start")
        end = scalar_field(roles, "end")
        instant = f"TIMESTAMPTZ {literal(as_of)}"
        predicate = (f" WHERE try_cast({start} AS TIMESTAMPTZ) <= {instant}"
                     f" AND ({end} IS NULL OR try_cast({end} AS TIMESTAMPTZ) > {instant})")
    coverage = """
        count(*) AS rows,
        count(vehicle_key) AS rows_with_key,
        count(DISTINCT vehicle_key) AS distinct_keys,
        count(*) FILTER (WHERE mileage_raw IS NULL) AS odometer_null,
        count(*) FILTER (WHERE mileage = 0) AS odometer_zero,
        count(*) FILTER (WHERE isfinite(mileage) AND mileage > 0) AS odometer_positive,
        count(*) FILTER (WHERE mileage_raw IS NOT NULL AND
                         (mileage IS NULL OR NOT isfinite(mileage) OR mileage < 0)) AS odometer_invalid
    """
    return f"""
      SET TimeZone='UTC';
      WITH input AS (SELECT * FROM read_parquet({literal(path)}){predicate}),
      cleaned AS (SELECT {select} FROM input),
      distribution AS (
        SELECT 'manufacture_year' AS axis, manufacture_year AS year, {coverage} FROM cleaned GROUP BY 2
        UNION ALL
        SELECT 'first_road_year', first_road_year, {coverage} FROM cleaned GROUP BY 2
        UNION ALL
        SELECT 'first_registration_year', first_registration_year, {coverage} FROM cleaned GROUP BY 2
        UNION ALL
        SELECT 'all', NULL, {coverage} FROM cleaned
      ),
      availability AS (
        SELECT {present("inspection_date")} AS rows_with_inspection_date_value,
               {present("vin")} AS rows_with_vin_value,
               {present("engine_serial")} AS rows_with_engine_serial_value
        FROM input
      )
      SELECT * FROM distribution CROSS JOIN availability ORDER BY axis, year NULLS FIRST;
    """


def duckdb_query(executable, sql):
    # Native DuckDB binary trusted by the local operator. SQL is passed on stdin.
    proc = subprocess.run(
        [executable, "-batch", "-bail", "-json"],
        input=sql, text=True, encoding="utf-8", capture_output=True, timeout=1800,
    )
    if proc.returncode:
        raise ValueError("DuckDB validation failed; no provider values are printed")
    return json.loads(proc.stdout)


def inspect_local(file, entry, independently_expected):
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


def main():
    parser = argparse.ArgumentParser(description="Audit an already acquired local OVER Parquet file.")
    parser.add_argument("--id", required=True)
    parser.add_argument("--file", type=Path, required=True)
    parser.add_argument("--duckdb", default="duckdb", help="Path to a trusted local DuckDB CLI.")
    parser.add_argument("--sha256", help="Expected full-file SHA-256 from an independent source.")
    parser.add_argument("--footer-sha256", help="Expected footer SHA-256 from the bounded remote probe.")
    parser.add_argument("--decode", action="store_true", help="Also force DuckDB to read every column.")
    parser.add_argument("--as-of", help="ISO UTC instant, for fleet closed-history fragments only.")
    args = parser.parse_args()
    entry = next((item for item in read_manifest() if item["id"] == args.id), None)
    if not entry:
        parser.error("unknown manifest object ID")
    for expected in (args.sha256, args.footer_sha256):
        if expected and not re.fullmatch(r"[0-9a-fA-F]{64}", expected):
            parser.error("hashes must be 64 hexadecimal characters")
    as_of = None
    if args.as_of:
        try:
            date = datetime.fromisoformat(args.as_of.replace("Z", "+00:00"))
        except ValueError:
            parser.error("expected an ISO UTC timestamp")
        if date.utcoffset() is None or date.utcoffset().total_seconds() != 0 or entry["dataset"] != "fleet":
            parser.error("as-of requires UTC and a fleet history manifest object")
        as_of = date.isoformat()
    exe = shutil.which(args.duckdb)
    if not exe:
        parser.error("local DuckDB CLI not found; provide --duckdb")
    try:
        file = args.file.resolve(strict=True)
        if not file.is_file() or any((parent / ".git").exists() for parent in file.parents):
            raise ValueError("use a file in approved local storage outside a Git worktree")
        before, sha, footer_sha, footer = inspect_local(file, entry, args.sha256.lower() if args.sha256 else None)
        if args.footer_sha256 and footer_sha != args.footer_sha256.lower():
            raise ValueError("local footer differs from the recorded remote footer")
        columns = {column["name"] for column in footer["columns"] if not column["children"]}
        roles = find_paths(columns, entry["dataset"])
        if as_of and not (roles["start"] and roles["end"]):
            raise ValueError("file lacks explicit validity interval fields")
        if args.decode:
            duckdb_query(exe, f"SELECT bit_xor(hash(COLUMNS(*))) FROM read_parquet({literal(file)});")
        data = duckdb_query(exe, aggregate_sql(file, roles, as_of))
        totals = next(row for row in data if row["axis"] == "all")
        if as_of is None and totals["rows"] != footer["rows"]:
            raise ValueError("decoded population differs from Parquet metadata")
        after = file.stat()
        if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
            raise ValueError("input changed during audit")
    except (ValueError, OSError, subprocess.SubprocessError, KeyError, StopIteration) as error:
        # Keep paths, data, and DuckDB messages off stdout/stderr.
        raise SystemExit(str(error) if type(error) is ValueError else "local file audit failed") from None
    print(json.dumps({
        "id": args.id, "bytes": before.st_size, "file_sha256": sha, "footer_sha256": footer_sha,
        "matched_expected_sha256": bool(args.sha256), "matched_expected_footer": bool(args.footer_sha256),
        "footer": footer, "catalog_comparison": compare_catalog(footer["columns"], entry["provider_fields"]),
        "roles": roles, "as_of_fragment_utc": as_of,
        "all_columns_decoded": args.decode, "coverage": data,
    }, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
