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

    def test_light_standard_and_memory_floor(self):
        for free in [95, 100]:
            with patch.object(native,"performance_capacity",return_value=(256,free,1)), \
                 patch.object(native,"_gzip_rate",return_value=69.5) as gzip_rate, \
                 patch.object(native,"_score_cpu") as stress, patch.object(native,"_geekbench") as geek:
                result=native.performance({"profile":"standard","standardCpu":True,"extended":True,
                                           "geekbench":True,"modules":["cpu"]},".",None)
                self.assertEqual(gzip_rate.called,free>=96)
                self.assertEqual("gzip1" in result["values"],free>=96)
                self.assertEqual("gzip:memory" in result["skipped"],free<96)
                self.assertIn("stress:light", result["skipped"])
                self.assertIn("geek:light", result["skipped"])
                stress.assert_not_called()
                geek.assert_not_called()

    def test_bad_input_and_space_guard(self):
        with tempfile.TemporaryDirectory() as d, patch.object(native,"execute",return_value=(0,"","")) as call:
            with patch.object(native.shutil,"disk_usage",return_value=Mock(free=64*native._MIB)):
                with self.assertRaises(BufferError):
                    native._load_corpus(d)
                call.assert_not_called()
            with patch.object(native.shutil,"disk_usage",return_value=Mock(free=256*native._MIB)):
                with self.assertRaisesRegex(ValueError,"input"):
                    native._load_corpus(d)
                self.assertEqual(call.call_args.args[0][-1],native._CORPUS_URL)
                self.assertFalse((Path(d)/"dickens-v1.zip").exists())

    def test_extended_benchmarks_use_real_time_and_matching_versions(self):
        values={}
        report="stress-ng: metrc: [1234] cpu   13500  10.00 9.50 0.00 1350.0 1421.05"
        with patch.object(native,"execute",side_effect=[(0,"stress-ng, version 0.20.01",""),(0,report,""),(0,"",report)]) as run:
            native._score_cpu(values,2,2)
            self.assertEqual(values,{"div20":1350.0,"full20":1350.0})
            self.assertIn("div16",run.call_args.args[0])
        with patch.object(native,"execute",return_value=(0,"stress-ng, version 0.16.01","")) as run:
            with self.assertRaises(ValueError):
                native._score_cpu({},2,2)
            self.assertEqual(run.call_count,1)
        with patch.object(native,"execute",return_value=(0,"","64.00 12500.00")):
            native._bw64(values,2)
            self.assertEqual(values["bw64"],12.5)
        with patch.object(native,"execute",side_effect=[(0,"Geekbench 6.7.1 Pro",""),(0,"Single-Core Score 2019\nMulti-Core Score 2518","")]) as run:
            native._geekbench(values)
            self.assertIn("--no-upload",run.call_args.args[0])
            self.assertEqual(values["geek6"],2019)

    def test_independent_standard_memory_and_disk_guards(self):
        options = dict(profile="standard", standardMemory=True, standardDisk=True,
                       diskAccepted=True, modules=["ram", "disk"])
        with patch.object(native, "_memory_rates"), patch.object(native, "_disk_rates"), \
                patch.object(native, "_bw64") as bw, patch.object(native, "_score_cpu") as cpu, \
                patch.object(native, "_fio_read", return_value=(7890, "fio-3.43")) as fio:
            for capacity, expected in [((256, 128, 1), ["bw:light", "fio:light"]),
                                       ((1024, 310, 2), ["bw:memory", "fio:memory"])]:
                with patch.object(native, "performance_capacity", return_value=capacity):
                    result = native.performance(options, ".", None)
                    for reason in expected:
                        self.assertIn(reason, result["skipped"])
                    fio.assert_not_called()
                    bw.assert_not_called()
            with patch.object(native, "performance_capacity", return_value=(1024, 800, 2)):
                native.performance(dict(options, diskAccepted=False, standardMemory=False), ".", None)
                fio.assert_not_called()
                bw.assert_not_called()
                result = native.performance(options, ".", None)
                fio.assert_called_once()
                bw.assert_called_once()
                cpu.assert_not_called()
                self.assertEqual(result["values"]["fio4k"], 7890)
                self.assertEqual(result["fioVersion"], "fio-3.43")

    def test_fio_refuses_small_disks_and_cleans_up_on_cancel(self):
        with tempfile.TemporaryDirectory() as d, patch.object(native, "execute", return_value=(0, "fio-3.33", "")) as call:
            with patch.object(native.shutil, "disk_usage", return_value=Mock(free=512*native._MIB)):
                with self.assertRaises(BufferError):
                    native._fio_read(d)
                call.assert_not_called()
            with patch.object(native.shutil, "disk_usage", return_value=Mock(free=2048*native._MIB)), \
                    patch.object(native, "cancelled", return_value=True):
                with self.assertRaises(TimeoutError):
                    native._fio_read(d)
                self.assertEqual(call.call_count, 1)
                self.assertEqual(list(Path(d).iterdir()), [])
