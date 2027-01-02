#!/usr/bin/env python3
"""Read-only, fail-closed preflight for a planned UPS reader rollout.

Consumes normalized observation windows; never deploys or scales workloads.
Use --at only for synthetic/replayed evidence, never as a live freshness check.
"""
import argparse
import json
import math
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path


@dataclass(frozen=True)
class Policy:
    cpu_capacity: float = 4.0
    memory_capacity_mib: float = 8192.0
    surge_cpu: float = 0.55
    surge_memory_mib: float = 768.0
    cpu_reserve: float = 0.4
    memory_reserve_mib: float = 512.0
    max_throttle_fraction: float = 0.05
    max_oldest_seconds: float = 30.0
    window_seconds: float = 30.0
    required_windows: int = 3
    max_sample_age_seconds: float = 30.0
    desired_readers: int = 2


def number(value, name, *, integer=False):
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not math.isfinite(value) or value < 0
            or (integer and not isinstance(value, int))):
        raise ValueError(f"invalid {name}")
    return value


def timestamp(value):
    if not isinstance(value, str):
        raise ValueError("missing timestamp")
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.tzinfo is None:
        raise ValueError("timestamp must specify timezone")
    return result.astimezone(timezone.utc)


def decision(observations, now, policy=Policy()):
    """Return an auditable recommendation from contiguous, fresh complete windows."""
    reasons = set()
    details = []
    try:
        if now.tzinfo is None:
            raise ValueError("now must specify timezone")
        if not isinstance(observations, list) or len(observations) < policy.required_windows:
            raise ValueError("insufficient observation windows")
        # All of the last required windows must be complete; no cherry-picking.
        previous_end = None
        previous_depth = None
        for row in observations[-policy.required_windows:]:
            start, end = timestamp(row["start"]), timestamp(row["end"])
            duration = (end - start).total_seconds()
            if duration != policy.window_seconds or (previous_end is not None and start != previous_end):
                raise ValueError("non-contiguous or incomplete observation windows")
            if end > now:
                raise ValueError("future observation")
            cpu = number(row["peakNodeCpuCores"], "peakNodeCpuCores")
            throttle = number(row["maxWorkloadThrottledPeriodFraction"], "maxWorkloadThrottledPeriodFraction")
            if throttle > 1:
                raise ValueError("throttle fraction exceeds 1")
            memory = number(row["peakNodeMemoryMiB"], "peakNodeMemoryMiB")
            initial = number(row["queueDepthStart"], "queueDepthStart", integer=True)
            depth = number(row["queueDepthEnd"], "queueDepthEnd", integer=True)
            ingress = number(row["published"], "published", integer=True)
            ack = number(row["acknowledged"], "acknowledged", integer=True)
            queued = number(row["queuedReceiptsEnd"], "queuedReceiptsEnd", integer=True)
            unconfirmed = number(row["unconfirmedReceiptsEnd"], "unconfirmedReceiptsEnd", integer=True)
            quarantined = number(row["quarantinedReceiptsEnd"], "quarantinedReceiptsEnd", integer=True)
            oldest = number(row["oldestPendingSecondsEnd"], "oldestPendingSecondsEnd")
            ready = number(row["readyReadersEnd"], "readyReadersEnd", integer=True)
            if previous_depth is not None and initial != previous_depth:
                raise ValueError("queue depth discontinuity")
            if initial + ingress - ack != depth:
                raise ValueError("queue counters and depths do not reconcile")
            # A receipt may be removed before broker ACK; zero requires both stores.
            if oldest > 0 and queued + unconfirmed + quarantined == 0:
                raise ValueError("oldest receipt age without pending receipts")
            if queued + unconfirmed + quarantined > 0 and oldest == 0:
                raise ValueError("pending receipt age unavailable")
            if cpu + policy.surge_cpu + policy.cpu_reserve > policy.cpu_capacity:
                reasons.add("INSUFFICIENT_CPU_HEADROOM")
            if throttle > policy.max_throttle_fraction:
                reasons.add("WORKLOAD_CPU_THROTTLING")
            if memory + policy.surge_memory_mib + policy.memory_reserve_mib > policy.memory_capacity_mib:
                reasons.add("INSUFFICIENT_MEMORY_HEADROOM")
            growing = ingress > ack
            if growing:
                reasons.add("BACKLOG_GROWING")
            if initial or depth or queued:
                reasons.add("BACKLOG_NOT_CLEAR")
            if unconfirmed or quarantined:
                reasons.add("UNRESOLVED_RECEIPTS")
            if oldest > policy.max_oldest_seconds:
                reasons.add("OLDEST_RECEIPT_TOO_OLD")
            if ready != policy.desired_readers:
                reasons.add("READER_AVAILABILITY_DEGRADED")
            details.append({
                "end": row["end"], "peakCpuCores": cpu,
                "projectedCpuWithSurgeAndReserve": round(cpu + policy.surge_cpu + policy.cpu_reserve, 6),
                "peakMemoryMiB": memory,
                "projectedMemoryWithSurgeAndReserveMiB": memory + policy.surge_memory_mib + policy.memory_reserve_mib,
                "throttledPeriodFraction": throttle, "publishedPerSecond": ingress / duration,
                "acknowledgedPerSecond": ack / duration, "queueDepthEnd": depth,
                "oldestPendingSecondsEnd": oldest, "readyReadersEnd": ready,
            })
            previous_end, previous_depth = end, depth
        if (now - previous_end).total_seconds() > policy.max_sample_age_seconds:
            raise ValueError("latest observation is stale")
    except (KeyError, TypeError, ValueError, OverflowError) as error:
        return {"decision": "DEFER", "reasons": ["OBSERVATION_UNAVAILABLE_OR_INVALID"],
                "detail": str(error), "nextAction": "REFRESH_OR_RECONCILE_OBSERVATIONS"}

    # Recommendations are diagnostic hypotheses, not automated capacity decisions.
    resource_pressure = bool({"INSUFFICIENT_CPU_HEADROOM", "WORKLOAD_CPU_THROTTLING"} & reasons)
    if "READER_AVAILABILITY_DEGRADED" in reasons:
        action = "INVESTIGATE_READER_OUTAGE_SEPARATELY"
    elif "UNRESOLVED_RECEIPTS" in reasons:
        action = "RECONCILE_RECEIPTS"
    elif "BACKLOG_GROWING" in reasons:
        action = "INVESTIGATE_CPU_CAPACITY_OR_WORKLOAD_LIMITS" if resource_pressure else "INVESTIGATE_PROCESSOR_OR_STORAGE_BOTTLENECK"
    elif "INSUFFICIENT_MEMORY_HEADROOM" in reasons:
        action = "INVESTIGATE_MEMORY_PRESSURE"
    elif resource_pressure:
        action = "WAIT_OR_INVESTIGATE_CPU_HEADROOM"
    elif reasons:
        action = "WAIT_FOR_BACKLOG_CLEARANCE"
    else:
        action = "RECHECK_IMMEDIATELY_BEFORE_MANUAL_ROLLOUT"
    return {"decision": "DEFER" if reasons else "ELIGIBLE_FOR_MANUAL_ROLLOUT",
            "reasons": sorted(reasons), "nextAction": action, "windows": details}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("observations", type=Path, help="JSON object with source and observation windows")
    parser.add_argument("--at", help="RFC3339 evaluation time for replay only")
    args = parser.parse_args()
    source = "unknown"
    try:
        document = json.loads(args.observations.read_text(encoding="utf-8"))
        source = document["source"]
        if source not in ("observed", "synthetic"):
            raise ValueError("source must be observed or synthetic")
        now = timestamp(args.at) if args.at else datetime.now(timezone.utc)
        capacity = document["nodeCapacity"]
        cpu_capacity = number(capacity["cpuCores"], "nodeCapacity.cpuCores")
        memory_capacity = number(capacity["memoryMiB"], "nodeCapacity.memoryMiB")
        if cpu_capacity == 0 or memory_capacity == 0:
            raise ValueError("node capacity must be positive")
        policy = Policy(cpu_capacity=cpu_capacity, memory_capacity_mib=memory_capacity)
        report = decision(document["windows"], now, policy)
    except (OSError, KeyError, TypeError, ValueError, OverflowError) as error:
        report = {"decision": "DEFER", "reasons": ["OBSERVATION_UNAVAILABLE_OR_INVALID"],
                  "detail": str(error), "nextAction": "REFRESH_OR_RECONCILE_OBSERVATIONS"}
    report["source"] = source
    report["replayOnly"] = source != "observed" or args.at is not None
    if report["replayOnly"] and report["decision"] == "ELIGIBLE_FOR_MANUAL_ROLLOUT":
        report["decision"] = "SIMULATED_ELIGIBLE"
        report["nextAction"] = "COLLECT_FRESH_OBSERVED_WINDOWS"
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if report["decision"] == "ELIGIBLE_FOR_MANUAL_ROLLOUT":
        return 0
    # Replayed/synthetic evidence must not satisfy an automated shell gate.
    return 3 if report["decision"] == "SIMULATED_ELIGIBLE" else 2


if __name__ == "__main__":
    sys.exit(main())
