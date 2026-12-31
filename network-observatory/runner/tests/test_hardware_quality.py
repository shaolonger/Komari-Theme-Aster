import base64
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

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
                native.validate_hq_options(opts)

    def test_invocation_and_integrity(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(native, 'download', return_value=False) as download:
            with self.assertRaisesRegex(ValueError, 'SHA-256'):
                native.hardware_quality(OPTIONS, tmp, lambda: False)
            self.assertEqual(download.call_args.args[0], native.HQ_SCRIPT)
            with self.assertRaisesRegex(ValueError, '取消'):
                native.hardware_quality(OPTIONS, tmp, lambda: True)
            self.assertEqual(download.call_count, 1)

    def test_native_invocation_in_full_helper(self):
        import tcpquality_helper
        import time
        import uuid
        raw = {'Benchmark': {'total': 301, 'cpu': 1, 'memory': 100, 'disk': 200,
                             'cpu_pct': 0, 'memory_pct': 3, 'disk_pct': 4, 'total_pct': 5}}
        def fixture(spec, script, env):
            self.assertEqual(spec, native.HQ_SCRIPT)
            self.assertNotIn('NQENV', env)
            script.write_text("""set -eu
[[ "$1" == -y && "$2" == -d && "$3" -ef "$PWD" && "$4" == -o ]] || exit 1
[[ $# == 5 || ( $# == 6 && "$6" == -V ) ]] || exit 1
echo '%s' > "$5"
printf '\\033[32mHQ\\033[0m\\nhttps://Report.Check.Place/hardware/abc.svg\\n'
""" % json.dumps(raw))
            return True
        with tempfile.TemporaryDirectory() as tmp, patch.object(native, 'download', side_effect=fixture), \
                patch.object(native, 'performance_capacity', side_effect=AssertionError), \
                patch.object(native, 'execute', return_value=(1, '', '')):
            manager = tcpquality_helper.Manager(Path(tmp) / 'state')
            self.assertIn('hardware-quality', manager.request({'action': 'capabilities'})['operations'])
            for mode in ('standard', 'deep'):
                request = dict(id=str(uuid.uuid4()), nodeUuid=str(uuid.uuid4()), kind='hardware-quality')
                with self.assertRaises(ValueError):
                    manager.request(dict(request, action='start', options=dict(OPTIONS, script='/tmp/evil')))
                manager.request(dict(request, action='start', options=dict(OPTIONS, mode=mode)))
                for _ in range(100):
                    status = manager.request(dict(request, action='status'))
                    if status['state'] == 'complete':
                        break
                    time.sleep(.05)
                data = status['data']
                self.assertEqual(data['state'], 'ok', data)
                self.assertEqual(data['report']['Benchmark'], raw['Benchmark'])
                self.assertEqual(json.loads(data['rawJson']), raw)
                self.assertEqual(data['reportUrl'], 'https://Report.Check.Place/hardware/abc.svg')
                self.assertNotIn('\x1b', data['cleanLog'])

    def test_animated_progress_is_not_part_of_the_report(self):
        header = '+' * 80 + '\n    硬件质量体检报告'
        archive = native.hq_archive('progress 90%\r' + header + '\r\nCPU', None, {})
        self.assertEqual(archive['cleanLog'], header + '\nCPU')

    def test_private_svg_snapshot_removes_xml_control_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            (directory / "report.svg").write_bytes(b'<svg>GB5\x08</svg>')
            with patch.object(native, "execute", return_value=(0, "", "")) as curl:
                self.assertNotIn("snapshot", native.hq_archive("https://report.check.place.evil/a.svg",directory,{}))
                curl.assert_not_called()
                report = native.hq_archive("https://Report.Check.Place/hardware/abc.svg",directory,{})
                self.assertEqual(base64.b64decode(report["snapshot"]), b'<svg>GB5</svg>')
                curl.assert_called_once()
