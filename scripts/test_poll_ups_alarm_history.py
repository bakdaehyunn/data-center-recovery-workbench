import json
import tempfile
import unittest
from pathlib import Path

from poll_ups_alarm_history import poll
from send_ups_alarms import INGRESS, alarm, encode


class HistoryPollTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.history = Path(self.temp.name) / "alarms.jsonl"
        self.cursor = Path(self.temp.name) / "cursor.json"
        self.history.write_bytes(encode(alarm(1)) + b"\n" + encode(alarm(2)) + b"\n")
        self.events = []

    def accepted(self, path, data):
        self.events.append((path, json.loads(data)))
        return (200 if path.endswith("/heartbeat") else 202), {"status": "queued"}

    def test_cursor_only_moves_after_confirmed_receipt(self):
        with self.assertRaises(RuntimeError):
            poll(self.history, self.cursor, lambda *_: (503, {"status": "unavailable"}))
        self.assertFalse(self.cursor.exists())
        self.assertEqual(poll(self.history, self.cursor, self.accepted, 1), 1)
        self.assertEqual(self.events[0][1]["recordVersion"], 1)
        self.assertEqual(self.events[-1][1]["throughVersion"], 2)
        self.events.clear()
        self.assertEqual(poll(self.history, self.cursor, self.accepted), 1)
        self.assertEqual(self.events[0][1]["recordVersion"], 2)
        self.assertEqual(self.events[-1][1]["throughVersion"], 2)
        self.events.clear()
        self.assertEqual(poll(self.history, self.cursor, self.accepted), 0)
        self.assertEqual(len(self.events), 1)
        self.assertNotEqual(self.events[0][0], INGRESS)

    def test_truncation_does_not_overwrite_checkpoint(self):
        poll(self.history, self.cursor, self.accepted, 1)
        prior = self.cursor.read_bytes()
        self.history.write_bytes(encode(alarm(2)) + b"\n")
        with self.assertRaises(ValueError):
            poll(self.history, self.cursor, self.accepted)
        self.assertEqual(self.cursor.read_bytes(), prior)


if __name__ == "__main__":
    unittest.main()
