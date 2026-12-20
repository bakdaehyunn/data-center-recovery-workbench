#!/usr/bin/env python3
"""Exercise application-side Redis with mixed synthetic cases on two kind API Pods."""

import argparse
import concurrent.futures
import contextlib
import json
from pathlib import Path
import random
import re
import subprocess
import time

from check_ups_shared_revisions import EVIDENCE, REVISION, SNAPSHOT, expect_status, request
from measure_recovery_reads import p95
from verify_fuseki_restore import Cluster, ROOT, apply, create_namespace, require

DETAIL = "/semantic/query/semanticFollowUpDetail"
CASE_IDS = ["INC-001", *(f"INC-CACHE-{number:03d}" for number in range(1, 13))]


def lookup(api, case, path=EVIDENCE, revision=None):
    payload, headers = request(api, path, revision=revision, parameters={"incidentIdParam": case})
    require(payload["recordCount"] > 0 and all(row["incidentId"] == case for row in payload["records"]),
            f"{case} returned empty or unrelated records")
    require(headers["X-Query-Cache"] in {"hit", "miss", "fallback"}, f"Cache not configured on {api}")
    require(headers[REVISION] and (revision is None or headers[REVISION] == revision), "Wrong revision")
    return payload, headers


def mixed_workload(apis, revision):
    # Most handoff traffic revisits three incidents; the remaining requests visit ten other incidents.
    requests = CASE_IDS.copy()
    rng = random.Random(23)
    requests += rng.choices(CASE_IDS, weights=[30, 20, 15] + [3] * 10, k=107)
    rng.shuffle(requests)

    def sample(pair):
        index, case = pair
        start = time.monotonic()
        headers = [lookup(apis[index % len(apis)], case, query, revision)[1] for query in (DETAIL, EVIDENCE)]
        return (time.monotonic() - start) * 1000, headers

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        samples = list(pool.map(sample, enumerate(requests)))
    status = [header["X-Query-Cache"] for _, headers in samples for header in headers]
    instances = {header["X-API-Instance"] for _, headers in samples for header in headers}
    require(len(instances) == 2 and "fallback" not in status and "hit" in status and "miss" in status,
            "Mixed workload did not reach both API Pods or did not exercise both cache paths")
    return {"cases": len(set(requests)), "interactions": len(requests), "apiPods": len(instances),
            "hits": status.count("hit"), "misses": status.count("miss"),
            "hitRatePercent": round(100 * status.count("hit") / len(status), 1),
            "interactionP95Ms": round(p95([elapsed for elapsed, _ in samples]), 1)}


def prepare(cluster, namespace):
    symbols = subprocess.check_output(["kubectl", "kustomize", str(ROOT / "deploy/ups-kubernetes-redis")], text=True)
    docs = symbols.replace("dcai-ups-revisions", namespace).split("---\n")
    writer, = [doc for doc in docs if "kind: StatefulSet\n" in doc and re.search(r"^  name: ups-writer$", doc, re.M)]
    mixed = cluster.run("set", "env", "--local", "-f", "-", "-o", "yaml",
                        "DCAI_UPS_SIMULATION_BACKGROUND_CASES=12", namespace=namespace, data=writer.encode()).decode()
    create_namespace(cluster, namespace)
    apply(cluster, [mixed if doc == writer else doc for doc in docs], namespace)
    for rollout in ("statefulset/ups-writer", "deployment/ups-api", "deployment/ups-redis"):
        cluster.run("rollout", "status", rollout, "--timeout=120s", namespace=namespace)


def validate(cluster, namespace):
    reader_pods = cluster.run("get", "pods", "-l", "app=ups-api", "-o", "name", namespace=namespace).decode().splitlines()
    require(len(reader_pods) == 2, "Expected two API Pods")
    with contextlib.ExitStack() as forwards:
        apis = [forwards.enter_context(cluster.forward(namespace, pod, 18081)) for pod in reader_pods]
        old, _ = request(apis[0], SNAPSHOT)
        require(old["elapsedSeconds"] == 0, "Expected an unused simulation")
        failed_revision = cluster.advance(namespace, old["revision"])
        mixed = mixed_workload(apis, failed_revision)
        print(json.dumps({"mixed": mixed}), flush=True)
        old_evidence, h = lookup(apis[0], "INC-001", revision=failed_revision)
        second_old, second_headers = lookup(apis[1], "INC-001", revision=failed_revision)
        require(old_evidence == second_old and h["X-Query-Cache"] == second_headers["X-Query-Cache"] == "hit",
                "Two API Pods did not share the same warm result")
        require(second_headers["X-Request-Id"] != h["X-Request-Id"], "A cached response reused a request ID")

        new = cluster.advance(namespace, failed_revision)
        evidence, headers = lookup(apis[0], "INC-001")
        require(headers[REVISION] == new and headers["X-Query-Cache"] == "miss", "Active read reused the previous revision")
        require(not any(row.get("validationId") == "VAL-001-RERUN" for row in old_evidence["records"]) and
                any(row.get("validationId") == "VAL-001-RERUN" for row in evidence["records"]),
                "New revision did not expose the revalidation record")
        other, hit = lookup(apis[1], "INC-001", revision=new)
        require(evidence == other and hit["X-Query-Cache"] == "hit", "New revision was not shared across Pods")
        old_again, _ = lookup(apis[0], "INC-001", revision=failed_revision)
        require(old_again == old_evidence, "A historical pin returned new evidence")

        redis_pods = cluster.run("get", "pods", "-l", "app=ups-redis", "-o", "name", namespace=namespace).decode().splitlines()
        require(len(redis_pods) == 1, "Expected one Redis Pod")
        cluster.run("scale", "deployment/ups-redis", "--replicas=0", namespace=namespace)
        cluster.run("wait", "--for=delete", redis_pods[0], "--timeout=70s", namespace=namespace)
        for api in apis:
            direct, fallback = lookup(api, "INC-001", revision=new)
            require(fallback["X-Query-Cache"] == "fallback" and direct == evidence, "Redis loss interrupted the Fuseki read")
            request(api, "/health/ready")
        cluster.run("scale", "deployment/ups-redis", "--replicas=1", namespace=namespace)
        cluster.run("rollout", "status", "deployment/ups-redis", "--timeout=90s", namespace=namespace)
        for _ in range(20):
            lookup(apis[0], "INC-001", revision=new)
            after, hit = lookup(apis[1], "INC-001", revision=new)
            if after == evidence and hit["X-Query-Cache"] == "hit":
                break
            time.sleep(0.4)
        else:
            raise RuntimeError("The shared cache did not recover after restart")

        # Redis has a warm copy but cannot serve without a current Fuseki revision.
        cluster.scale_stateful(namespace, "ups-fuseki", 0)
        try:
            for api in apis:
                expect_status(503, api, EVIDENCE, revision=new, parameters={"incidentIdParam": "INC-001"})
        finally:
            cluster.scale_stateful(namespace, "ups-fuseki", 1)
        print(json.dumps({"mixed": mixed, "warmCrossPod": True, "newRevisionIsolated": True,
                          "redisOutageFallback": True, "cacheRecovered": True, "warmCacheCannotReplaceFuseki": True}), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kubeconfig", type=Path, required=True)
    parser.add_argument("--namespace", required=True, help="New kind namespace for the cache trial")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z][a-z0-9-]{1,58}[a-z0-9]", args.namespace):
        parser.error("Use a lowercase Kubernetes namespace name")
    cluster = Cluster(args.kubeconfig)
    prepare(cluster, args.namespace)
    validate(cluster, args.namespace)


if __name__ == "__main__":
    main()
