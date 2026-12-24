#!/usr/bin/env python3
"""Exercise the queued critical-alarm boundary on a fresh isolated kind namespace.

No production equipment or account is contacted. This script is an executable
verification plan; its output is a measurement only when actually run.
"""
import argparse
import contextlib
import json
import re
import secrets
import subprocess
import time

from check_ups_shared_revisions import SNAPSHOT, expect_status, request
from send_ups_alarms import INGRESS, SOURCE, alarm, encode, post
from verify_fuseki_restore import Cluster, ROOT, apply, create_namespace, require

QUEUE = "ups-critical-v1"
ACTIVE = "UPS-ALARM-001-ACTIVE"


def wait_for(check, description, seconds=90):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            value = check()
            if value:
                return value
        except (OSError, RuntimeError):
            pass
        time.sleep(1)
    raise RuntimeError(f"Timed out: {description}")


def queue_depth(cluster, namespace):
    body = cluster.run("exec", "ups-rabbitmq-0", "--", "rabbitmqctl", "-q",
                       "list_queues", "name", "messages_ready", "messages_unacknowledged",
                       "--formatter", "json", namespace=namespace)
    rows = json.loads(body)
    result = next((row for row in rows if row["name"] == QUEUE), None)
    return 0 if result is None else result["messages_ready"] + result["messages_unacknowledged"]


def prepare(cluster, namespace, image, token):
    rendered = subprocess.check_output(["kubectl", "kustomize", str(ROOT / "deploy/ups-kubernetes-queued")], text=True)
    docs = rendered.replace("dcai-ups-revisions", namespace).replace("dcai-ups-semantic:local", image).split("---\n")
    create_namespace(cluster, namespace)
    for name, data in (
        ("ups-alarm-sender", {"token": token}),
        ("ups-rabbitmq-auth", {"username": "ups", "password": secrets.token_hex(24)}),
    ):
        cluster.create({"apiVersion": "v1", "kind": "Secret", "metadata": {"name": name},
                        "stringData": data}, namespace)
    apply(cluster, docs, namespace)
    for rollout in ("statefulset/ups-fuseki", "statefulset/ups-rabbitmq", "statefulset/ups-writer",
                    "deployment/ups-receiver", "deployment/ups-api", "deployment/ups-redis"):
        cluster.run("rollout", "status", rollout, "--timeout=150s", namespace=namespace)


def verify(cluster, namespace, token):
    pods = cluster.run("get", "pods", "-l", "app=ups-api", "-o", "name", namespace=namespace).decode().splitlines()
    require(len(pods) == 2, "Expected two reader Pods")
    with contextlib.ExitStack() as stack:
        apis = [stack.enter_context(cluster.forward(namespace, pod, 18081)) for pod in pods]
        initial, _ = request(apis[0], SNAPSHOT)
        require(initial["status"] == "UNKNOWN", "External source not verified before first heartbeat")
        sender = encode(alarm(1))
        cluster.scale_stateful(namespace, "ups-fuseki", 0)
        try:
            with cluster.forward(namespace, "service/ups-receiver", 18081) as receiver:
                request(receiver, "/health/ready")
                require(post(receiver, INGRESS, sender, "wrong")[0] == 401, "Unauthorized sender")
                require(post(receiver, INGRESS, b"{", token)[0] == 400, "Invalid JSON accepted")
                started = time.monotonic()
                status, receipt = post(receiver, INGRESS, sender, token)
                confirmation_ms = round((time.monotonic() - started) * 1000)
                require(status == 202 and receipt["processing"] == "pending", "Intake depends on Fuseki")
                # The sender intentionally sends this alarm only once before the broker restart.
                wait_for(lambda: queue_depth(cluster, namespace) >= 1, "durable pending queue")
                for api in apis:
                    expect_status(503, api, SNAPSHOT)
            cluster.run("rollout", "restart", "statefulset/ups-rabbitmq", namespace=namespace)
            cluster.run("rollout", "status", "statefulset/ups-rabbitmq", "--timeout=150s", namespace=namespace)
            wait_for(lambda: queue_depth(cluster, namespace) >= 1, "queue after broker restart")
        finally:
            cluster.scale_stateful(namespace, "ups-fuseki", 1)
        cluster.run("rollout", "status", "deployment/ups-receiver", "--timeout=120s", namespace=namespace)
        with cluster.forward(namespace, "service/ups-receiver", 18081) as receiver:
            heartbeat = encode({**SOURCE, "throughVersion": 1})
            require(post(receiver, INGRESS + "/heartbeat", heartbeat, token)[0] == 200,
                    "Fresh heartbeat could not be queued")

            def published():
                snapshot, _ = request(apis[0], SNAPSHOT)
                events = [row for row in snapshot["evidence"] if row["id"] == ACTIVE]
                if len(events) != 1:
                    return None
                if snapshot["alarmSource"]["status"] != "CURRENT":
                    if snapshot["alarmSource"]["status"] == "STALE":
                        post(receiver, INGRESS + "/heartbeat", heartbeat, token)
                    return None
                return snapshot

            final = wait_for(published, "republished alarm after Fuseki recovery")
            require(final["status"] == "BLOCKED", "Active alarm should block normal recovery")
            for api in apis:
                snapshot, _ = request(api, SNAPSHOT)
                require(snapshot["revision"] == final["revision"] and
                        sum(row["id"] == ACTIVE for row in snapshot["evidence"]) == 1, "Readers disagree")
            wait_for(lambda: queue_depth(cluster, namespace) == 0, "consumer ACK")
            # Explicit duplicate after successful processing.
            require(post(receiver, INGRESS, sender, token)[0] == 202, "Duplicate receipt failed")
            wait_for(lambda: queue_depth(cluster, namespace) == 0, "duplicate consumed")
            after, _ = request(apis[0], SNAPSHOT)
            require(final["revision"] == after["revision"], "Duplicate generated new revision")
            require(sum(row["id"] == ACTIVE for row in after["evidence"]) == 1, "Duplicate generated evidence")
            print(json.dumps({"confirmMs": confirmation_ms, "fusekiOutageIntake": True,
                              "brokerRestartRetainedAlarm": True, "duplicateEvidenceCount": 0,
                              "readerPods": len(apis)}), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kubeconfig", required=True)
    parser.add_argument("--namespace", required=True)
    parser.add_argument("--image", default="dcai-ups-semantic:local")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z][a-z0-9-]{1,58}[a-z0-9]", args.namespace):
        parser.error("Use a fresh lowercase Kubernetes namespace")
    cluster = Cluster(args.kubeconfig)
    token = secrets.token_hex(24)
    prepare(cluster, args.namespace, args.image, token)
    verify(cluster, args.namespace, token)


if __name__ == "__main__":
    main()
