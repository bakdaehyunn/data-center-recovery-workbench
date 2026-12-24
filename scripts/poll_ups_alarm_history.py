#!/usr/bin/env python3
"""Read the incremental history of a synthetic, replayable UPS alarm source.

This is deliberately a local append-only JSONL fixture, not a claim about a
real vendor API. Confirmed intake precedes the durable source checkpoint.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import time

from send_ups_alarms import INGRESS, SOURCE, deliver, encode, store


def digest(data):
    return hashlib.sha256(data).hexdigest()


def poll(history, cursor, submit, limit=None):
    state = json.loads(cursor.read_text()) if cursor.exists() else {
        "offset": 0, "prefixSha256": digest(b""), "throughVersion": 0,
    }
    offset = state["offset"]
    # The complete local fixture is bounded. A real source API needs its own
    # pagination/cursor and a reliable high watermark, not a scan of every event.
    with history.open("rb") as source:
        snapshot = source.read(1024 * 1024 + 1)
    if len(snapshot) > 1024 * 1024:
        raise ValueError("Synthetic history exceeds the 1MiB fixture bound")
    prefix = snapshot[:offset]
    if len(prefix) != offset or digest(prefix) != state["prefixSha256"]:
        raise ValueError("Source history changed/truncated; reconcile the gap before advancing the cursor")

    records = []
    watermark = state["throughVersion"]
    for line in snapshot[offset:].splitlines(keepends=True):
        if len(line) > 4097 or not line.endswith(b"\n"):
            raise ValueError("Source history contains an oversized/incomplete record")
        raw = line.rstrip(b"\r\n")
        if not raw or len(raw) > 4096:
            raise ValueError("Invalid source record")
        record = json.loads(raw)
        if not isinstance(record, dict) or any(record.get(key) != value for key, value in SOURCE.items()):
            raise ValueError("Unexpected source record identity")
        version = record.get("recordVersion")
        if type(version) is not int or version not in (1, 2):
            raise ValueError("Invalid source record version")
        watermark = max(watermark, version)
        records.append((line, raw, version))

    checksum = hashlib.sha256(prefix)
    count = 0
    for line, raw, version in records[:limit]:
        status, response = submit(INGRESS, raw)
        if status not in (200, 202) or response.get("status") not in ("queued", "accepted", "duplicate"):
            raise RuntimeError("Source cursor not advanced: receipt was not confirmed")
        checksum.update(line)
        offset += len(line)
        state = {"offset": offset, "prefixSha256": checksum.hexdigest(),
                 "throughVersion": max(state["throughVersion"], version)}
        store(cursor, state)
        count += 1
    # A page limit is not proof of currency: advertise the observed source
    # watermark, not merely the last record successfully queued this poll.
    status, _ = submit(INGRESS + "/heartbeat", encode({**SOURCE, "throughVersion": watermark}))
    if status != 200:
        raise RuntimeError("Source heartbeat could not be confirmed")
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--history", type=Path, required=True)
    parser.add_argument("--cursor", type=Path, required=True)
    parser.add_argument("--url", required=True, help="Private synthetic receiver URL")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--follow", action="store_true")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("Limit must be positive")
    token = os.environ.get("DCAI_UPS_ALARM_TOKEN")
    if not token:
        parser.error("Set DCAI_UPS_ALARM_TOKEN")
    if args.history.resolve() == args.cursor.resolve():
        parser.error("History and cursor must be distinct")
    while True:
        try:
            count = poll(args.history, args.cursor,
                         lambda path, body: deliver(args.url, path, body, token), args.limit)
            print(json.dumps({"confirmedNewRecords": count}), flush=True)
        except (OSError, RuntimeError):
            if not args.follow:
                raise
            print("Source or receiver unavailable: cursor retained", flush=True)
        if not args.follow:
            break
        time.sleep(5)


if __name__ == "__main__":
    main()
