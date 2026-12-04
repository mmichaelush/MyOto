import argparse
import hashlib
import json
import re
import ssl
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

MAX_FOOTER = 128 * 1024
MANIFEST = Path(__file__).with_name("over-objects.json")
HOST = "pub-63c02556dabd4956af9500eb8fe7198c.r2.dev"
INTEGER_TYPES = {4, 5, 6}
PHYSICAL_TYPES = (
    "BOOLEAN", "INT32", "INT64", "INT96", "FLOAT", "DOUBLE",
    "BYTE_ARRAY", "FIXED_LEN_BYTE_ARRAY",
)


class CompactReader:
    """Read only the Parquet metadata fields we report; skip statistics values."""

    def __init__(self, data):
        self.data = memoryview(data)
        self.offset = 0

    def take(self, size):
        start = self.offset
        self.offset += size
        if size < 0 or self.offset > len(self.data):
            raise ValueError("truncated or invalid compact metadata")
        return self.data[start:self.offset]

    def byte(self):
        return self.take(1)[0]

    def unsigned(self):
        value = 0
        for shift in range(0, 70, 7):
            byte = self.byte()
            value |= (byte & 127) << shift
            if byte < 128:
                if value >= 1 << 64:
                    raise ValueError("invalid compact integer")
                return value
        raise ValueError("oversized compact integer")

    def integer(self, kind):
        if kind not in INTEGER_TYPES:
            raise ValueError("unexpected compact integer type")
        value = self.unsigned()
        return (value >> 1) ^ -(value & 1)

    def fields(self, readers, depth=0):
        if depth > 32:
            raise ValueError("compact nesting exceeds limit")
        values = {}
        field = 0
        while header := self.byte():
            kind = header & 15
            delta = header >> 4
            field = field + delta if delta else self.integer(4)
            if field < 1:
                raise ValueError("invalid compact field id")
            if field in readers:
                if field in values:
                    raise ValueError("duplicate selected compact field")
                values[field] = readers[field](kind)
            else:
                self.skip(kind, depth + 1)

        return values

    def sequence(self):
        header = self.byte()
        size = header >> 4
        return (self.unsigned() if size == 15 else size), header & 15

    def list_of(self, kind, read_item):
        if kind != 9:
            raise ValueError("unexpected compact list type")
        size, element = self.sequence()
        if element != 12 or size > len(self.data) - self.offset:
            raise ValueError("invalid compact struct list")
        return [read_item() for _ in range(size)]

    def name(self, kind):
        if kind != 8:
            raise ValueError("invalid column name type")
        value = self.take(self.unsigned()).tobytes().decode("utf-8")
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,127}", value):
            raise ValueError("unexpected column name in provider schema")
        return value

    def logical_type(self, kind):
        if kind != 12:
            raise ValueError("invalid Parquet logical type")
        union = self.byte()
        if not union:
            return None
        field = union >> 4 or self.integer(4)
        nested = union & 15
        if nested != 12:
            raise ValueError("invalid Parquet logical type field")
        if field in (7, 8):
            def time_unit(unit_kind):
                if unit_kind != 12:
                    raise ValueError("invalid Parquet time unit")
                header = self.byte()
                if not header & 15 == 12:
                    raise ValueError("invalid Parquet time unit field")
                unit = header >> 4 or self.integer(4)
                self.skip(12, 1)
                if self.byte():
                    raise ValueError("invalid Parquet time unit union")
                return {1: "millis", 2: "micros", 3: "nanos"}.get(unit, "unknown")

            def bool_field(value):
                if value not in (1, 2):
                    raise ValueError("invalid UTC boolean")
                return value == 1

            details = self.fields({1: bool_field, 2: time_unit})
        else:
            self.skip(12, 1)
            details = {}
        if self.byte():
            raise ValueError("invalid Parquet logical type union")
        return {"id": field, **({"utc": details.get(1), "unit": details.get(2)} if details else {})}

    def skip(self, kind, depth, collection=False):
        if depth > 32:
            raise ValueError("compact nesting exceeds limit")
        if kind in (1, 2):
            if collection:
                self.take(1)
        elif kind == 3:
            self.take(1)
        elif kind in INTEGER_TYPES:
            self.unsigned()
        elif kind == 7:
            self.take(8)
        elif kind == 8:
            self.take(self.unsigned())
        elif kind in (9, 10, 11):
            if kind == 11:
                size = self.unsigned()
                types = self.byte() if size else 0
                elements = (types >> 4, types & 15)
            else:
                size, element = self.sequence()
                elements = (element,)
            if size > len(self.data) - self.offset:
                raise ValueError("invalid compact collection size")
            for _ in range(size):
                for element in elements:
                    self.skip(element, depth + 1, collection=True)
        elif kind == 12:
            self.fields({}, depth + 1)
        else:
            raise ValueError("unsupported compact field type")


def decode_footer(data):
    if not 0 < len(data) <= MAX_FOOTER:
        raise ValueError("footer exceeds byte budget")
    reader = CompactReader(data)
    schema_fields = {i: reader.integer for i in (1, 3, 5, 6)}
    schema_fields[4] = reader.name
    schema_fields[10] = reader.logical_type
    fields = reader.fields({
        1: reader.integer,
        2: lambda kind: reader.list_of(kind, lambda: reader.fields(schema_fields)),
        3: reader.integer,
        4: lambda kind: reader.list_of(kind, lambda: reader.fields({3: reader.integer})[3]),
    })
    version, schema, rows, groups = (fields.get(i) for i in range(1, 5))
    if version not in (1, 2) or not schema or rows is None or not isinstance(groups, list):
        raise ValueError("incomplete Parquet metadata")
    if reader.offset != len(data) or rows < 0 or any(n < 0 for n in groups) or sum(groups) != rows:
        raise ValueError("row counts or footer length do not reconcile")
    columns = []
    for entry in schema[1:]:
        physical = entry.get(1)
        if physical is not None and not 0 <= physical < len(PHYSICAL_TYPES):
            raise ValueError("unknown Parquet physical type")
        if 4 not in entry:
            raise ValueError("Parquet schema element lacks a name")
        columns.append({
            "name": entry[4],
            "physical": PHYSICAL_TYPES[physical] if physical is not None else None,
            "repetition_id": entry.get(3),
            "converted_type_id": entry.get(6),
            "logical_type": entry.get(10),
            "children": entry.get(5, 0),
        })
    return {"format_version": version, "rows": rows, "row_groups": len(groups),
            "rows_by_group": groups, "columns": columns}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_range(url, size, start, end):
    parsed = urllib.parse.urlsplit(url)
    if (parsed.scheme != "https" or parsed.netloc != HOST or parsed.query or
            parsed.fragment or not parsed.path.startswith("/history/") or
            not parsed.path.endswith(".parquet")):
        raise ValueError("object URL is outside the documented public archive")
    length = end - start + 1
    if not 0 <= start <= end < size or not 0 < length <= MAX_FOOTER:
        raise ValueError("invalid range or range exceeds budget")
    opener = urllib.request.build_opener(
        NoRedirect, urllib.request.HTTPSHandler(context=ssl.create_default_context())
    )
    request = urllib.request.Request(url, headers={
        "Range": f"bytes={start}-{end}", "Accept-Encoding": "identity",
    })
    with opener.open(request, timeout=15) as response:
        if (response.status != 206 or
                response.headers.get("Content-Range") != f"bytes {start}-{end}/{size}" or
                response.headers.get("Content-Encoding", "identity") != "identity" or
                response.headers.get("Content-Length", str(length)) != str(length)):
            raise ValueError("provider did not honor the exact metadata range")
        block = response.read(length + 1)
        if len(block) != length:
            raise ValueError("range body length does not match")
        return block


def inspect_remote(entry, fetch=fetch_range, pace=time.sleep):
    size, url = entry["bytes"], entry["url"]
    # Read only the length word. The already checked PAR1 bytes are excluded.
    length = struct.unpack("<I", fetch(url, size, size - 8, size - 5))[0]
    first = size - 8 - length
    if not 0 < length <= MAX_FOOTER or first < 4:
        raise ValueError("invalid footer length")
    pace(0.8)
    footer = fetch(url, size, first, size - 9)
    result = decode_footer(footer)
    if result["rows"] != entry["rows"]:
        raise ValueError("footer and provider manifest row counts differ")
    return {**result, "footer_bytes": length, "footer_sha256": hashlib.sha256(footer).hexdigest()}


def compare_catalog(columns, provider_fields):
    actual = {col["name"] for col in columns if not col["children"]}
    expected = set(provider_fields)
    return {
        "provider_fields_missing": sorted(expected - actual),
        "footer_fields_not_catalogued": sorted(actual - expected),
    }


def read_manifest():
    data = json.loads(MANIFEST.read_text(encoding="utf-8"))
    fields = {src["dataset"]: src["provider_schema"]["fields"] for src in data["sources"]}
    return [{**entry, "provider_fields": fields[entry["dataset"]]} for entry in data["objects"]]


def main():
    parser = argparse.ArgumentParser(description="Read OVER Parquet footer metadata only.")
    parser.add_argument("--id", action="append", help="Manifest object ID; repeat to select several.")
    args = parser.parse_args()
    objects = read_manifest()
    ids = set(args.id or [entry["id"] for entry in objects])
    if ids - {entry["id"] for entry in objects}:
        parser.error("unknown manifest object ID")
    failed = deferred = False
    for entry in objects:
        if entry["id"] not in ids:
            continue
        result = {"id": entry["id"]}
        if deferred:
            result["outcome"] = "deferred-after-provider-or-network-failure"
        else:
            time.sleep(0.8)
            try:
                result.update(outcome="verified", **inspect_remote(entry))
                diff = compare_catalog(result["columns"], entry["provider_fields"])
                result.update(diff)
                if diff["provider_fields_missing"]:
                    result["outcome"] = "provider-schema-mismatch"
            except urllib.error.HTTPError as error:
                result.update(outcome="http-error", status=error.code)
                deferred = error.code in (401, 403, 418, 429, 500, 502, 503, 504)
                error.close()
            except (urllib.error.URLError, TimeoutError):
                result["outcome"] = "transport-error"
                deferred = True
            except (ValueError, KeyError, UnicodeError, struct.error) as error:
                result.update(outcome="invalid-metadata", reason=str(error))
        failed |= result["outcome"] != "verified"
        print(json.dumps(result, ensure_ascii=True), flush=True)
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
