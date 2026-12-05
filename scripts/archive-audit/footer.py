import argparse
import hashlib
import http.client
import json
import re
import ssl
import struct
import time
from queue import Empty, Queue
from threading import Thread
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
        seen = set()
        field = 0
        while header := self.byte():
            kind = header & 15
            delta = header >> 4
            field = field + delta if delta else self.integer(4)
            if not 1 <= field <= 32767 or field in seen:
                raise ValueError("invalid or duplicate compact field id")
            seen.add(field)
            if field in readers:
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

    def number(self, kind, expected):
        if kind != expected:
            raise ValueError("unexpected compact integer width")
        value = self.integer(kind)
        limit = {4: 1 << 15, 5: 1 << 31, 6: 1 << 63}[expected]
        if not -limit <= value < limit:
            raise ValueError("compact integer out of bounds")
        return value

    def names(self, kind):
        if kind != 9:
            raise ValueError("invalid column path list")
        size, element = self.sequence()
        if element != 8 or not 0 < size <= 32:
            raise ValueError("invalid column path")
        return tuple(self.name(element) for _ in range(size))

    def enum_list(self, kind, allowed):
        if kind != 9:
            raise ValueError("invalid Parquet enum list")
        size, element = self.sequence()
        if element != 5 or not 0 < size <= len(self.data) - self.offset:
            raise ValueError("invalid Parquet enum list")
        if any(self.number(5, 5) not in allowed for _ in range(size)):
            raise ValueError("unknown Parquet encoding")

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
            raise ValueError("empty logical type union")
        field = union >> 4 or self.integer(4)
        nested = union & 15
        if nested != 12 or field not in {1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18}:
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
                if unit not in (1, 2, 3):
                    raise ValueError("unknown Parquet time unit")
                return {1: "millis", 2: "micros", 3: "nanos"}[unit]

            def bool_field(value):
                if value not in (1, 2):
                    raise ValueError("invalid UTC boolean")
                return value == 1

            details = self.fields({1: bool_field, 2: time_unit})
            if details.keys() != {1, 2}:
                raise ValueError("missing Parquet temporal parameters")
        elif field == 5:
            scale_precision = self.fields({1: lambda k: self.number(k, 5), 2: lambda k: self.number(k, 5)})
            if scale_precision.keys() != {1, 2} or not 0 <= scale_precision[1] <= scale_precision[2] or scale_precision[2] == 0:
                raise ValueError("invalid decimal annotation")
            details = {}
        elif field == 10:
            def bit_width(kind):
                if kind != 3 or (width := self.byte()) not in (8, 16, 32, 64):
                    raise ValueError("invalid integer annotation")
                return width

            def signed(kind):
                if kind not in (1, 2):
                    raise ValueError("invalid signedness annotation")
                return kind == 1

            if self.fields({1: bit_width, 2: signed}).keys() != {1, 2}:
                raise ValueError("missing integer parameters")
            details = {}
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
                if self.byte() not in (1, 2):
                    raise ValueError("invalid compact boolean")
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


def schema_tree(elements):
    leaves = {}
    columns = []

    def visit(index, prefix, depth):
        if depth > 32 or index >= len(elements):
            raise ValueError("schema children do not reconcile")
        entry = elements[index]
        name, physical, repetition, children = (entry.get(i) for i in (4, 1, 3, 5))
        if name is None or (depth and repetition not in (0, 1, 2)) or (not depth and repetition not in (None, 0)):
            raise ValueError("invalid Parquet schema element")
        if 6 in entry and not 0 <= entry[6] <= 21:
            raise ValueError("unknown Parquet converted type")
        if physical is None:
            if not children or children < 0 or 2 in entry:
                raise ValueError("invalid Parquet group")
        elif (not depth or not 0 <= physical < len(PHYSICAL_TYPES) or children not in (0, None)
              or (physical == 7 and entry.get(2, 0) <= 0)):
            raise ValueError("invalid Parquet primitive element")
        path = (*prefix, name) if depth else ()
        if depth:
            columns.append({
                "name": ".".join(path), "physical": PHYSICAL_TYPES[physical] if physical is not None else None,
                "repetition_id": repetition, "converted_type_id": entry.get(6),
                "logical_type": entry.get(10), "children": children or 0,
            })
        if physical is not None:
            leaves[path] = physical
        following = index + 1
        siblings = set()
        for _ in range(children or 0):
            if following >= len(elements):
                raise ValueError("schema children do not reconcile")
            name = elements[following].get(4)
            child = name.casefold() if name is not None else None
            if child in siblings:
                raise ValueError("duplicate Parquet sibling name")
            siblings.add(child)
            following = visit(following, path, depth + 1)
        return following

    if visit(0, (), 0) != len(elements):
        raise ValueError("schema contains orphan elements")
    return columns, leaves


def decode_footer(data):
    if not 0 < len(data) <= MAX_FOOTER:
        raise ValueError("footer exceeds byte budget")
    reader = CompactReader(data)

    def i32(kind):
        return reader.number(kind, 5)

    def i64(kind):
        return reader.number(kind, 6)

    def chunk(kind):
        if kind != 12:
            raise ValueError("invalid column metadata type")
        return reader.fields({
            1: i32, 2: lambda k: reader.enum_list(k, set(range(10)) - {1}),
            3: reader.names, 4: i32, 5: i64, 6: i64, 7: i64, 9: i64, 11: i64,
        })

    def row_group():
        return reader.fields({
            1: lambda k: reader.list_of(k, lambda: reader.fields({2: i64, 3: chunk})),
            2: i64, 3: i64, 6: i64,
        })

    schema_fields = {i: i32 for i in (1, 2, 3, 5, 6)}
    schema_fields.update({4: reader.name, 10: reader.logical_type})
    fields = reader.fields({
        1: i32, 2: lambda kind: reader.list_of(kind, lambda: reader.fields(schema_fields)),
        3: i64, 4: lambda kind: reader.list_of(kind, row_group),
    })
    version, schema, rows, groups = (fields.get(i) for i in range(1, 5))
    if version not in (1, 2) or not schema or rows is None or groups is None:
        raise ValueError("incomplete Parquet metadata")
    columns, leaves = schema_tree(schema)
    counts = []
    for group in groups:
        if not {1, 2, 3} <= group.keys() or min(group[2], group[3], group.get(6, 0)) < 0:
            raise ValueError("invalid Parquet row group")
        if len(group[1]) != len(leaves):
            raise ValueError("row-group column count differs from schema")
        sizes = []
        for (path, physical), column in zip(leaves.items(), group[1]):
            meta = column.get(3, {})
            if (2 not in column or column[2] < 0 or not {1, 2, 3, 4, 5, 6, 7, 9} <= meta.keys()
                    or meta[3] != path or meta[1] != physical or not 0 <= meta[4] <= 7
                    or min(meta[5], meta[6], meta[7]) < 0 or meta[9] < 4
                    or (11 in meta and not 4 <= meta[11] <= meta[9])):
                raise ValueError("invalid or inconsistent Parquet column chunk")
            sizes.append((meta[6], meta[7]))
        if sum(size[0] for size in sizes) != group[2] or (6 in group and sum(size[1] for size in sizes) != group[6]):
            raise ValueError("row-group byte counts do not reconcile")
        counts.append(group[3])
    if reader.offset != len(data) or rows < 0 or sum(counts) != rows:
        raise ValueError("row counts or footer length do not reconcile")
    return {"format_version": version, "rows": rows, "row_groups": len(groups),
            "rows_by_group": counts, "columns": columns}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class RangeBudget:
    def __init__(self, max_bytes=512 * 1024, seconds=60):
        self.remaining_bytes = max_bytes
        self.deadline = time.monotonic() + seconds

    def remaining(self):
        seconds = self.deadline - time.monotonic()
        if seconds <= 0:
            raise TimeoutError("metadata time budget exhausted")
        return seconds

    def request(self, read, length):
        self.remaining()
        if length > self.remaining_bytes:
            raise TimeoutError("metadata traffic budget exhausted")
        self.remaining_bytes -= length
        result = Queue(maxsize=1)

        def worker():
            try:
                result.put((True, read()))
            except Exception as error:
                result.put((False, error))

        Thread(target=worker, daemon=True).start()
        try:
            ok, value = result.get(timeout=self.remaining())
        except Empty:
            raise TimeoutError("metadata time budget exhausted") from None
        if not ok:
            raise value
        return value


def fetch_range(url, size, start, end, *, budget=None, etag=None):
    parsed = urllib.parse.urlsplit(url)
    if (parsed.scheme != "https" or parsed.netloc != HOST or parsed.query or
            parsed.fragment or not parsed.path.startswith("/history/") or
            not parsed.path.endswith(".parquet")):
        raise ValueError("object URL is outside the documented public archive")
    length = end - start + 1
    if not 0 <= start <= end < size or not 0 < length <= MAX_FOOTER:
        raise ValueError("invalid range or range exceeds budget")
    budget = budget or RangeBudget()
    opener = urllib.request.build_opener(
        NoRedirect, urllib.request.HTTPSHandler(context=ssl.create_default_context())
    )
    request_headers = {"Range": f"bytes={start}-{end}", "Accept-Encoding": "identity"}
    if etag:
        request_headers["If-Match"] = etag
    request = urllib.request.Request(url, headers=request_headers)

    def read():
        with opener.open(request, timeout=min(15, budget.remaining())) as response:
            if (response.status != 206 or
                    response.headers.get("Content-Range") != f"bytes {start}-{end}/{size}" or
                    response.headers.get("Content-Encoding", "identity") != "identity" or
                    response.headers.get("Content-Length") != str(length)):
                raise ValueError("provider did not honor the exact metadata range")
            version = response.headers.get("ETag", "")
            if not re.fullmatch(r'"[\x21\x23-\x7e]+"', version) or (etag is not None and etag != version):
                raise ValueError("strong object ETag missing or changed")
            block = response.read(length)
            if len(block) != length:
                raise ValueError("range body length does not match")
            return block, version

    return budget.request(read, length)


def inspect_remote(entry, fetch=fetch_range, pace=time.sleep, budget=None):
    size, url = entry["bytes"], entry["url"]
    budget = budget or RangeBudget()
    # Read the length word and terminal marker under the same object version.
    trailer, version = fetch(url, size, size - 8, size - 1, budget=budget)
    if trailer[4:] != b"PAR1":
        raise ValueError("invalid Parquet terminal marker")
    length = struct.unpack("<I", trailer[:4])[0]
    first = size - 8 - length
    if not 0 < length <= MAX_FOOTER or first < 4:
        raise ValueError("invalid footer length")
    pace(min(0.8, budget.remaining()))
    footer, checked_version = fetch(url, size, first, size - 9, budget=budget, etag=version)
    if checked_version != version:
        raise ValueError("object version changed during footer read")
    result = decode_footer(footer)
    if result["rows"] != entry["rows"]:
        raise ValueError("footer and provider manifest row counts differ")
    return {**result, "object_etag": version, "footer_bytes": length,
            "footer_sha256": hashlib.sha256(footer).hexdigest()}


def compare_catalog(columns, provider_fields):
    actual = {col["name"] for col in columns if not col["children"]}
    expected = set(provider_fields)
    return {
        "provider_fields_missing": sorted(expected - actual),
        "footer_fields_not_catalogued": sorted(actual - expected),
    }


def read_manifest(path=MANIFEST):
    data = json.loads(path.read_text(encoding="utf-8"))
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
    budget = RangeBudget()
    failed = deferred = False
    for entry in objects:
        if entry["id"] not in ids:
            continue
        result = {"id": entry["id"]}
        if deferred:
            result["outcome"] = "deferred-after-provider-or-network-failure"
        else:
            try:
                time.sleep(min(0.8, budget.remaining()))
                result.update(outcome="verified", **inspect_remote(entry, budget=budget))
                diff = compare_catalog(result["columns"], entry["provider_fields"])
                result.update(diff)
                if diff["provider_fields_missing"]:
                    result["outcome"] = "provider-schema-mismatch"
            except urllib.error.HTTPError as error:
                result.update(outcome="http-error", status=error.code)
                deferred = error.code in (401, 403, 412, 418, 429, 500, 502, 503, 504)
                error.close()
            except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException):
                result["outcome"] = "transport-error"
                deferred = True
            except (UnicodeError, KeyError, struct.error):
                result.update(outcome="invalid-metadata", reason="malformed footer fields")
            except ValueError as error:
                result.update(outcome="invalid-metadata", reason=str(error))
        failed |= result["outcome"] != "verified"
        print(json.dumps(result, ensure_ascii=True), flush=True)
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
