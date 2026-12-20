#!/usr/bin/env python3
"""Back up the signed INC-001 state and prove recovery on a fresh kind PVC."""

import argparse
import base64
import contextlib
import gzip
import hashlib
import json
import re
import secrets
import select
import subprocess
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from check_ups_shared_revisions import EVIDENCE, INCIDENT, REVISION, SNAPSHOT, check_query, request

ROOT = Path(__file__).resolve().parents[1]
CLAIM = "database-ups-fuseki-0"
DB = "/fuseki/databases"
DATASET = "/ups-ingest-simulation/query"
INPUTS = (
    ROOT / "fixtures/source-extracts/local-controlled-source-v1.properties",
    ROOT / "fixtures/ups-ingestion/deliveries.tsv",
)
GRAPH_KINDS = ("source", "canonical", "provenance", "reasoning-audit", "reasoning")
AFTER_SIGNOFF = {"EVIDENCE-001-CLEAR", "APPROVAL-001"}


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


class Cluster:
    def __init__(self, kubeconfig):
        self.command = ["kubectl", "--kubeconfig", str(kubeconfig)]
        context = self.run("config", "current-context").decode().strip()
        require(context.startswith("kind-"), "Use an isolated kind context")

    def run(self, *arguments, namespace=None, data=None):
        command = self.command + (["-n", namespace] if namespace else []) + list(arguments)
        return subprocess.run(command, input=data, check=True, stdout=subprocess.PIPE, timeout=180).stdout

    def create(self, resource, namespace=None):
        return self.run("create", "-f", "-", namespace=namespace, data=json.dumps(resource).encode())

    @contextlib.contextmanager
    def forward(self, namespace, target, port):
        command = self.command + ["-n", namespace, "port-forward", "--address", "127.0.0.1", target, f":{port}"]
        with subprocess.Popen(command, stdout=subprocess.PIPE, text=True) as process:
            try:
                require(select.select([process.stdout], [], [], 20)[0], f"Port-forward timed out for {namespace}/{target}")
                line = process.stdout.readline()
                bound = re.search(r"Forwarding from 127\.0\.0\.1:(\d+)", line)
                require(bound, f"Could not port-forward {namespace}/{target}")
                yield f"http://127.0.0.1:{bound[1]}"
            finally:
                process.terminate()
                process.wait(timeout=10)

    def scale_stateful(self, namespace, name, replicas):
        self.run("scale", f"statefulset/{name}", f"--replicas={replicas}", namespace=namespace)
        if replicas:
            self.run("rollout", "status", f"statefulset/{name}", "--timeout=120s", namespace=namespace)
        else:
            self.run("wait", "--for=delete", f"pod/{name}-0", "--timeout=120s", namespace=namespace)

    def check_readers(self, namespace, elapsed, status, approval):
        self.run("rollout", "status", "deployment/ups-api", "--timeout=120s", namespace=namespace)
        pods = self.run("get", "pods", "-l", "app=ups-api", "-o", "name", namespace=namespace).decode().splitlines()
        require(len(pods) == 2, f"Expected two API Pods, found {pods}")
        results = []
        for pod in pods:
            with self.forward(namespace, pod, 18081) as api:
                snapshot, headers = request(api, SNAPSHOT)
                revision = snapshot["revision"]
                pinned, pinned_headers = request(api, SNAPSHOT, revision=revision)
                require(snapshot == pinned and headers[REVISION] == pinned_headers[REVISION] == revision,
                        f"{pod} returned a different pinned revision")
                evidence, _ = check_query(api, EVIDENCE, revision, INCIDENT)
                require(evidence["recordCount"] > 0, f"{pod} returned no incident evidence")
                results.append((headers["X-API-Instance"], snapshot, evidence))
        (first, snapshot, evidence), (second, other, other_evidence) = results
        require(first and second and first != second, "Expected responses from two different API Pods")
        # SPARQL may return equivalent rows in different order.
        records = lambda payload: sorted(json.dumps(row, sort_keys=True) for row in payload["records"])
        require(snapshot == other and records(evidence) == records(other_evidence), "API Pods disagree on the decision or evidence")
        require((snapshot["elapsedSeconds"], snapshot["status"], snapshot.get("approvalId")) == (elapsed, status, approval),
                f"Unexpected recovery state at {elapsed}s")
        ids = evidence_keys(snapshot)
        require(len(ids) == len(snapshot["evidence"]), "Duplicate evidence ID/version")
        gates = {item["key"]: item for item in snapshot["gates"]}
        for gate, expected in (("validation", "VAL-001-RERUN"), ("signoff", "WO-001-SIGNOFF")):
            require(gates[gate]["evidenceId"] == expected and gates[gate]["state"] == "SATISFIED",
                    f"Unexpected {gate} evidence or state")
        if elapsed >= 20:
            require(gates["operations"]["evidenceId"] == "EVIDENCE-001-CLEAR" and gates["operations"]["state"] == "SATISFIED",
                    "Missing successful operations check")
        require(snapshot["policyId"] in {record[0] for record in ids}, "Missing versioned runbook policy")
        print(f"{namespace}: both API Pods agree at {elapsed}s ({revision}, {approval or status})", flush=True)
        return snapshot

    def advance(self, namespace, revision):
        with self.forward(namespace, "pod/ups-writer-0", 18080) as writer:
            current, _ = request(writer, SNAPSHOT)
            require(current["revision"] == revision, "Unexpected writer position before advance")
            result, _ = request(writer, SNAPSHOT + "/advance", advance=True)
        require(result["advanced"] and result["revision"] != revision, "Writer did not publish the next step")
        return result["revision"]

    def metadata(self, namespace, password):
        with self.forward(namespace, "pod/ups-fuseki-0", 3030) as base:
            auth = base64.b64encode(f"reader:{password}".encode()).decode()
            def query(sparql):
                action = urllib.request.Request(base + DATASET, data=sparql.encode(), headers={
                    "Authorization": f"Basic {auth}", "Content-Type": "application/sparql-query",
                    "Accept": "application/sparql-results+json",
                })
                with urllib.request.urlopen(action, timeout=10) as response:
                    return json.load(response)
            result = query("""
                SELECT ?active ?checkpoint ?step ?payload WHERE {
                  GRAPH <urn:ups:revisions> {
                    <urn:ups:state> <urn:ups:active> ?active .
                    ?active <urn:ups:checkpoint> ?checkpoint ; <urn:ups:step> ?step ; <urn:ups:payload> ?payload .
                  }
                }
            """)["results"]["bindings"]
            require(len(result) == 1, "Expected one active checkpoint")
            row = {key: value["value"] for key, value in result[0].items()}
            payload = json.loads(row["payload"])
            revision = payload["revision"]
            require(re.fullmatch(r"ups-[0-9a-f-]{36}-[0-9]+", revision) and row["active"] == f"urn:ups:revision:{revision}",
                    "Invalid active revision")
            graph_checks = "\n".join(f"FILTER EXISTS {{ GRAPH <urn:dcai:graph:{kind}:{revision}> {{ ?s ?p ?o }} }}"
                                     for kind in GRAPH_KINDS)
            require(query(f"ASK {{ {graph_checks} }}")["boolean"], "Incomplete active graph set")
            return {"revision": revision, "step": int(row["step"]), "checkpoint": row["checkpoint"], "payload": payload}


def manifests(namespace):
    rendered = subprocess.check_output(["kubectl", "kustomize", str(ROOT / "deploy/ups-kubernetes")], text=True)
    return rendered.replace("dcai-ups-revisions", namespace).split("---\n")


def apply(cluster, manifests_to_apply, namespace):
    cluster.run("apply", "-f", "-", namespace=namespace, data="---\n".join(manifests_to_apply).encode())


def create_namespace(cluster, namespace):
    cluster.run("create", "namespace", namespace, "--save-config")
    passwords = {role: secrets.token_hex(24) for role in ("reader", "writer")}
    for name, key, value in (
        ("ups-fuseki-reader", "password", passwords["reader"]),
        ("ups-fuseki-writer", "password", passwords["writer"]),
        ("ups-fuseki-users", "users", "".join(f"{role}: {pwd}\n" for role, pwd in passwords.items())),
    ):
        cluster.create({"apiVersion": "v1", "kind": "Secret", "metadata": {"name": name},
                        "stringData": {key: value}}, namespace)
    return passwords["reader"]


def offline_worker(cluster, namespace, name, image, restore=False):
    volume = {"name": "database", "persistentVolumeClaim": {"claimName": CLAIM}}
    cluster.create({
        "apiVersion": "v1", "kind": "Pod", "metadata": {"name": name},
        "spec": {"restartPolicy": "Never", "automountServiceAccountToken": False, "terminationGracePeriodSeconds": 1,
                 "containers": [{"name": "tdb2", "image": image, "command": ["sleep", "900"],
                                 "volumeMounts": [{"name": "database", "mountPath": DB}]}], "volumes": [volume]},
    }, namespace)
    cluster.run("wait", "--for=condition=Ready", f"pod/{name}", "--timeout=120s", namespace=namespace)
    if restore:
        cluster.run("exec", name, "--", "sh", "-ec", 'test -z "$(ls -A "$1")"', "sh", DB, namespace=namespace)


def offline_command(cluster, namespace, worker, command, *arguments, data=None):
    return cluster.run("exec", "-i", worker, "--", "sh", "-ec",
                       'exec "$JAVA_HOME/bin/java" -Xmx512m -cp "$FUSEKI_JAR" "$@"', "sh",
                       f"tdb2.{command}", "--loc", DB, *arguments, namespace=namespace, data=data)


def evidence_keys(snapshot):
    return {(item["id"], item.get("recordVersion")) for item in snapshot["evidence"]}


def evidence_ids(snapshot):
    return {key[0] for key in evidence_keys(snapshot)}


def get_pvc(cluster, namespace):
    return json.loads(cluster.run("get", "pvc", CLAIM, "-o", "json", namespace=namespace))


def writer_image(cluster, namespace):
    pod = json.loads(cluster.run("get", "pod", "ups-writer-0", "-o", "json", namespace=namespace))
    return next(item["imageID"] for item in pod["status"]["containerStatuses"] if item["name"] == "writer")


def read_checked_file(path, expected_sha256):
    data = path.read_bytes()
    require(hashlib.sha256(data).hexdigest() == expected_sha256, f"Checksum does not match for {path.name}")
    return data


def restore_trial(cluster, prefix, output):
    source, target = f"{prefix}-source", f"{prefix}-restored"
    source_password = create_namespace(cluster, source)
    source_manifests = manifests(source)
    fuseki_image, = {image for doc in source_manifests for image in re.findall(r"image: (\S*fuseki@\S+)", doc)}
    apply(cluster, source_manifests, source)
    cluster.run("rollout", "status", "statefulset/ups-writer", "--timeout=120s", namespace=source)
    with cluster.forward(source, "pod/ups-writer-0", 18080) as writer:
        initial, _ = request(writer, SNAPSHOT)
    require(initial["elapsedSeconds"] == 0, "Expected fresh source")
    revision = initial["revision"]
    for _ in range(3):
        revision = cluster.advance(source, revision)
    signed = cluster.check_readers(source, 15, "BLOCKED", None)
    require(not evidence_ids(signed) & AFTER_SIGNOFF, "Backup point already includes later events")
    backup_metadata = cluster.metadata(source, source_password)
    require(backup_metadata["revision"] == revision and backup_metadata["step"] == 3, "Wrong backup checkpoint")
    source_image = writer_image(cluster, source)

    inputs = [path.read_bytes() for path in INPUTS]
    for path, expected in zip(INPUTS, inputs):
        image_input = cluster.run("exec", "ups-writer-0", "--", "cat", str(Path("/workspace") / path.relative_to(ROOT)),
                                  namespace=source)
        require(image_input == expected, f"Writer image is using a different copy of {path.name}")
        (output / path.name).write_bytes(expected)
    digest = hashlib.sha256(b"".join(inputs) + b"ups-ingestion-v1").hexdigest()
    require(backup_metadata["checkpoint"] == f"NORMAL {digest}", "Input fingerprint differs from the checkpoint")

    cluster.scale_stateful(source, "ups-writer", 0)
    cluster.scale_stateful(source, "ups-fuseki", 0)
    offline_worker(cluster, source, "tdb2-backup", fuseki_image)
    offline_command(cluster, source, "tdb2-backup", "tdbbackup")
    dump = cluster.run("exec", "tdb2-backup", "--", "sh", "-ec",
                       'set -- "$1"/Backups/backup_*.nq.gz; test "$#" -eq 1 && test -f "$1"; cat "$1"',
                       "sh", DB, namespace=source)
    require(gzip.decompress(dump), "Empty TDB2 backup")
    archive = output / "signed.nq.gz"
    archive.write_bytes(dump)
    metadata = {"createdAt": datetime.now(timezone.utc).isoformat(), "sha256": hashlib.sha256(dump).hexdigest(),
                "fusekiImage": fuseki_image, "writerImage": source_image,
                "fixtureFiles": {path.name: hashlib.sha256(data).hexdigest() for path, data in zip(INPUTS, inputs)},
                "checkpoint": backup_metadata}
    (output / "backup.json").write_text(json.dumps(metadata, indent=2) + "\n")
    cluster.run("delete", "pod", "tdb2-backup", "--wait=true", namespace=source)
    cluster.scale_stateful(source, "ups-fuseki", 1)
    cluster.scale_stateful(source, "ups-writer", 1)
    clear = cluster.advance(source, revision)
    cluster.advance(source, clear)
    before_loss = cluster.check_readers(source, 25, "READY_FOR_REVIEW", "APPROVAL-001")
    original_pvc = get_pvc(cluster, source)
    target_password = create_namespace(cluster, target)
    cluster.scale_stateful(source, "ups-writer", 0)
    cluster.scale_stateful(source, "ups-fuseki", 0)
    recovery_start = time.monotonic()

    source_spec = original_pvc["spec"]
    cluster.create({"apiVersion": "v1", "kind": "PersistentVolumeClaim", "metadata": {"name": CLAIM},
                    "spec": {key: source_spec[key] for key in ("accessModes", "storageClassName", "resources")}}, target)
    offline_worker(cluster, target, "tdb2-restore", fuseki_image, restore=True)
    dump = read_checked_file(archive, metadata["sha256"])
    for path, expected in metadata["fixtureFiles"].items():
        read_checked_file(output / path, expected)
    load_start = time.monotonic()
    offline_command(cluster, target, "tdb2-restore", "tdbloader", "--loader=basic", "--syntax=NQUADS", "-", data=gzip.decompress(dump))
    load_seconds = time.monotonic() - load_start
    new_pvc = get_pvc(cluster, target)
    require(new_pvc["metadata"]["uid"] != original_pvc["metadata"]["uid"] and
            new_pvc["spec"]["volumeName"] != original_pvc["spec"]["volumeName"], "Restore reused the source volume")
    cluster.run("delete", "pod", "tdb2-restore", "--wait=true", namespace=target)
    base = manifests(target)
    readers_and_writer = [doc for doc in base if re.search(r"^kind: (Deployment|StatefulSet)$", doc, re.M)
                          and re.search(r"^  name: (ups-api|ups-writer)$", doc, re.M)]
    apply(cluster, [doc for doc in base if doc not in readers_and_writer], target)
    cluster.run("rollout", "status", "statefulset/ups-fuseki", "--timeout=120s", namespace=target)
    require(cluster.metadata(target, target_password) == backup_metadata, "Restored checkpoint or payload differs from backup")
    # Deploy the reader and writer only after validating the restored dataset.
    apply(cluster, readers_and_writer, target)
    cluster.run("rollout", "status", "statefulset/ups-writer", "--timeout=120s", namespace=target)
    require(writer_image(cluster, target) == metadata["writerImage"], "Restore writer image differs from backup")
    restored = cluster.check_readers(target, 15, "BLOCKED", None)
    read_seconds = time.monotonic() - recovery_start
    require(restored == signed, "Restored signed state differs from source")
    require(evidence_ids(before_loss) - evidence_ids(restored) == AFTER_SIGNOFF, "Backup gap differs from the two expected events")

    cluster.advance(target, restored["revision"])
    ready = cluster.check_readers(target, 20, "READY_FOR_REVIEW", None)
    cluster.run("rollout", "restart", "statefulset/ups-writer", namespace=target)
    cluster.run("rollout", "status", "statefulset/ups-writer", "--timeout=120s", namespace=target)
    require(cluster.check_readers(target, 20, "READY_FOR_REVIEW", None) == ready, "Writer restart changed the checkpoint")
    cluster.advance(target, ready["revision"])
    approved = cluster.check_readers(target, 25, "READY_FOR_REVIEW", "APPROVAL-001")
    approval_seconds = time.monotonic() - recovery_start
    require({k: v for k, v in approved.items() if k != "revision"} ==
            {k: v for k, v in before_loss.items() if k != "revision"}, "Replayed approval or evidence differs from source")
    cluster.run("rollout", "restart", "statefulset/ups-writer", namespace=target)
    cluster.run("rollout", "status", "statefulset/ups-writer", "--timeout=120s", namespace=target)
    require(cluster.check_readers(target, 25, "READY_FOR_REVIEW", "APPROVAL-001") == approved, "Approval changed after restart")

    result = {"sourceNamespace": source, "restoredNamespace": target,
              "sourcePvc": original_pvc["spec"]["volumeName"], "restoredPvc": new_pvc["spec"]["volumeName"],
              "backupBytes": len(dump), "loadSeconds": round(load_seconds, 2), "readRecoverySeconds": round(read_seconds, 2),
              "approvalRecoverySeconds": round(approval_seconds, 2), "eventsMissingAfterRestore": sorted(AFTER_SIGNOFF),
              "eventsMissingAfterReplay": sorted(evidence_ids(before_loss) - evidence_ids(approved))}
    (output / "result.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kubeconfig", type=Path, required=True)
    parser.add_argument("--prefix", required=True, help="Unique prefix for two new test namespaces")
    parser.add_argument("--output", type=Path, required=True, help="New host directory for independent backup artifacts")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z][a-z0-9-]{1,44}[a-z0-9]", args.prefix):
        parser.error("--prefix must be a lowercase Kubernetes name prefix of 3–46 characters")
    cluster = Cluster(args.kubeconfig)
    args.output.mkdir(mode=0o700)
    restore_trial(cluster, args.prefix, args.output)


if __name__ == "__main__":
    main()
