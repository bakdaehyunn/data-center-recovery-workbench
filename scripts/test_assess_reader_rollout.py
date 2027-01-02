import json
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from assess_reader_rollout import decision

NOW = datetime(2027, 1, 2, 3, 0, tzinfo=timezone.utc)


def windows():
    result = []
    for index in range(3):
        start = NOW - timedelta(seconds=(3 - index) * 30)
        result.append({
            "start": start.isoformat(), "end": (start + timedelta(seconds=30)).isoformat(),
            "peakNodeCpuCores": 2.4, "maxWorkloadThrottledPeriodFraction": 0.01,
            "peakNodeMemoryMiB": 4500,
            "queueDepthStart": 0, "queueDepthEnd": 0,
            "published": 15, "acknowledged": 15,
            "queuedReceiptsEnd": 0, "unconfirmedReceiptsEnd": 0,
            "quarantinedReceiptsEnd": 0, "oldestPendingSecondsEnd": 0,
            "readyReadersEnd": 2,
        })
    return result


def growing(rows):
    rows[-1].update(queueDepthEnd=5, published=20, acknowledged=15,
                    queuedReceiptsEnd=5, oldestPendingSecondsEnd=35)


class RolloutPolicyTest(unittest.TestCase):
    def check(self, rows, *reasons, now=NOW):
        result = decision(rows, now)
        self.assertEqual(result["decision"], "DEFER")
        self.assertTrue(set(reasons).issubset(result["reasons"]), result)
        return result

    def test_three_stable_windows_allow_manual_recheck(self):
        result = decision(windows(), NOW)
        self.assertEqual(result["decision"], "ELIGIBLE_FOR_MANUAL_ROLLOUT")
        self.assertEqual(result["nextAction"], "RECHECK_IMMEDIATELY_BEFORE_MANUAL_ROLLOUT")
        self.assertEqual(result["windows"][-1]["publishedPerSecond"], 0.5)

    def test_cpu_pressure_and_growing_backlog(self):
        rows = windows()
        growing(rows)
        rows[-1]["peakNodeCpuCores"] = 3.8
        result = self.check(rows, "INSUFFICIENT_CPU_HEADROOM", "BACKLOG_GROWING", "OLDEST_RECEIPT_TOO_OLD")
        self.assertEqual(result["nextAction"], "INVESTIGATE_CPU_CAPACITY_OR_WORKLOAD_LIMITS")

    def test_low_cpu_and_growing_backlog_is_not_cpu_scale_recommendation(self):
        rows = windows()
        growing(rows)
        result = self.check(rows, "BACKLOG_GROWING")
        self.assertEqual(result["nextAction"], "INVESTIGATE_PROCESSOR_OR_STORAGE_BOTTLENECK")

    def test_cpu_spike_in_first_window_blocks_even_if_latest_is_clear(self):
        rows = windows()
        rows[0]["peakNodeCpuCores"] = 3.8
        self.check(rows, "INSUFFICIENT_CPU_HEADROOM")

    def test_throttling_even_with_spare_host_cpu(self):
        rows = windows()
        rows[1]["maxWorkloadThrottledPeriodFraction"] = 0.15
        self.check(rows, "WORKLOAD_CPU_THROTTLING")

    def test_memory_headroom_protects_against_prior_oom_risk(self):
        rows = windows()
        rows[-1]["peakNodeMemoryMiB"] = 7300
        self.check(rows, "INSUFFICIENT_MEMORY_HEADROOM")

    def test_draining_queue_still_defers_until_stable_clear(self):
        rows = windows()
        rows[0].update(queueDepthStart=5, queueDepthEnd=3, acknowledged=17,
                       queuedReceiptsEnd=3, oldestPendingSecondsEnd=20)
        rows[1].update(queueDepthStart=3, queueDepthEnd=0, acknowledged=18)
        self.check(rows, "BACKLOG_NOT_CLEAR")

    def test_queue_zero_does_not_hide_unconfirmed_or_quarantine(self):
        for key in ("unconfirmedReceiptsEnd", "quarantinedReceiptsEnd"):
            with self.subTest(key=key):
                rows = windows()
                rows[-1].update({key: 1, "oldestPendingSecondsEnd": 60})
                self.check(rows, "UNRESOLVED_RECEIPTS", "OLDEST_RECEIPT_TOO_OLD")

    def test_receipt_pending_after_queue_disappears(self):
        rows = windows()
        rows[-1].update(queuedReceiptsEnd=1, oldestPendingSecondsEnd=10)
        self.check(rows, "BACKLOG_NOT_CLEAR")

    def test_reader_outage_is_incident_response_not_normal_rollout(self):
        rows = windows()
        rows[-1]["readyReadersEnd"] = 1
        result = self.check(rows, "READER_AVAILABILITY_DEGRADED")
        self.assertEqual(result["nextAction"], "INVESTIGATE_READER_OUTAGE_SEPARATELY")

    def test_stale_future_and_missing_windows_fail_closed(self):
        self.check(windows(), "OBSERVATION_UNAVAILABLE_OR_INVALID", now=NOW + timedelta(seconds=31))
        self.check(windows(), "OBSERVATION_UNAVAILABLE_OR_INVALID", now=NOW - timedelta(seconds=1))
        self.check(windows()[1:], "OBSERVATION_UNAVAILABLE_OR_INVALID")

    def test_gap_or_counter_reset_fail_closed(self):
        rows = windows()
        rows[1]["start"] = (NOW - timedelta(seconds=59)).isoformat()
        self.check(rows, "OBSERVATION_UNAVAILABLE_OR_INVALID")
        rows = windows()
        rows[-1]["acknowledged"] = 25
        self.check(rows, "OBSERVATION_UNAVAILABLE_OR_INVALID")

    def test_missing_oldest_age_is_not_zero(self):
        rows = windows()
        rows[-1]["queuedReceiptsEnd"] = 1
        self.check(rows, "OBSERVATION_UNAVAILABLE_OR_INVALID")
        rows[-1].pop("oldestPendingSecondsEnd")
        self.check(rows, "OBSERVATION_UNAVAILABLE_OR_INVALID")

    def test_invalid_numbers_fail_closed(self):
        for value in (None, True, float("nan"), float("inf"), -1, "2.4"):
            with self.subTest(value=value):
                rows = windows()
                rows[0]["peakNodeCpuCores"] = value
                self.check(rows, "OBSERVATION_UNAVAILABLE_OR_INVALID")

    def test_broker_counts_must_be_integers(self):
        rows = windows()
        rows[0]["published"] = 15.0
        self.check(rows, "OBSERVATION_UNAVAILABLE_OR_INVALID")

    def test_discontinuous_queue_depth_fail_closed(self):
        rows = windows()
        rows[-1].update(queueDepthStart=3, acknowledged=18)
        self.check(rows, "OBSERVATION_UNAVAILABLE_OR_INVALID")

    def run_cli(self, data, *args):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.json"
            path.write_text(json.dumps({"nodeCapacity": {"cpuCores": 4, "memoryMiB": 8192}, **data}))
            run = subprocess.run([sys.executable, str(Path(__file__).with_name("assess_reader_rollout.py")),
                                  str(path), *args], capture_output=True, text=True)
            return run.returncode, json.loads(run.stdout)

    def test_cli_synthetic_and_replay_not_live_permission(self):
        for source in ("synthetic", "observed"):
            code, report = self.run_cli({"source": source, "windows": windows()}, "--at", NOW.isoformat())
            self.assertEqual(code, 3)
            self.assertEqual(report["decision"], "SIMULATED_ELIGIBLE")
            self.assertTrue(report["replayOnly"])

    def test_cli_capacity_smaller_than_default(self):
        code, report = self.run_cli({"source": "synthetic", "windows": windows(),
                                     "nodeCapacity": {"cpuCores": 3, "memoryMiB": 8192}},
                                    "--at", NOW.isoformat())
        self.assertEqual(code, 2)
        self.assertIn("INSUFFICIENT_CPU_HEADROOM", report["reasons"])

    def test_cli_defer_exit_and_missing_data(self):
        rows = windows()
        growing(rows)
        code, report = self.run_cli({"source": "synthetic", "windows": rows}, "--at", NOW.isoformat())
        self.assertEqual(code, 2)
        self.assertEqual(report["decision"], "DEFER")
        code, report = self.run_cli({"source": "observed", "windows": [{}]})
        self.assertEqual(code, 2)
        self.assertEqual(report["decision"], "DEFER")


if __name__ == "__main__":
    unittest.main()
