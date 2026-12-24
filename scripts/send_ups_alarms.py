#!/usr/bin/env python3
"""Send the INC-001 synthetic UPS alarm from a separate process."""

import argparse
import http.client
import json
import os
from pathlib import Path
import tempfile
import time
import urllib.error
import urllib.request

INGRESS = "/ingest/ups-alarms"
SOURCE = {"schemaVersion": 1, "sourceSystem": "facility-monitoring", "sourceRecordId": "UPS-A-OUTPUT-001"}
STATES = {1: ("ACTIVE", "2026-06-08T22:00:00Z"), 2: ("CLEARED", "2026-06-09T00:40:00Z")}


def alarm(version):
    state, occurred = STATES[version]
    return {**SOURCE, "externalAssetId": "UPS-A", "alarmCode": "OUTPUT_LOSS",
            "recordVersion": version, "state": state, "occurredAt": occurred}


def encode(payload):
    return json.dumps(payload, separators=(",", ":")).encode()


def post(base, path, body, token):
    request = urllib.request.Request(base + path, data=body, headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json",
    })
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        with error:
            try:
                return error.code, json.load(error)
            except (ValueError, UnicodeError):
                return error.code, {"status": error.reason}


def deliver(base, path, body, token):
    for attempt in range(3):
        try:
            status, response = post(base, path, body, token)
            if status != 503:
                return status, response
        except (OSError, http.client.HTTPException):
            if attempt == 2:
                raise
        if attempt < 2:
            time.sleep(1)
    return status, response


def store(path, state):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w") as file:
        temp = Path(file.name)
        json.dump(state, file)
        file.flush()
        os.fsync(file.fileno())
    try:
        temp.replace(path)
        # Persist the rename, not just the content; retries remain safe if a
        # confirmed receipt precedes a lost checkpoint.
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("active", "clear", "heartbeat"))
    parser.add_argument("--url", required=True, help="Private writer base URL")
    parser.add_argument("--state", type=Path, required=True, help="Sender state file, unique per trial")
    parser.add_argument("--follow", action="store_true", help="Keep syncing every five seconds after the initial send")
    args = parser.parse_args()
    token = os.environ.get("DCAI_UPS_ALARM_TOKEN")
    if not token:
        parser.error("Set DCAI_UPS_ALARM_TOKEN")
    state = json.loads(args.state.read_text()) if args.state.exists() else {"outbox": {}, "acknowledged": []}
    if args.command != "heartbeat":
        version = 1 if args.command == "active" else 2
        state["outbox"].setdefault(str(version), encode(alarm(version)).decode())
        store(args.state, state)

    while True:
        watermark = max(map(int, state["outbox"]), default=0)
        status, result = deliver(args.url, INGRESS + "/heartbeat",
                                 encode({**SOURCE, "throughVersion": watermark}), token)
        if status != 200:
            raise SystemExit(f"Heartbeat rejected ({status}) {result}")
        for version, body in sorted(state["outbox"].items()):
            if version in state["acknowledged"]:
                continue
            status, result = deliver(args.url, INGRESS, body.encode(), token)
            if status not in {200, 202}:
                raise SystemExit(f"Alarm rejected ({status}) {result}")
            state["acknowledged"].append(version)
            store(args.state, state)
            print(json.dumps({"httpStatus": status, **result}), flush=True)
        if not args.follow:
            break
        time.sleep(5)


if __name__ == "__main__":
    main()
