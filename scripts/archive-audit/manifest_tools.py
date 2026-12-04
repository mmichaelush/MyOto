import argparse
import csv
import json
import sys
from datetime import datetime
from itertools import combinations
from pathlib import Path

from footer import MANIFEST

RESEARCH_USE = {
    "odometer": "Cumulative distance, first registration and engine serial; needs inspection-date evidence",
    "fleet": "Closed fleet observations, chassis, first road date and test-date comparator",
    "ownership": "Ownership chronology only; useful as a timing cross-check",
}


def index(records, key):
    result = {}
    for record in records:
        identity = record[key]
        if identity in result:
            raise ValueError("duplicate manifest identity")
        result[identity] = record
    return result


def instant(value):
    if value is None:
        return None
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.utcoffset() is None:
        raise ValueError("manifest bounds require a time zone")
    return parsed


def observation_overlaps(objects):
    overlaps = []
    for first, second in combinations(objects, 2):
        if first["dataset"] != second["dataset"]:
            continue
        for axis in ("first_seen", "last_seen"):
            bounds = [instant(part.get(f"{axis}_{endpoint}"))
                      for part in (first, second) for endpoint in ("min", "max")]
            if None in bounds:
                continue
            a_start, a_end, b_start, b_end = bounds
            if a_start > a_end or b_start > b_end:
                raise ValueError("reversed observation bounds")
            if max(a_start, b_start) <= min(a_end, b_end):
                overlaps.append({"ids": sorted([first["id"], second["id"]]), "axis": axis})
    return sorted(overlaps, key=lambda item: (item["ids"], item["axis"]))


def compare(before, after):
    old, new = (index(manifest["objects"], "id") for manifest in (before, after))
    old_sources, new_sources = (index(manifest["sources"], "dataset") for manifest in (before, after))
    changed = {}
    for identity in sorted(old.keys() & new.keys()):
        fields = {key: {"old": old[identity].get(key), "new": new[identity].get(key)}
                  for key in sorted(old[identity].keys() | new[identity].keys())
                  if old[identity].get(key) != new[identity].get(key)}
        if fields:
            changed[identity] = fields
    old_overlaps, new_overlaps = (observation_overlaps(manifest["objects"]) for manifest in (before, after))
    return {
        "added": sorted(new.keys() - old.keys()), "removed": sorted(old.keys() - new.keys()),
        "changed": changed,
        "schema_changes": {dataset: {"old": old_sources.get(dataset, {}).get("provider_schema"),
                                     "new": new_sources.get(dataset, {}).get("provider_schema")}
                           for dataset in sorted(old_sources.keys() | new_sources.keys())
                           if old_sources.get(dataset, {}).get("provider_schema") !=
                           new_sources.get(dataset, {}).get("provider_schema")},
        "overlaps_added": [item for item in new_overlaps if item not in old_overlaps],
        "overlaps_removed": [item for item in old_overlaps if item not in new_overlaps],
        "overlaps_current": new_overlaps,
    }


def downloads(manifest, stream):
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(("local_filename", "source", "resource_id", "part_id", "url", "expected_bytes", "research_use"))
    sources = index(manifest["sources"], "dataset")
    for part in manifest["objects"]:
        dataset = part["dataset"]
        writer.writerow((f'{part["id"]}.parquet', "OVER", sources[dataset]["resource_id"],
                         part["id"], part["url"], part["bytes"], RESEARCH_USE[dataset]))


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def main():
    parser = argparse.ArgumentParser(description="Compare pinned public manifests or generate a download inventory.")
    command = parser.add_subparsers(dest="command", required=True)
    diff = command.add_parser("compare")
    diff.add_argument("previous", type=Path)
    diff.add_argument("current", type=Path)
    inventory = command.add_parser("downloads")
    inventory.add_argument("--manifest", type=Path, default=MANIFEST)
    args = parser.parse_args()
    if args.command == "compare":
        print(json.dumps(compare(load(args.previous), load(args.current)), indent=2))
    else:
        downloads(load(args.manifest), sys.stdout)


if __name__ == "__main__":
    main()
