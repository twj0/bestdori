"""Verify Bestdori JP card-image URLs from public resource indexes.

Uses only Python's standard library. Range requests read the PNG header,
not the complete image. Results are checkpointed so interrupted runs resume.
"""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
import csv
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import ssl
import struct
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


CATALOGUE_URL = "https://bestdori.com/api/cards/all.5.json"
ASSET_INDEX_URL = "https://bestdori.com/api/explorer/jp/assets/_info.json"
BASE_URL = "https://bestdori.com/assets/jp/characters/resourceset"
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
DEFAULT_FILENAME = "card_after_training.png"
FIELDS = [
    "resource_set", "url", "result", "http_status", "content_type",
    "width", "height", "file_bytes", "header_bytes_read", "content_range",
    "attempts", "checked_at", "error", "card_ids", "rarities", "jp_released", "sources",
]


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class RateLimiter:
    def __init__(self, rate):
        self.interval = 1.0 / rate
        self.next_request = 0.0
        self.lock = threading.Lock()

    def wait(self):
        with self.lock:
            slot = max(time.monotonic(), self.next_request)
            self.next_request = slot + self.interval
        time.sleep(max(0.0, slot - time.monotonic()))


def candidates_from_catalogue(catalogue, filename=DEFAULT_FILENAME):
    grouped = {}
    for card_id, card in catalogue.items():
        resource = card.get("resourceSetName")
        if not isinstance(resource, str) or not re.fullmatch(r"[A-Za-z0-9_]+", resource):
            raise ValueError(f"Invalid resourceSetName for card {card_id}: {resource!r}")
        row = grouped.setdefault(resource, {
            "resource_set": resource,
            "url": f"{BASE_URL}/{resource}_rip/{filename}",
            "card_ids": [], "rarities": [], "jp_released": False,
            "sources": "card_catalogue",
        })
        row["card_ids"].append(str(card_id))
        row["rarities"].append(card.get("rarity"))
        releases = card.get("releasedAt") or []
        row["jp_released"] |= bool(releases and releases[0])
    for row in grouped.values():
        row["card_ids"] = ";".join(sorted(row["card_ids"], key=int))
        row["rarities"] = ";".join(str(x) for x in sorted(set(row["rarities"])))
    return sorted(grouped.values(), key=lambda row: row["resource_set"])


def merge_asset_index(candidates, index, filename=DEFAULT_FILENAME):
    resources = index["characters"]["resourceset"]
    if not isinstance(resources, dict):
        raise ValueError("Asset index characters/resourceset is not a directory mapping")
    grouped = {row["resource_set"]: row for row in candidates}
    for resource in resources:
        if not re.fullmatch(r"[A-Za-z0-9_]+", resource):
            raise ValueError(f"Invalid resource directory: {resource!r}")
        if resource in grouped:
            grouped[resource]["sources"] += ";asset_index"
        else:
            grouped[resource] = {
                "resource_set": resource,
                "url": f"{BASE_URL}/{resource}_rip/{filename}",
                "card_ids": "", "rarities": "", "jp_released": None,
                "sources": "asset_index",
            }
    return sorted(grouped.values(), key=lambda row: row["resource_set"])


def verify(candidate, limiter, timeout, attempts, context=None):
    row = dict(candidate, result="unresolved", http_status=None,
               content_type="", width=None, height=None, file_bytes=None,
               header_bytes_read=0, content_range="", attempts=0,
               checked_at="", error="")
    for attempt in range(1, attempts + 1):
        row["attempts"] = attempt
        limiter.wait()
        retry_delay = min(2 ** attempt, 20)
        try:
            request = Request(candidate["url"], headers={
                "Range": "bytes=0-511",
                "Accept-Encoding": "identity",
                "User-Agent": "BestdoriImageAvailabilityCheck/1.0",
            })
            with urlopen(request, timeout=timeout, context=context) as response:
                row["http_status"] = response.status
                row["content_type"] = response.headers.get_content_type()
                row["content_range"] = response.headers.get("Content-Range", "")
                header = response.read(512)
                row["header_bytes_read"] = len(header)
                match = re.fullmatch(r"bytes 0-(\d+)/(\d+)", row["content_range"])
                if match:
                    row["file_bytes"] = int(match.group(2))
                elif response.status == 200:
                    length = response.headers.get("Content-Length")
                    if length and length.isdigit():
                        row["file_bytes"] = int(length)
                valid = (
                    response.status in (200, 206)
                    and len(header) >= 24
                    and header[:8] == PNG_SIGNATURE
                    and header[8:16] == b"\x00\x00\x00\x0dIHDR"
                    and (response.status != 206 or (match is not None
                         and int(match.group(1)) >= 23
                         and int(match.group(2)) > int(match.group(1))))
                )
                if valid:
                    row["width"], row["height"] = struct.unpack(">II", header[16:24])
                    valid = row["width"] > 0 and row["height"] > 0
                if valid:
                    row["result"] = "accessible"
                    row["error"] = ""
                    break
                if (response.status in (200, 206)
                        and row["content_type"] == "text/html"
                        and header.startswith(b"<!DOCTYPE html><html")
                        and b"<meta property=og:site_name content=Bestdori!>" in header):
                    row["result"] = "unavailable"
                    row["error"] = "Image URL returned the Bestdori homepage HTML fallback"
                    break
                row["error"] = "Response does not contain a valid PNG header at byte zero"
        except HTTPError as error:
            row["http_status"] = error.code
            row["content_type"] = error.headers.get_content_type()
            row["error"] = f"HTTP {error.code}: {error.reason}"
            retry_after = error.headers.get("Retry-After", "")
            if retry_after.isdigit():
                retry_delay = min(max(retry_delay, int(retry_after)), 30)
            error.close()
            if error.code in (404, 410):
                row["result"] = "unavailable"
                break
        except (URLError, TimeoutError, OSError, ValueError) as error:
            row["error"] = f"{type(error).__name__}: {error}"
        if attempt < attempts:
            time.sleep(retry_delay)
    row["checked_at"] = now()
    return row


def write_csv(path, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=FIELDS, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def export_results(output, candidates, results, catalogue_hash, started_at, elapsed, source_info):
    rows = [dict(results[row["url"]], sources=row["sources"])
            for row in candidates if row["url"] in results]
    write_csv(output / "results.csv", rows)
    for result in ("accessible", "unavailable", "unresolved"):
        selected = [row for row in rows if row["result"] == result]
        write_csv(output / f"{result}.csv", selected)
        if result == "accessible":
            urls = [row["url"] for row in selected]
            (output / "accessible_urls.txt").write_text(
                "".join(url + "\n" for url in urls), encoding="utf-8")
            (output / "accessible_urls.json").write_text(
                json.dumps(urls, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    summary = {
        "catalogue_url": CATALOGUE_URL,
        "catalogue_sha256": catalogue_hash,
        "image_filename": source_info["image_filename"],
        "scope": f'JP {source_info["image_filename"]}; unique resource directories from the selected public indexes',
        "verification": "HTTP GET Range bytes=0-511; PNG signature, IHDR and positive dimensions; homepage HTML fallback identified separately",
        "limitation": "Checks header availability, not complete-file integrity; unlisted directories are not enumerated",
        "started_at": started_at, "updated_at": now(),
        "current_run_seconds": round(elapsed, 2),
        "candidate_count": len(candidates), "checked_count": len(rows),
        "pending_count": len(candidates) - len(rows),
        "results": {result: sum(row["result"] == result for row in rows)
                    for result in ("accessible", "unavailable", "unresolved")},
        "http_statuses": dict(Counter(str(row["http_status"]) for row in rows)),
        "dimensions": dict(Counter(
            f'{row["width"]}x{row["height"]}' for row in rows if row["result"] == "accessible")),
        "response_body_bytes_read": sum(row["header_bytes_read"] for row in rows),
        "accessible_image_bytes": sum(row["file_bytes"] or 0 for row in rows
                                      if row["result"] == "accessible"),
        "first_checked_at": min((row["checked_at"] for row in rows), default=None),
        "last_checked_at": max((row["checked_at"] for row in rows), default=None),
        "sources": source_info,
    }
    (output / "summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--filename", choices=(DEFAULT_FILENAME, "card_normal.png"),
                        default=DEFAULT_FILENAME)
    parser.add_argument("--catalogue", type=Path)
    parser.add_argument("--asset-index", type=Path, help="Optional JP Asset Explorer directory index")
    parser.add_argument("--ca-file", type=Path, help="Optional trusted root CA bundle for local Python builds")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--rate", type=float, default=8.0, help="Maximum request starts per second")
    parser.add_argument("--timeout", type=float, default=15.0)
    parser.add_argument("--attempts", type=int, default=3)
    parser.add_argument("--limit", type=int, help="Check only the first N candidates for a pilot")
    parser.add_argument("--retry-unresolved", action="store_true")
    args = parser.parse_args()
    if min(args.workers, args.rate, args.timeout, args.attempts) <= 0:
        parser.error("workers, rate, timeout and attempts must be positive")
    if args.output is None:
        args.output = Path("data/bestdori/normal" if args.filename == "card_normal.png"
                           else "data/bestdori")
    args.output.mkdir(parents=True, exist_ok=True)
    context = ssl.create_default_context(cafile=str(args.ca_file) if args.ca_file else None)
    catalogue_path = args.catalogue or args.output / "cards_all.5.json"
    if not catalogue_path.exists():
        with urlopen(CATALOGUE_URL, timeout=args.timeout, context=context) as response:
            catalogue_path.write_bytes(response.read())
    raw = catalogue_path.read_bytes()
    catalogue_hash = hashlib.sha256(raw).hexdigest()
    catalogue = json.loads(raw)
    all_candidates = candidates_from_catalogue(catalogue, args.filename)
    source_info = {"card_count": len(catalogue), "card_resource_count": len(all_candidates),
                   "image_filename": args.filename}
    if args.asset_index:
        asset_raw = args.asset_index.read_bytes()
        asset_index = json.loads(asset_raw)
        source_info.update({
            "asset_index_url": ASSET_INDEX_URL,
            "asset_index_sha256": hashlib.sha256(asset_raw).hexdigest(),
            "asset_resource_count": len(asset_index["characters"]["resourceset"]),
        })
        all_candidates = merge_asset_index(all_candidates, asset_index, args.filename)
    candidates = all_candidates[:args.limit] if args.limit is not None else all_candidates
    write_csv(args.output / "candidates.csv", all_candidates)
    journal_path = args.output / "checks.jsonl"
    results = {}
    if journal_path.exists():
        for line in journal_path.read_text(encoding="utf-8").splitlines():
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue  # Ignore a partial final line after an interrupted write.
            results[row["url"]] = row
    pending = [row for row in candidates if row["url"] not in results
               or (args.retry_unresolved and results[row["url"]]["result"] == "unresolved")]
    limiter = RateLimiter(args.rate)
    start = time.monotonic()
    started_at = now()
    print(json.dumps({"event": "start", "candidates": len(candidates),
                      "pending": len(pending), "workers": args.workers,
                      "requests_per_second": args.rate}), flush=True)
    # Repair a missing trailing newline before appending to an interrupted journal.
    if journal_path.exists() and journal_path.stat().st_size:
        with journal_path.open("rb+") as stream:
            stream.seek(-1, 2)
            if stream.read(1) != b"\n":
                stream.seek(0, 2)
                stream.write(b"\n")
    with journal_path.open("a", encoding="utf-8") as journal:
        with ThreadPoolExecutor(max_workers=args.workers) as executor:
            futures = [executor.submit(verify, row, limiter, args.timeout, args.attempts, context)
                       for row in pending]
            for completed, future in enumerate(as_completed(futures), 1):
                row = future.result()
                results[row["url"]] = row
                journal.write(json.dumps(row, ensure_ascii=False) + "\n")
                journal.flush()
                if completed % 100 == 0 or completed == len(pending):
                    summary = export_results(args.output, candidates, results,
                                             catalogue_hash, started_at, time.monotonic() - start,
                                             source_info)
                    print(json.dumps({"event": "progress", "checked": summary["checked_count"],
                                      "pending": summary["pending_count"],
                                      "results": summary["results"],
                                      "elapsed_seconds": summary["current_run_seconds"]}), flush=True)
    summary = export_results(args.output, candidates, results,
                             catalogue_hash, started_at, time.monotonic() - start, source_info)
    print(json.dumps(summary, ensure_ascii=False), flush=True)
    return 0 if summary["pending_count"] == 0 and not summary["results"].get("unresolved") else 2


if __name__ == "__main__":
    raise SystemExit(main())
