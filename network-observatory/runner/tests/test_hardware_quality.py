import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import native

OPTIONS = {'mode': 'standard', 'timeoutMinutes': 60}


class HardwareQualityTests(unittest.TestCase):
    def test_scoped_report(self):
        raw = {'Head': {'IP': 'secret', 'Version': 'v2026-12-12'},
               'CPU': {'model': 'EPYC', 'benchmarks': {'geekbench5': {'detail': 'secret', 'single': 532}}},
               'Disk': {'devices': [{'serial': 'secret'}], 'benchmarks': {'fio': {'randread': {'4K_q1': {'iops': 168}}}}},
               'GPU': {'devices': [{'name': 'GPU', 'serial': 'secret'}]},
               'Benchmark': {'cpu': 50, 'total': 50, 'cpu_pct': 0, 'gpu': None}}
        report = native.hq_report(raw)
        self.assertEqual(report['CPU']['benchmarks']['geekbench5']['single'], 532)
        self.assertEqual(report['Disk']['benchmarks']['fio']['randread']['4K_q1']['iops'], 168)
        self.assertEqual(report['Benchmark']['cpu_pct'], 0)
        self.assertNotIn('secret', json.dumps(report))
        self.assertNotIn('gpu', report['Benchmark'])

    def test_missing_score(self):
        for value in (None, {}, {'Benchmark': {'total': 0}}, {'Benchmark': {'total': '123'}}):
            with self.assertRaises(ValueError):
                native.hq_report(value)

    def test_retired_local_operation_rejected(self):
        with self.assertRaisesRegex(ValueError, '原生测量任务无效'):
            native.measure({'operation': 'performance', 'options': {'modules': ['cpu']}})

    def test_fixed_operation(self):
        for opts in ({**OPTIONS, 'script':'untrusted'}, {**OPTIONS,'mode':'fast'}, {**OPTIONS,'timeoutMinutes':5}):
            with self.assertRaises(ValueError):
                native.hardware_quality(opts, '.')

    def test_capacity_guards(self):
        with patch.object(native, 'download') as downloader, patch.object(native, 'performance_capacity') as capacity:
            for limits in [(256, 100, 1), (1024, 250, 2)]:
                capacity.return_value = limits
                with self.assertRaisesRegex(ValueError,'内存'):
                    native.hardware_quality(OPTIONS, '.')
            capacity.return_value = (2048, 1800, 2)
            with patch.object(native.os, 'getloadavg', return_value=(100000, 0, 0)):
                with self.assertRaisesRegex(ValueError, '负载'):
                    native.hardware_quality(OPTIONS, '.')
            with patch.object(native.os, 'getloadavg', return_value=(0, 0, 0)), patch.object(native.shutil, 'disk_usage', return_value=Mock(free=1024)):
                with self.assertRaisesRegex(ValueError, '空间'):
                    native.hardware_quality(OPTIONS, '.')
            downloader.assert_not_called()

    @patch.object(native, 'performance_capacity', return_value=(2048, 1500, 1))
    @patch.object(native.os, 'getloadavg', return_value=(0, 0, 0))
    @patch.object(native.shutil, 'disk_usage', return_value=Mock(free=2**32))
    @patch.object(native.shutil, 'which', return_value='available')
    @patch.object(native, 'hq_tool_works', lambda *_:True)
    def test_invocation_and_integrity(self, which, disk, load, capacity):
        with tempfile.TemporaryDirectory() as tmp, patch.object(native, 'download', return_value=False) as download, patch.object(native.subprocess, 'Popen') as launch:
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                native.hardware_quality(OPTIONS,tmp)
            self.assertEqual(download.call_args.args[0], native.HQ_SCRIPT)
            launch.assert_not_called()
            download.return_value = True
            def fake(cmd, **kw):
                self.assertNotIn('NQENV',kw['env'])
                self.assertIn('-n',cmd)
                self.assertIn('-V',cmd)
                self.assertNotIn('-y',cmd)
                self.assertIn('hardware.sh', ' '.join(cmd))
                dest = Path(cmd[cmd.index('-o')+1])
                dest.write_text(json.dumps({'Benchmark': {'total': 5, 'cpu': 5}}))
                return Mock(returncode=0,poll=lambda:0)
            launch.side_effect=fake
            result=native.hardware_quality({**OPTIONS,'mode':'deep'},tmp)
            self.assertEqual(result['state'],'partial')
            self.assertEqual(result['report']['Benchmark']['total'],5)
            self.assertEqual(list(Path(tmp).iterdir()),[])
            which.return_value=None
            with self.assertRaisesRegex(ValueError,'依赖'):
                native.hardware_quality(OPTIONS,tmp)
            self.assertEqual(launch.call_count,1)


if __name__ == '__main__':
    unittest.main()
