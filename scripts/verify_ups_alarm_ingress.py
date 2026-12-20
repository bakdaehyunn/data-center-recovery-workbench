#!/usr/bin/env python3
"""Verify the synthetic external UPS feed against kind and two Redis-backed readers."""

import argparse
import contextlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import re
import secrets
import subprocess
from threading import Thread
import time
import urllib.request

from check_ups_shared_revisions import EVIDENCE, INCIDENT, QUEUE, SNAPSHOT, check_query, request
from send_ups_alarms import INGRESS, SOURCE, alarm, deliver, encode, post
from verify_fuseki_restore import Cluster, ROOT, apply, create_namespace, require

DETAIL = "/semantic/query/semanticFollowUpDetail"
ACTIVE = "UPS-ALARM-001-ACTIVE"
CLEARED = "UPS-ALARM-001-CLEARED"


def prepare(cluster, namespace, image, token):
    rendered = subprocess.check_output(["kubectl", "kustomize", str(ROOT / "deploy/ups-kubernetes-redis")], text=True)
    docs = rendered.replace("dcai-ups-revisions", namespace).replace("dcai-ups-semantic:local", image).split("---\n")
    create_namespace(cluster, namespace)
    cluster.create({"apiVersion": "v1", "kind": "Secret", "metadata": {"name": "ups-alarm-sender"},
                    "stringData": {"token": token}}, namespace)
    patch = {"spec": {"template": {"spec": {"containers": [{"name": "writer", "env": [
        {"name": "DCAI_UPS_ALARM_TOKEN", "valueFrom": {"secretKeyRef": {"name": "ups-alarm-sender", "key": "token"}}}
    ]}]}}}}
    for index, doc in enumerate(docs):
        if "kind: StatefulSet\n" in doc and re.search(r"^  name: ups-writer$", doc, re.M):
            docs[index] = cluster.run("patch", "--local", "-f", "-", "-p", json.dumps(patch),
                                      "-o", "yaml", data=doc.encode()).decode()
    apply(cluster, docs, namespace)
    for name in ("statefulset/ups-writer", "deployment/ups-api", "deployment/ups-redis"):
        cluster.run("rollout", "status", name, "--timeout=120s", namespace=namespace)


def publish(writer):
    action = urllib.request.Request(writer + SNAPSHOT + "/publish", data=b"",
                                    headers={"X-UPS-Simulation-Control": "publish"})
    with urllib.request.urlopen(action, timeout=20) as response:
        return json.load(response)["published"]


def lost_acknowledgement(writer, token, body):
    committed = []

    class Proxy(BaseHTTPRequestHandler):
        def do_POST(self):
            raw = self.rfile.read(int(self.headers["Content-Length"]))
            committed.append(post(writer, INGRESS, raw, token))
            # Drop the first response only after the real writer confirmed durability.
            if len(committed) > 1:
                status, payload = committed[-1]
                self.send_response(status)
                self.end_headers()
                self.wfile.write(encode(payload))

        def log_message(self, *_):
            pass

    with HTTPServer(("127.0.0.1", 0), Proxy) as proxy:
        thread = Thread(target=proxy.serve_forever, daemon=True)
        thread.start()
        try:
            require(deliver(f"http://127.0.0.1:{proxy.server_port}", INGRESS, body, token)[0] == 200,
                    "Sender did not recover from lost acknowledgement")
        finally:
            proxy.shutdown()
            thread.join()
    require([status for status, _ in committed] == [202, 200], "Expected original 202 and duplicate 200")
    require(committed[0][1]["receiptId"] == committed[1][1]["receiptId"], "Receipt changed after retry")


def validate(cluster, namespace, token):
    pod = "pod/ups-writer-0"
    pods = cluster.run("get", "pods", "-l", "app=ups-api", "-o", "name", namespace=namespace).decode().splitlines()
    require(len(pods) == 2, "Expected two API Pods")
    with contextlib.ExitStack() as stack:
        apis = [stack.enter_context(cluster.forward(namespace, reader, 18081)) for reader in pods]

        def heartbeat(writer, version):
            require(post(writer, INGRESS + "/heartbeat", encode({**SOURCE, "throughVersion": version}), token)[0] == 200,
                    "Heartbeat failed")

        def both(source, status, approval=None):
            pairs = [request(api, SNAPSHOT) for api in apis]
            first, second = [payload for payload, _ in pairs]
            require(first == second, "Readers disagree on active revision or snapshot")
            require(len({headers["X-API-Instance"] for _, headers in pairs}) == 2, "Read the same Pod twice")
            require(first["alarmSource"]["status"] == source and first["status"] == status and
                    first.get("approvalId") == approval, (first["alarmSource"], first["status"], first.get("approvalId")))
            require(len({record["id"] for record in first["evidence"]}) == len(first["evidence"]), "Duplicate evidence")
            return first

        active, clear = encode(alarm(1)), encode(alarm(2))
        both("DISCONNECTED", "UNKNOWN")
        with cluster.forward(namespace, pod, 18080) as writer:
            require(post(apis[0], INGRESS, active, token)[0] == 404, "Reader exposed an ingestion endpoint")
            require(post(writer, INGRESS, active, "wrong")[0] == 401, "Unauthenticated event accepted")
            require(post(writer, INGRESS, b"{", token)[0] == 400, "Malformed event accepted")
            heartbeat(writer, 1)
            lost_acknowledgement(writer, token, active)
            pending = both("CATCHING_UP", "UNKNOWN")
            require(not any(item["id"] == ACTIVE for item in pending["evidence"]), "Unpublished alarm was exposed")
        cluster.run("rollout", "restart", "statefulset/ups-writer", namespace=namespace)
        cluster.run("rollout", "status", "statefulset/ups-writer", "--timeout=120s", namespace=namespace)
        with cluster.forward(namespace, pod, 18080) as writer:
            heartbeat(writer, 1)
            start = time.monotonic()
            require(publish(writer), "Accepted alarm disappeared after writer replacement")
            published = both("CURRENT", "BLOCKED")
            publish_ms = round((time.monotonic() - start) * 1000)
            require(not publish(writer), "Same input published twice")
            evidence = next(record for record in published["evidence"] if record["id"] == ACTIVE)
            require(evidence["original"] == active.decode() and evidence["assetId"] == "ASSET-UPS-A" and
                    evidence["at"] != evidence["receivedAt"], "Original or timestamp was lost")
            queue, _ = check_query(apis[0], QUEUE, published["revision"], {})
            require([row["incidentId"] for row in queue["records"]] == ["INC-001"], "Alarm created a new incident")
            for _ in range(3):
                require(request(writer, SNAPSHOT + "/advance", advance=True)[0]["advanced"], "Failed fixture advance")

            heartbeat(writer, 2)
            both("CATCHING_UP", "UNKNOWN")
            time.sleep(15.2)
            expired = both("STALE", "UNKNOWN")
            require(expired["alarmSource"]["lastSuccessAt"], "Stale heartbeat timestamp missing")
            heartbeat(writer, 2)
            both("CATCHING_UP", "UNKNOWN")
            require(post(writer, INGRESS, clear, token)[0] == 202 and publish(writer), "Clear not published")
            cleared = both("CURRENT", "BLOCKED")
            gates = {gate["key"]: gate for gate in cleared["gates"]}
            require(gates["alarm"]["evidenceId"] == CLEARED and gates["alarm"]["state"] == "SATISFIED" and
                    gates["operations"]["state"] == "BLOCKED", "Clear alone changed restore decision")
            duplicate = json.dumps(dict(reversed(list(alarm(1).items())))).encode()
            require(post(writer, INGRESS, duplicate, token)[0] == 200 and not publish(writer), "Late retry reopened alarm")
            require(post(writer, INGRESS, encode({**alarm(2), "externalAssetId": "UNMAPPED"}), token)[0] == 422,
                    "Unmapped asset accepted")
            for approval in (None, "APPROVAL-001"):
                require(request(writer, SNAPSHOT + "/advance", advance=True)[0]["advanced"], "Failed fixture advance")
                final = both("CURRENT", "READY_FOR_REVIEW", approval)
            revision = final["revision"]
            assert final["alarmSource"]["publishedVersion"] == 2
            payloads = [check_query(api, EVIDENCE, revision, INCIDENT)[0] for api in apis]
            records = lambda payload: sorted(json.dumps(row, sort_keys=True) for row in payload["records"])
            require(records(payloads[0]) == records(payloads[1]), "Evidence records differ across API Pods")
            for api in apis:
                detail, headers = check_query(api, DETAIL, revision, INCIDENT)
                require("APPROVAL-001" in detail["records"][0]["restoreReadinessSummary"], detail)
            heartbeat(writer, 2)
            wrong = encode({**alarm(2), "occurredAt": "2026-06-09T00:41:00Z"})
            require(post(writer, INGRESS, wrong, token)[0] == 409, "Conflicted version accepted")
            both("CONFLICT", "UNKNOWN")
            for api in apis:
                detail, headers = check_query(api, DETAIL, revision, INCIDENT)
                require(headers["X-Query-Cache"] == "hit" and
                        "판단을 유보" in detail["records"][0]["restoreReadinessSummary"], "Warm Redis hid conflict")
            print(json.dumps({"apiPods": len(apis), "publishAndConfirmMs": publish_ms, "duplicateEvidenceCount": 0,
                              "staleAfterSeconds": 15, "finalApproval": "APPROVAL-001",
                              "currentJudgmentWithWarmRedisAndConflict": "UNKNOWN"}), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kubeconfig", required=True)
    parser.add_argument("--namespace", required=True, help="Fresh namespace in an isolated kind cluster")
    parser.add_argument("--image", default="dcai-ups-semantic:local", help="Local image already loaded in kind")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z][a-z0-9-]{1,58}[a-z0-9]", args.namespace):
        parser.error("Use a lowercase Kubernetes namespace")
    cluster = Cluster(args.kubeconfig)
    token = secrets.token_hex(24)
    prepare(cluster, args.namespace, args.image, token)
    validate(cluster, args.namespace, token)


if __name__ == "__main__":
    main()
