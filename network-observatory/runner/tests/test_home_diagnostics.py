import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import agent
import native


class HomeDiagnosticsTests(unittest.TestCase):
    def test_official_agent_executable_and_custom_systemd_install(self):
        with tempfile.TemporaryDirectory() as root:
            proc = Path(root)
            process = proc / "208"
            process.mkdir()
            (process / "comm").write_text("agent\n")
            command = process / "cmdline"
            command.write_bytes(b"\0".join((b"/opt/komari/agent", b"--month-rotate", b"25", b"")))
            self.assertEqual(agent.reset_day(proc), 25)

            unrelated = proc / "209"
            unrelated.mkdir()
            (unrelated / "comm").write_text("agent\n")
            (unrelated / "cmdline").write_bytes(b"/usr/bin/agent\0--month-rotate=3\0")
            (unrelated / "cgroup").write_text("0::/system.slice/unrelated.service\n")
            self.assertEqual(agent.reset_day(proc), 25)

            command.write_bytes(b"/srv/vps-agent/agent\0--month-rotate=26\0")
            (process / "cgroup").write_text("0::/system.slice/komari-agent.service\n")
            self.assertEqual(agent.reset_day(proc), 26)

            command.write_bytes(b"/home/monitor/.local/share/komari/agent\0--month-rotate=27\0")
            self.assertEqual(agent.reset_day(proc), 27)
            (unrelated / "cmdline").write_bytes(b"/opt/komari/agent\0--month-rotate=3\0")
            self.assertIsNone(agent.reset_day(proc))

    def test_agent_flag_overrides_and_short_month_cycle(self):
        with tempfile.TemporaryDirectory() as root:
            proc = Path(root)
            process = proc / "208"
            process.mkdir()
            (process / "comm").write_text("komari-agent\n")
            command = process / "cmdline"
            command.write_bytes(b"\0".join([b"komari-agent", b"--token", b"private", b"--month-rotate", b"31", b""]))
            self.assertEqual(agent.reset_day(proc), 31)
            command.write_bytes(b"komari-agent\0--month-rotate=15\0")
            self.assertEqual(agent.reset_day(proc), 15)
            (process / "environ").write_bytes(b"TOKEN=private\0AGENT_MONTH_ROTATE=28\0")
            self.assertEqual(agent.reset_day(proc), 28)
            command.write_bytes(b"komari-agent\0--config=/path\0--month-rotate=15\0")
            self.assertIsNone(agent.reset_day(proc))
            command.write_bytes(b"komari-agent\0--month-rotate=0\0")
            (process / "environ").unlink()
            self.assertIsNone(agent.reset_day(proc))
        self.assertEqual(agent.cycle(31, date(2026, 2, 27))["elapsed"], 27)
        self.assertEqual(agent.cycle(31, date(2026, 2, 27))["total"], 29)
        self.assertEqual(agent.cycle(31, date(2026, 3, 1))["elapsed"], 0)
        self.assertEqual(agent.cycle(31, date(2026, 3, 1))["total"], 30)


TABLE = """一、基础信息
地图： https://maps.google.com/?q=37.15,-76.539
二、IP类型属性
使用类型： - \033[1m商业\033[0m 家宽 家宽 家宽 家宽
公司类型： - 家宽 家宽 家宽 家宽 机房
四、风险因子
地区： [US] [US] [US] 无 [US] [US] [US]
代理： 是 否 否 无 否 否 否
Tor： 否 否 否 无 否 否 无
VPN： 否 否 否 无 否 否 否
服务器： 否 否 否 无 否 否 否
滥用： 否 否 否 无 无 无 无
机器人： 否 无 否 无 无 无 无
五、流媒体及AI服务解锁检测
地区： [CN] [CN] [CN] [CN] [CN] [CN] [CN]
六、邮局连通性及邮件信誉检测
主流邮局直投： +Gmail -Yahoo !Apple
邮件检查平台： Spamhaus:OK Blocklist.de:0 StopForumSpam:0 MXToolbox:1/59(Example Mail)
命中黑名单： b.example.org
========================================================================
"""


def report(family="4"):
    service = {"status": "yes", "region": "US", "method": "native"}
    return {
        "head": {"version": native.STANCE_VERSION, "stack": "IPv" + family,
                 "ip": "198.51.*.*" if family == "4" else "2001:db8:*:*:*:*:*:*"},
        "basic": {"asn": "AS701", "organization": "Example", "countryCode": "US", "registeredCountryCode": "GB",
                  "isNative": True, "ownership": "dual_isp", "googleGeo": {"countryCode": "US", "location": "Example City"},
                  "metaGeo": {"countryCode": "US", "country": "美国"}, "city": "192.0.2.1", "ip": "192.0.2.1"},
        "scores": {"scamalyticsScore": 4, "ipforaiRiskScore": 0, "ipqueryRiskScore": None, "ippureFraudScore": True},
        "mail": {"port25Outbound": "block", "fcrdns": "pass", "dnsbl": {"checked": 35, "listed": 1, "clean": 33, "marked": 1}},
        "unlock": {"global": {key: service.copy() for key in native.GLOBAL_SERVICES},
                   "ai": {key: service.copy() for key in native.AI_SERVICES},
                   "regionalSuite": "SG", "regional": {"B-Global": service, "MeWatch": service}},
    }


@patch.object(native, "home_diagnostics_supported", return_value=True)
class StanceTests(unittest.TestCase):
    def setUp(self):
        native._merged_checks.clear()
        self.addCleanup(native._merged_checks.clear)

    def test_native_result_and_private_fields(self, _):
        data = report()
        result = native.stance_quality(data, TABLE)
        self.assertEqual(result["scores"], {"Scamalytics": 4, "IPForAI": 0})
        self.assertEqual(result["types"]["usage"][:3], [None, "商业", "家宽"])
        self.assertEqual(result["types"]["company"][-1], "机房")
        self.assertEqual(result["factors"]["proxy"][:4], [True, False, False, None])
        self.assertEqual(result["factors"]["region"][0], "US")
        self.assertEqual(result["mail"]["delivery"], {"Gmail": "ok", "Apple": "reject", "Yahoo": "block"})
        self.assertEqual(result["mail"]["hits"], ["b.example.org"])
        self.assertEqual(result["mail"]["platforms"]["MXToolbox"], "1/59(Example Mail)")
        self.assertEqual(result["basic"]["coordinates"], "37.15,-76.539")
        self.assertTrue(result["basic"]["isNative"])
        self.assertEqual(result["basic"]["registeredCountryCode"], "GB")
        self.assertNotIn("192.0.2.1", json.dumps(result))
        self.assertEqual(native.stance_text("Example 2001:db8:*::/48"), "Example 2001:db8:*/48")
        self.assertEqual(native.stance_tables("公司类型： 家宽 机房")[0], {})

    def test_media_all_statuses_and_regional_keys(self, _):
        data = report()
        source = data["unlock"]
        source["global"]["YouTube"] = {"status": "cn", "region": "CN"}
        source["global"]["Netflix"]["method"] = "dns"
        source["ai"]["Claude"]["detail"] = "2001:db8::1"
        source["ai"]["Other"] = {"status":"yes"}
        result = native.stance_media(data)
        self.assertEqual(result["global"]["YouTube"], {"status":"cn", "region":"CN"})
        self.assertEqual(result["global"]["Netflix"]["method"], "dns")
        self.assertIn("B-Global", result["regional"])
        self.assertEqual(list(result["ai"]), ["ChatGPT", "Claude", "Gemini", "Grok", "MetaAI"])
        self.assertNotIn("detail", result["ai"]["Claude"])
        for status in native.STANCE_STATES:
            source["ai"]["Claude"]["status"] = status
            self.assertEqual(native.stance_media(data)["ai"]["Claude"]["status"], status)
        self.assertEqual(native.stance_media({})["ai"]["Gemini"], {"status": "unknown"})

    def test_no_execution_after_digest_mismatch(self, _):
        def download(command, **_kwargs):
            self.assertEqual(command[0], "curl")
            self.assertEqual(command[-1], native.STANCE_SCRIPT[0])
            Path(command[command.index("-o")+1]).write_bytes(b"modified")
            return 0, "", ""
        with patch.object(native, "execute", side_effect=download) as run:
            result = native.home_diagnostics("media-unlock", "4")
        self.assertEqual(run.call_count, 1)
        self.assertEqual(result["state"], "failed")
        self.assertIn("SHA-256", result["diagnostic"])

    def test_one_execution_per_family_per_batch_either_order(self, _):
        def execute(command, **kwargs):
            self.assertEqual(command[0], "bash")
            for flag in ("-I", "-n", "-j"):
                self.assertIn(flag, command)
            self.assertNotIn("-S", command)
            self.assertEqual(kwargs["input_text"], "")
            Path(command[command.index("-o")+1]).write_text(TABLE)
            return 0, json.dumps(report("4" if "-4" in command else "6")), ""
        with patch.object(native, "download", return_value=True), patch.object(native, "execute", side_effect=execute) as run:
            for family, kinds in (("4", ["ip-quality", "media-unlock"]), ("6", ["media-unlock", "ip-quality"])):
                for kind in kinds:
                    result = native.measure({"operation": kind, "nodeUuid":"a", "policyId":"b",
                        "options":{"stance":True, "stanceBatch":"c", "family":family, "withMail":True}})
                    self.assertEqual(result["state"], "ok")
                    self.assertEqual("basic" in result["stance"], kind == "ip-quality")
            self.assertEqual(run.call_count, 2)
            native.home_diagnostics("ip-quality", "6", batch="one")
            native.home_diagnostics("media-unlock", "6", batch="two", with_mail=True)
            self.assertEqual(run.call_count, 4)

    def test_ambiguous_browser_evidence_is_separate(self, _):
        data = report("6")
        data["unlock"]["ai"]["MetaAI"] = {"status":"captcha"}
        with patch.object(native, "download", return_value=True), \
                patch.object(native, "execute", return_value=(0, json.dumps(data), "")) as run, \
                patch.object(native, "browser_check", return_value="login") as check:
            native.home_diagnostics("media-unlock", "6")
            check.assert_not_called()
            result = native.home_diagnostics("media-unlock", "6", browser=True)
            self.assertIn("-S", run.call_args[0][0])
            self.assertEqual(check.call_args[0][:2], ("MetaAI", "6"))
            self.assertEqual(result["stance"]["browser"], {"MetaAI":"login"})
            self.assertEqual(result["stance"]["ai"]["MetaAI"]["status"], "captcha")

    def test_failure_paths(self, _):
        for code, text in ((124, "timeout"), (130, ""), (40, ""), (0, "broken"), (0, json.dumps(report("6"))),
                           (0, json.dumps({"head":report()["head"]}))):
            with patch.object(native, "download", return_value=True), patch.object(native, "execute", return_value=(code,text,"secret")):
                result = native.home_diagnostics("media-unlock", "4")
            self.assertEqual(result["state"], "failed")
            self.assertNotIn("secret",str(result))
        self.assertEqual(native.measure({"operation":"ip-quality","options":{"family":"4"}})["state"],"failed")
        with self.assertRaises(ValueError):
            native.home_diagnostics("ip-quality","-x")
