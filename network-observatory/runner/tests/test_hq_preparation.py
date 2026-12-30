import hashlib
import io
import json
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import native
import updater as U


class PreparationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.cache = self.root / 'geekbench-5.5.1'
        for p in [patch.object(U, 'ROOT', self.root), patch.object(U, 'STATE', self.root),
                  patch.object(U, 'CONFIG', self.root), patch.object(U.platform, 'machine', return_value='x86_64'),
                  patch.object(U.platform, 'libc_ver', return_value=('glibc', '2.36')),
                  patch.object(shutil, 'disk_usage', return_value=Mock(free=4*1024**3))]:
            p.start()
            self.addCleanup(p.stop)
        self.native = SimpleNamespace(HQ_TOOLS=native.HQ_TOOLS, HQ_CACHE=self.cache,
                                      hq_capacity=Mock(return_value=1500),
                                      hq_available=Mock(return_value=native.HQ_TOOLS[:4]),
                                      missing_diagnostic_tools=Mock(return_value=[]))

    def test_local_maintenance_requires_all_identities_and_idle(self):
        release = json.loads((Path(__file__).resolve().parents[2]/'plugin/src/runner-release.json').read_text())
        (self.root/'agent.json').touch()
        (self.root/'probe-other.json').touch()
        for auto, prepare, busy, allowed in [(False, True, False, False), (True, False, False, False),
                                            (True, True, True, False), (True, True, False, True)]:
            def api(c, suffix, **opts):
                if suffix == 'update-policy':
                    return dict(prepareHQ=prepare, enabled=auto or c['role']=='node', release=release, busy=busy)
                return dict(lease='test')
            agent = SimpleNamespace(native=self.native, api_request=Mock(side_effect=api),
                load_config=lambda p:dict(role='node' if p.name=='agent.json' else 'probe',nodeUuid='test'))
            with patch.dict(sys.modules, {'agent':agent}), patch.object(U, 'service', return_value=Mock(returncode=0)), \
                    patch.object(U, 'prepare_hq', return_value='prepared') as prep:
                U.perform(SimpleNamespace(command='repair-diagnostics'))
                self.assertEqual(prep.called, allowed)
                if allowed:
                    calls=[c.kwargs['body'] for c in agent.api_request.call_args_list if 'body' in c.kwargs]
                    self.assertEqual([c['action'] for c in calls],['claim','claim','release','release'])
                    self.assertTrue(calls[0]['prepareHQ'])
                    self.assertNotIn('prepareHQ',calls[1])
                    self.assertEqual(calls[2]['hqPreparation'],'prepared')

    def test_dns_repair_failure_does_not_prevent_hq(self):
        (self.root/'agent.json').touch()
        release = json.loads((Path(__file__).resolve().parents[2]/'plugin/src/runner-release.json').read_text())
        self.native.missing_diagnostic_tools.return_value = ['dig']
        agent = SimpleNamespace(native=self.native, load_config=lambda _:dict(role='node', nodeUuid='test'),
            api_request=Mock(return_value=dict(enabled=True, prepareHQ=True, release=release, lease='fixture')))
        with patch.dict(sys.modules, {'agent':agent}), patch.object(U, 'service', return_value=Mock(returncode=0)), \
                patch.object(U, 'install_diagnostic_tools',side_effect=OSError('DNS unavailable')), \
                patch.object(U, 'prepare_hq',return_value='ready') as prep:
            U.perform(SimpleNamespace(command='repair-diagnostics'))
            prep.assert_called_once_with(self.native)
            releases = [c.kwargs['body'] for c in agent.api_request.call_args_list if c.kwargs.get('body',{}).get('action')=='release']
            self.assertEqual([r['state'] for r in releases],['failed','ok'])

    def test_install_only_missing_and_check_retry_limit(self):
        with patch.object(U, 'install_diagnostic_tools') as install, patch.object(U, 'install_gb5') as gb:
            self.native.hq_available.side_effect=[native.HQ_TOOLS[:4],native.HQ_TOOLS,native.HQ_TOOLS]
            U.prepare_hq(self.native)
            U.prepare_hq(self.native)
            install.assert_called_once_with({'sysbench','fio'})
            gb.assert_called_once_with(self.cache, 'x86_64')
            self.native.hq_available.side_effect=None
            install.side_effect=OSError('repository offline')
            with self.assertRaises(OSError):
                U.prepare_hq(self.native)
            with self.assertRaisesRegex(ValueError, '6 小时'):
                U.prepare_hq(self.native)
            self.assertEqual(install.call_count,2)

    def test_resource_limits_and_unsupported_platform(self):
        with patch.object(U, 'install_diagnostic_tools') as install, patch.object(U, 'install_gb5') as gb:
            self.native.hq_capacity.side_effect=ValueError('768 MiB')
            with self.assertRaisesRegex(ValueError,'768'):
                U.prepare_hq(self.native)
            self.native.hq_capacity.side_effect=None
            with patch.object(shutil, 'disk_usage', return_value=Mock(free=1800*1024**2)), self.assertRaisesRegex(ValueError,'2 GiB'):
                U.prepare_hq(self.native)
            install.assert_not_called()
            self.native.hq_available.return_value=native.HQ_TOOLS[:-1]
            self.native.hq_capacity.return_value=800
            self.assertIn('950',U.prepare_hq(self.native))
            self.native.hq_capacity.return_value=1600
            with patch.object(U.platform, 'libc_ver',return_value=('musl','1.2')):
                self.assertIn('平台',U.prepare_hq(self.native))
            gb.assert_not_called()

    def test_fixed_archive_verified_before_atomic_install(self):
        archive = self.root/'fixture.tar.gz'
        def build(extra):
            with tarfile.open(archive,'w:gz') as bundle:
                for name in ['geekbench5','geekbench_x86_64','geekbench.plar']+extra:
                    member=tarfile.TarInfo('Geekbench-5.5.1-Linux/'+name)
                    member.size=3
                    bundle.addfile(member,io.BytesIO(b'abc'))
            return ('Linux',hashlib.sha256(archive.read_bytes()).hexdigest())
        def download(url, output, limit):
            self.assertEqual(url,'https://cdn.geekbench.com/Geekbench-5.5.1-Linux.tar.gz')
            shutil.copyfile(archive,output)
        with patch.object(U,'download',download), patch.dict(U.GB5):
            build([])
            with self.assertRaisesRegex(ValueError,'校验'):
                U.install_gb5(self.cache,'x86_64')
            U.GB5['x86_64']=build(['../evil'])
            with self.assertRaisesRegex(ValueError,'结构'):
                U.install_gb5(self.cache,'x86_64')
            self.assertFalse(self.cache.exists())
            U.GB5['x86_64']=build([])
            U.install_gb5(self.cache,'x86_64')
            self.assertEqual((self.cache/'geekbench5').stat().st_mode & 0o777,0o755)
            self.assertEqual(len(list(self.root.iterdir())),2)

    def test_version_checks_and_partial(self):
        with patch.object(native.subprocess,'run',return_value=Mock(stdout=b'fiona cli',returncode=0)) as run:
            self.assertFalse(native.hq_tool_works('fio','/usr/bin/fio'))
            run.return_value.stdout=b'Geekbench 5.5.1 Preview'
            self.assertTrue(native.hq_tool_works('geekbench5','/test'))
        def run_hq(cmd,**kwargs):
            self.assertEqual(cmd[cmd.index('-S')+1],'346')
            Path(cmd[cmd.index('-o')+1]).write_text(json.dumps({'Benchmark':{'memory':100,'total':100}}))
            return Mock(poll=lambda:0,returncode=0)
        with patch.object(native,'hq_capacity',return_value=800), patch.object(native,'hq_available',return_value=native.HQ_TOOLS[:-2]), \
                patch.object(native,'download',return_value=True),patch.object(native.subprocess,'Popen',side_effect=run_hq):
            result=native.hardware_quality(dict(mode='standard',timeoutMinutes=60),self.root)
            self.assertEqual(result['state'],'partial')
            self.assertIn('950',result['diagnostic'])
            self.assertEqual(result['report']['Benchmark']['memory'],100)
