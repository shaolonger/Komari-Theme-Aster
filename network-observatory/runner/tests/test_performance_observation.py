import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import native
import agent


class PerformanceObservation(unittest.TestCase):
    @patch.object(native, "performance_capacity", return_value=(256, 120, 1))
    def test_low_memory_actual_cpu_ram_and_unapproved_io(self, capacity):
        link = Mock()
        with tempfile.TemporaryDirectory() as folder, patch.object(native, "_disk_rates") as writes:
            result = native.performance({"profile": "standard", "modules": ["cpu", "ram", "disk", "net"]}, folder, link)
            self.assertEqual(result["state"], "partial")
            self.assertEqual(result["profile"], "light")
            self.assertEqual(result["threads"], 1)
            self.assertEqual(result["values"]["single"], result["values"]["multi"])
            for name in ("single", "copy", "readMem", "writeMem", "access"):
                self.assertGreater(result["values"][name], 0)
            self.assertNotIn("sustained", result["values"])
            writes.assert_not_called()
            link.assert_not_called()

    @patch.object(native, "performance_capacity", return_value=(128, 30, 1))
    def test_memory_guard(self, capacity):
        link = Mock()
        result = native.performance({"modules": ["cpu", "ram", "disk", "net"], "linkAccepted": True}, ".", link)
        self.assertEqual(result["state"], "failed")
        self.assertEqual(result["values"], {})
        link.assert_not_called()

    @patch.object(native, "performance_capacity", return_value=(4096, 1024, 32))
    def test_write_limit_and_thread_bound(self, capacity):
        with patch.object(native, "_disk_rates", side_effect=BufferError):
            result = native.performance({"modules": ["disk"], "profile": "standard", "diskAccepted": True}, ".", None)
            self.assertEqual(result["threads"], 4)
            self.assertEqual(result["skipped"], ["disk:space"])

    def test_fixed_server_only(self):
        calls = []
        def request(config, path, method, body):
            self.assertEqual((path, method), ("performance-link", "POST"))
            calls.append(body["mode"])
            return {"payload": "x" * 65536, "bytes": len(body.get("payload", ""))}
        values = {}
        with patch.object(agent, "api_request", side_effect=request):
            agent.performance_link({}, "lease", values)
        self.assertEqual(calls, ["rtt", "rtt", "rtt", "down", "up"])
        self.assertEqual(set(values), {"down", "up", "rtt", "jitter"})
