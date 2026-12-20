#!/usr/bin/env python3
"""Exercise the shared UPS publication or measure read continuity through a Service."""

import argparse
import concurrent.futures
import json
import time
import urllib.error
import urllib.request

SNAPSHOT = "/semantic/ups-simulation"
REVISION = "X-Simulation-Revision"
INCIDENT = {"incidentIdParam": "INC-001"}
QUEUE = "/semantic/query/semanticFollowUpQueueList"
EVIDENCE = "/semantic/query/semanticIncidentEvidence"
TRUST = "/semantic/query/semanticTrustFindingList"


def request(base, path, *, revision=None, parameters=None, advance=False):
    headers = {"Connection": "close"}
    body = None
    if revision:
        headers[REVISION] = revision
    if parameters is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps({"parameters": parameters}).encode()
    if advance:
        headers["X-UPS-Simulation-Control"] = "advance"
        body = b""
    with urllib.request.urlopen(
        urllib.request.Request(base + path, data=body, headers=headers), timeout=10
    ) as response:
        return json.load(response), response.headers


def expect_status(status, *args, **kwargs):
    try:
        request(*args, **kwargs)
    except urllib.error.HTTPError as error:
        if error.code == status:
            return
        raise
    raise RuntimeError(f"Expected HTTP {status}")


def check_query(base, path, revision, parameters):
    payload, headers = request(base, path, revision=revision, parameters=parameters)
    assert headers[REVISION] == revision
    for row in payload["records"]:
        if row.get("graphUri"):
            assert row["graphUri"].endswith(f":{revision}"), row
    return payload, headers


def verify(writer, readers, scenario):
    snapshot, _ = request(readers[0], SNAPSHOT)
    assert snapshot["elapsedSeconds"] == 0, "Use a fresh test dataset"
    instances = set()
    seen = set()
    disconnected = False
    while True:
        revision = snapshot["revision"]
        assert revision not in seen
        seen.add(revision)
        evidence_ids = {record["id"] for record in snapshot["evidence"]}
        assert snapshot["policyId"] in evidence_ids
        for gate in snapshot["gates"]:
            assert gate["evidenceId"] is None or gate["evidenceId"] in evidence_ids
        if snapshot.get("approvalId"):
            assert "APPROVAL-001" in evidence_ids
            assert all(gate["state"] == "SATISFIED" for gate in snapshot["gates"])
        if snapshot["validationSource"]["status"] != "CURRENT":
            disconnected = True
            assert snapshot["status"] == "UNKNOWN" and not snapshot.get("approvalId")
        if scenario == "validation-outage" and snapshot["elapsedSeconds"] == 25:
            assert "APPROVAL-001" in evidence_ids and not snapshot.get("approvalId")
        for base in readers:
            same, headers = request(base, SNAPSHOT, revision=revision)
            assert same == snapshot and headers[REVISION] == revision
            instances.add(headers["X-API-Instance"])
            queue, _ = check_query(base, QUEUE, revision, {})
            assert queue["recordCount"] == 1
            assert queue["records"][0]["incidentId"] == "INC-001"
            evidence, _ = check_query(base, EVIDENCE, revision, INCIDENT)
            assert evidence["recordCount"] > 0
            trust, _ = check_query(base, TRUST, revision, {})
            page, _ = check_query(base, TRUST, revision, {"page": "1", "pageSize": "10"})
            assert page["pageInfo"]["totalRecords"] == trust["recordCount"]
            expect_status(409, base, SNAPSHOT, revision="missing-revision")
            expect_status(404, base, SNAPSHOT + "/advance", advance=True)
        print(snapshot["elapsedSeconds"], snapshot["status"], snapshot.get("approvalId"), revision, flush=True)
        result, _ = request(writer, SNAPSHOT + "/advance", advance=True)
        if not result["advanced"]:
            break
        previous, _ = request(readers[-1], SNAPSHOT, revision=revision)
        assert previous["revision"] == revision
        snapshot, _ = request(readers[0], SNAPSHOT)
        assert snapshot["revision"] == result["revision"]
    assert snapshot["completed"]
    assert snapshot.get("approvalId") == "APPROVAL-001"
    assert disconnected == (scenario == "validation-outage")
    if len(set(readers)) > 1:
        assert len(instances) > 1
    print(f"Verified {len(seen)} revisions across {len(instances)} API instances.", flush=True)


def probe_sample(base):
    started = time.monotonic()
    try:
        snapshot, _ = request(base, SNAPSHOT)
        revision = snapshot["revision"]
        evidence, headers = check_query(base, EVIDENCE, revision, INCIDENT)
        assert evidence["recordCount"] > 0
        return started, "ok", headers["X-API-Instance"], revision
    except urllib.error.HTTPError as error:
        return started, f"http_{error.code}", None, None
    except OSError as error:
        reason = getattr(error, "reason", error)
        return started, "timeout" if isinstance(reason, TimeoutError) else "connection_error", None, None
    except (AssertionError, KeyError, ValueError):
        return started, "inconsistent_response", None, None


def measure(base, seconds):
    start = time.monotonic()
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        samples = []
        for tick in range(seconds):
            time.sleep(max(0, start + tick - time.monotonic()))
            samples.append(pool.submit(probe_sample, base))
        results = [sample.result() for sample in samples]
    counts = {}
    outage_started = None
    observed_outages = []
    for timestamp, outcome, instance, revision in results:
        print(json.dumps({"second": round(timestamp - start, 2), "outcome": outcome, "instance": instance, "revision": revision}))
        counts[outcome] = counts.get(outcome, 0) + 1
        if outcome != "ok" and outage_started is None:
            outage_started = timestamp
        if outcome == "ok" and outage_started is not None:
            observed_outages.append(round(timestamp - outage_started, 2))
            outage_started = None
    print(json.dumps({"counts": counts, "observedOutagesSeconds": observed_outages, "outageAtEnd": outage_started is not None}))
    return counts.get("inconsistent_response", 0) == 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("verify")
    check.add_argument("writer")
    check.add_argument("readers", nargs="+")
    check.add_argument("--scenario", choices=["normal", "validation-outage"], default="normal")
    probe = commands.add_parser("probe")
    probe.add_argument("api")
    probe.add_argument("--seconds", type=int, default=60)
    args = parser.parse_args()
    if args.command == "verify":
        verify(args.writer, args.readers, args.scenario)
    elif not measure(args.api, args.seconds):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
