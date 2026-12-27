"""Compare verified normal and trained Bestdori card images by resource name."""

import argparse
from collections import Counter
import csv
from datetime import datetime, timezone
import json
from pathlib import Path


FIELDS = ["resource_set", "pair_status", "normal_result", "after_result",
          "normal_url", "after_url", "normal_width", "normal_height",
          "after_width", "after_height", "card_ids", "rarities", "sources"]
PAIR_STATUSES = ("both", "normal_only", "after_only", "neither", "unresolved")


def read_results(path, filename):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    result = {}
    for row in rows:
        if not row["url"].endswith("/" + filename):
            raise ValueError(f"Unexpected image filename in {path}: {row['url']}")
        resource = row["resource_set"]
        if resource in result:
            raise ValueError(f"Duplicate resource in {path}: {resource}")
        if row["result"] not in ("accessible", "unavailable", "unresolved"):
            raise ValueError(f"Unexpected verification result: {row['result']}")
        result[resource] = row
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--normal", type=Path, default=Path("data/bestdori/normal/results.csv"))
    parser.add_argument("--after", type=Path, default=Path("data/bestdori/results.csv"))
    parser.add_argument("--output", type=Path, default=Path("data/bestdori/comparison"))
    args = parser.parse_args()
    normal = read_results(args.normal, "card_normal.png")
    after = read_results(args.after, "card_after_training.png")
    if normal.keys() != after.keys():
        raise ValueError("The two scans must contain exactly the same resource directories")
    rows = []
    for resource in sorted(normal):
        n, a = normal[resource], after[resource]
        if "unresolved" in (n["result"], a["result"]):
            status = "unresolved"
        elif n["result"] == "accessible" and a["result"] == "accessible":
            status = "both"
        elif n["result"] == "accessible":
            status = "normal_only"
        elif a["result"] == "accessible":
            status = "after_only"
        else:
            status = "neither"
        rows.append({
            "resource_set": resource, "pair_status": status,
            "normal_result": n["result"], "after_result": a["result"],
            "normal_url": n["url"], "after_url": a["url"],
            "normal_width": n["width"], "normal_height": n["height"],
            "after_width": a["width"], "after_height": a["height"],
            "card_ids": a["card_ids"], "rarities": a["rarities"],
            "sources": a["sources"],
        })
    args.output.mkdir(parents=True, exist_ok=True)
    selections = {"pairs": rows}
    selections.update({status: [row for row in rows if row["pair_status"] == status]
                       for status in PAIR_STATUSES})
    for name, selected in selections.items():
        with (args.output / f"{name}.csv").open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=FIELDS)
            writer.writeheader()
            writer.writerows(selected)
    paired = [{"resource_set": row["resource_set"], "normal_url": row["normal_url"],
               "after_url": row["after_url"]} for row in selections["both"]]
    (args.output / "paired_urls.json").write_text(
        json.dumps(paired, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    all_urls = [row[key] for row in rows for key, result in (
        ("normal_url", "normal_result"), ("after_url", "after_result"))
        if row[result] == "accessible"]
    (args.output / "all_accessible_urls.txt").write_text(
        "".join(url + "\n" for url in all_urls), encoding="utf-8")
    by_rarity = {}
    for row in rows:
        by_rarity.setdefault(row["rarities"] or "not_in_card_catalogue", Counter()).update(
            [row["pair_status"]])
    summary = {
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "scope": "JP card_normal.png and card_after_training.png; same public resource directories",
        "resource_count": len(rows),
        "normal_accessible": sum(row["normal_result"] == "accessible" for row in rows),
        "after_accessible": sum(row["after_result"] == "accessible" for row in rows),
        "total_accessible_images": len(all_urls),
        "pair_counts": {status: len(selections[status]) for status in PAIR_STATUSES},
        "by_rarity": {rarity: dict(counts) for rarity, counts in sorted(by_rarity.items())},
        "normal_checked_at": [min(row["checked_at"] for row in normal.values()),
                              max(row["checked_at"] for row in normal.values())],
        "after_checked_at": [min(row["checked_at"] for row in after.values()),
                             max(row["checked_at"] for row in after.values())],
        "limitation": "PNG header availability only; directories absent from both public indexes are not enumerated",
    }
    (args.output / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False), flush=True)
    return 2 if summary["pair_counts"]["unresolved"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
