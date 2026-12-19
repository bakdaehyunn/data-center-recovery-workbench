"""Measure the local, read-only INC-001 query flow and optionally join API logs."""

import argparse
import concurrent.futures
import http.client
import json
import math
from pathlib import Path
import time
import urllib.error
import urllib.request
import uuid

INCIDENT_ID = "INC-001"
STAGES = (
    ("semanticFollowUpQueueList", "semanticFollowUpDetail"),
    ("semanticIncidentTimeline", "semanticIncidentEvidence"),
)


def read_query(base_url, query, interaction_id):
    parameters = {} if query == "semanticFollowUpQueueList" else {"incidentIdParam": INCIDENT_ID}
    request = urllib.request.Request(
        f"{base_url}/semantic/query/{query}",
        data=json.dumps({"parameters": parameters}).encode(),
        headers={"Content-Type": "application/json", "X-Interaction-Id": interaction_id},
    )
    started = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            records = json.load(response)["records"]
            status = response.status
            if query == "semanticIncidentEvidence":
                found = {record.get("validationId") or record.get("workOrderId") for record in records}
                if not {"VAL-001", "WO-001"}.issubset(found):
                    status = "unexpected_evidence"
    except urllib.error.HTTPError as error:
        status = error.code
        error.close()
    except (OSError, http.client.HTTPException):
        status = "unreachable"
    except (ValueError, KeyError, TypeError):
        status = "invalid_response"
    return {"query": query, "status": status, "durationMs": round((time.monotonic() - started) * 1000, 1)}


def read_incident(base_url, requests):
    interaction_id = str(uuid.uuid4())
    started = time.monotonic()
    responses = []
    for stage in STAGES:
        pending = [requests.submit(read_query, base_url, query, interaction_id) for query in stage]
        result = [request.result() for request in pending]
        responses.extend(result)
        if any(response["status"] != 200 for response in result):
            break
    return {
        "interactionId": interaction_id,
        "durationMs": round((time.monotonic() - started) * 1000, 1),
        "responses": responses,
    }


def p95(values):
    return sorted(values)[math.ceil(len(values) * 0.95) - 1] if values else None


def summarize(batch, http_logs, fuseki_logs):
    responses = [response for sample in batch["samples"] for response in sample["responses"]]
    api = [event for sample in batch["samples"] for event in http_logs.get(sample["interactionId"], [])]
    dependency = [event for request in api for event in fuseki_logs.get(request["requestId"], [])]
    failed = sum(response["status"] != 200 for response in responses)
    return {
        "concurrency": batch["concurrency"],
        "samples": len(batch["samples"]),
        "requests": len(responses),
        "failedRequests": failed,
        "upstreamTimeouts": sum(event.get("errorKind") == "dependency_timeout" for event in api) if api else None,
        "clientFailures": sum(response["status"] == "unreachable" for response in responses),
        "interactionP95Ms": p95([sample["durationMs"] for sample in batch["samples"]]),
        "httpP95Ms": p95([response["durationMs"] for response in responses]),
        "fusekiP95Ms": p95([event["durationMs"] for event in dependency]),
        "fusekiCallsPerInteraction": round(len(dependency) / len(batch["samples"]), 2) if api else None,
        "matchedHttpLogs": len(api),
    }


def load_logs(path):
    http, fuseki = {}, {}
    if path:
        for line in path.read_text().splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if not isinstance(event, dict):
                continue
            if event.get("event") == "http_request_completed" and event.get("interactionId"):
                http.setdefault(event["interactionId"], []).append(event)
            if event.get("event") == "fuseki_query_completed" and event.get("requestId"):
                fuseki.setdefault(event["requestId"], []).append(event)
    return http, fuseki


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:18080")
    parser.add_argument("--levels", default="1,10,30")
    parser.add_argument("--rounds", type=int, default=3)
    parser.add_argument("--save", type=Path)
    parser.add_argument("--samples", type=Path, help="Aggregate a previously saved run without sending traffic.")
    parser.add_argument("--logs", type=Path, help="Join Kotlin JSON logs with sampled interaction IDs.")
    args = parser.parse_args()

    if args.samples:
        batches = json.loads(args.samples.read_text())
    else:
        levels = [int(level) for level in args.levels.split(",")]
        if args.rounds < 1 or any(level < 1 for level in levels):
            parser.error("levels and rounds must be positive")
        batches = []
        base_url = args.url.rstrip("/")
        with concurrent.futures.ThreadPoolExecutor(max_workers=2 * max(levels)) as requests:
            read_incident(base_url, requests)  # Warm the query path outside the measured samples.
            for level in levels:
                samples = []
                with concurrent.futures.ThreadPoolExecutor(max_workers=level) as interactions:
                    for _ in range(args.rounds):
                        pending = [interactions.submit(read_incident, base_url, requests) for _ in range(level)]
                        samples.extend(request.result() for request in pending)
                batches.append({"concurrency": level, "samples": samples})

    if args.save:
        args.save.write_text(json.dumps(batches, indent=2) + "\n")
    http, fuseki = load_logs(args.logs)
    print(json.dumps([summarize(batch, http, fuseki) for batch in batches], indent=2))


if __name__ == "__main__":
    main()
