#!/usr/bin/env python3
"""Compare same-snapshot reads across cache and reader budgets on a synthetic kind trial.

Use an isolated existing namespace with the queued overlay, no sender or
fixture advancement during each measured trial. Changes only the reader
Deployment and restores the original specification on exit.
"""
import argparse
import concurrent.futures
import contextlib
import json
import time
import uuid
import subprocess

from check_ups_shared_revisions import EVIDENCE, REVISION, SNAPSHOT, request
from measure_recovery_reads import p95
from verify_fuseki_restore import Cluster, require

DETAIL = "/semantic/query/semanticFollowUpDetail"


def resources(cluster, namespace, pods):
    result = {}
    for pod in pods:
        try:
            raw = cluster.run("exec", pod, "-c", "api", "--", "sh", "-c",
                              "cat /sys/fs/cgroup/cpu.stat; cat /sys/fs/cgroup/memory.current",
                              namespace=namespace).decode().splitlines()
            result[pod] = {key: int(value) for key, value in
                           (line.split() for line in raw[:-1])}
            result[pod]["memoryBytes"] = int(raw[-1])
        except (ValueError, OSError, subprocess.CalledProcessError):
            return None
    return result


def workload(cluster, namespace, revision, workers, interactions):
    listing = json.loads(cluster.run("get", "pods", "-l", "app=ups-api", "-o", "json", namespace=namespace))
    pods = ["pod/" + item["metadata"]["name"] for item in listing["items"]
            if not item["metadata"].get("deletionTimestamp") and item["status"]["phase"] == "Running"]
    before = resources(cluster, namespace, pods)
    with contextlib.ExitStack() as stack:
        apis = [stack.enter_context(cluster.forward(namespace, pod, 18081)) for pod in pods]

        def one(i):
            start = time.monotonic()
            cache, ids = [], []
            for path in (DETAIL, EVIDENCE):
                try:
                    payload, headers = request(apis[i % len(apis)], path, revision=revision,
                                               parameters={"incidentIdParam": "INC-001"})
                except OSError:
                    return (time.monotonic() - start) * 1000, cache, ids, False
                require(payload["recordCount"] > 0 and headers[REVISION] == revision, "Wrong snapshot")
                cache.append(headers.get("X-Query-Cache", "disabled"))
                ids.append(headers["X-Request-Id"])
            return (time.monotonic() - start) * 1000, cache, ids, True

        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            samples = list(pool.map(one, range(interactions)))
    after = resources(cluster, namespace, pods)
    states = [status for _, statuses, _, _ in samples for status in statuses]
    ids = {request_id for _, _, requests, _ in samples for request_id in requests}
    # These existing query dependency logs count approved query calls; not the
    # uncached revision/health checks. Only report a complete match.
    logs = {}
    time.sleep(1)
    for pod in pods:
        try:
            lines = cluster.run("logs", pod, "-c", "api", "--since=5m", namespace=namespace).decode().splitlines()
            for line in lines:
                try:
                    event = json.loads(line)
                    if isinstance(event, dict) and event.get("event") == "http_request_completed" and event.get("requestId") in ids:
                        logs[event["requestId"]] = event
                except ValueError:
                    pass
        except subprocess.CalledProcessError:
            pass
    stats = None
    if before is not None and after is not None and set(before) == set(after):
        stats = {pod: {key: after[pod][key] - before[pod][key] for key in
                      ("usage_usec", "nr_throttled", "throttled_usec") if key in before[pod] and key in after[pod]}
                 | {"memoryAfterBytes": after[pod]["memoryBytes"]} for pod in pods}
    return {"replicas": len(apis), "concurrency": workers, "interactions": interactions,
            "successfulP95Ms": p95([ms for ms, _, _, success in samples if success]),
            "failedInteractions": sum(not success for _, _, _, success in samples),
            "hits": states.count("hit"), "misses": states.count("miss"),
            "fallback": states.count("fallback"), "disabled": states.count("disabled"),
            "approvedQueryDependencyCalls": sum(log["dependencyCalls"] for log in logs.values()) if ids and len(logs) == len(ids) else None,
            "matchedRequestLogs": len(logs), "responseRequestIds": len(ids), "apiCgroupStats": stats}


def configure(cluster, namespace, count, cache):
    api = {"name": "api", "resources": {
        "requests": {"cpu": f"{400 // count}m", "memory": f"{768 // count}Mi"},
        "limits": {"cpu": f"{1000 // count}m", "memory": f"{1472 // count}Mi"}}}
    api["env"] = [{"name": "DCAI_REDIS_URL", "value": "redis://ups-redis:6379"},
                  {"name": "DCAI_REDIS_DATASET_GENERATION", "value": "trial-" + uuid.uuid4().hex, "valueFrom": None}] if cache else [
        {"name": "DCAI_REDIS_URL", "$patch": "delete"}]
    patch = {"spec": {"replicas": count, "template": {"spec": {"containers": [api]}}}}
    cluster.run("patch", "deployment/ups-api", "--type=strategic", "-p", json.dumps(patch), namespace=namespace)
    cluster.run("rollout", "status", "deployment/ups-api", "--timeout=150s", namespace=namespace)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kubeconfig", required=True)
    parser.add_argument("--namespace", required=True)
    parser.add_argument("--interactions", type=int, default=24)
    parser.add_argument("--advance-revision", action="store_true", help="Advance the synthetic fixture once after fixed-revision trials")
    args = parser.parse_args()
    require(4 <= args.interactions <= 120, "Use 4–120 synthetic interactions")
    cluster = Cluster(args.kubeconfig)
    original = json.loads(cluster.run("get", "deployment/ups-api", "-o", "json", namespace=args.namespace))
    # Restore exactly the original reader pod template and replica count even if a trial fails.
    restore = [{"op": "replace", "path": "/spec/replicas", "value": original["spec"]["replicas"]},
               {"op": "replace", "path": "/spec/template", "value": original["spec"]["template"]}]
    rows = []
    try:
        for count, cache in ((1, False), (2, False), (2, True)):
            configure(cluster, args.namespace, count, cache)
            with cluster.forward(args.namespace, "service/ups-api", 18081) as api:
                snapshot, _ = request(api, SNAPSHOT)
            revision = snapshot["revision"]
            if rows:
                require(revision == rows[0]["revision"], "Fixture changed between experiments; rerun on fixed revision")
            cold = workload(cluster, args.namespace, revision, 4, args.interactions)
            warm = workload(cluster, args.namespace, revision, 4, args.interactions)
            rows.append({"revision": revision, "cache": cache, "cold": cold, "warm": warm})
            print(json.dumps(rows[-1]), flush=True)
        transition = None
        if args.advance_revision:
            old = rows[-1]["revision"]
            new = cluster.advance(args.namespace, old)
            transition = {"old": old, "new": new,
                          "cold": workload(cluster, args.namespace, new, 4, args.interactions),
                          "warm": workload(cluster, args.namespace, new, 4, args.interactions)}
        print(json.dumps({"trials": rows, "revisionTransition": transition, "apiContainerCpuLimitTotal": "1000m",
                          "apiContainerMemoryLimitTotal": "1472Mi",
                          "extraSidecarResourcePerPod": True,
                          "productionSLA": False}))
    finally:
        cluster.run("patch", "deployment/ups-api", "--type=json", "-p", json.dumps(restore),
                    namespace=args.namespace)
        cluster.run("rollout", "status", "deployment/ups-api", "--timeout=150s", namespace=args.namespace)


if __name__ == "__main__":
    main()
