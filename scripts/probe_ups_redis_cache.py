#!/usr/bin/env python3
"""Compare a shared Redis cache with direct query reads on two UPS API Pods."""

import argparse
import concurrent.futures
import json
import time
import uuid

from check_ups_shared_revisions import EVIDENCE, INCIDENT, QUEUE, REVISION, SNAPSHOT, check_query, request
from measure_recovery_reads import p95

QUERIES = (
    (QUEUE, {}),
    ("/semantic/query/semanticFollowUpDetail", INCIDENT),
    ("/semantic/query/semanticIncidentTimeline", INCIDENT),
    (EVIDENCE, INCIDENT),
)


def read(api, cache, generation, revision):
    started = time.monotonic()
    # Recheck the authoritative decision before using any cached evidence.
    decision, headers = request(api, SNAPSHOT)
    if decision["revision"] != revision or headers[REVISION] != revision:
        raise RuntimeError("Active revision changed during this fixed-revision measurement")
    records, hits, calls = {}, 0, 0
    for path, parameters in QUERIES:
        key = json.dumps([generation, revision, path, parameters], sort_keys=True, separators=(",", ":"))
        cached = cache.get(key) if cache else None
        if cached is None:
            payload, _ = check_query(api, path, revision, parameters)
            calls += 1
            if cache:
                cache.set(key, json.dumps(payload), ex=60)
        else:
            payload = json.loads(cached)
            hits += 1
        records[path] = sorted(json.dumps(row, sort_keys=True) for row in payload["records"])
    return {
        "instance": headers["X-API-Instance"], "durationMs": (time.monotonic() - started) * 1000,
        "hits": hits, "queryCalls": calls, "records": records,
    }


def trial(apis, cache, reference, generation, revision, samples, concurrency):
    with concurrent.futures.ThreadPoolExecutor(max_workers=concurrency) as pool:
        pending = [pool.submit(read, apis[i % len(apis)], cache, generation, revision) for i in range(samples)]
        results = [task.result() for task in pending]
    if any(result["records"] != reference for result in results):
        raise RuntimeError("Evidence or case data differs from the direct reference")
    instances = {result["instance"] for result in results}
    if len(instances) != 2:
        raise RuntimeError("The sample did not reach two distinct API Pods")
    return {
        "samples": samples, "instances": len(instances), "p95Ms": round(p95([item["durationMs"] for item in results]), 1),
        "queryRequests": sum(item["queryCalls"] for item in results),
        "snapshotRequests": samples, "cacheHits": sum(item["hits"] for item in results),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apis", nargs=2, help="Direct port-forward URL for each API Pod")
    parser.add_argument("--redis-url", required=True)
    parser.add_argument("--samples", type=int, default=40)
    parser.add_argument("--concurrency", type=int, default=8)
    args = parser.parse_args()
    if args.samples < 2 or args.concurrency < 1:
        parser.error("Require at least two samples and positive concurrency")

    from redis import Redis

    generation = "ups-cache-probe-" + uuid.uuid4().hex
    cache = Redis.from_url(args.redis_url, socket_timeout=3, socket_connect_timeout=3)
    cache.ping()
    snapshot, _ = request(args.apis[0], SNAPSHOT)
    revision = snapshot["revision"]
    reference = read(args.apis[0], None, generation, revision)["records"]
    if read(args.apis[1], None, generation, revision)["records"] != reference:
        raise RuntimeError("API Pods disagree before the cache test")

    baseline = trial(args.apis, None, reference, generation, revision, args.samples, args.concurrency)
    cold = trial(args.apis, cache, reference, generation, revision, args.samples, args.concurrency)
    warm = trial(args.apis, cache, reference, generation, revision, args.samples, args.concurrency)
    print(json.dumps({"revision": revision, "baseline": baseline, "coldCache": cold, "warmCache": warm}, indent=2))


if __name__ == "__main__":
    main()
