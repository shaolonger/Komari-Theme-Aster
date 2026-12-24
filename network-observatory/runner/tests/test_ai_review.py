import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import native


class AIReviewTests(unittest.TestCase):
    def test_browser_guards_and_visible_signals(self):
        page = {"origin": "https://www.meta.ai", "title": "Meta AI", "editable": True, "text": "Ask Meta AI"}
        self.assertEqual(native.rendered_signal("MetaAI", page), "composer")
        for update, expected in [({"origin": "https://www.meta.ai.example"}, "unknown"),
                                 ({"text": "Log in with Facebook"}, "login"),
                                 ({"text": "Meta AI isn't available yet in your country. Log in"}, "restricted"),
                                 ({"title": "Just a moment..."}, "challenge")]:
            self.assertEqual(native.rendered_signal("MetaAI", {**page, **update}), expected)
        with patch.object(native, "execute", return_value=(0, "127.0.0.1\n198.19.2.1\n::1\n2606:4700:4700::1111", "")):
            self.assertEqual(native.browser_pins("Claude", "4", {}), {})
            self.assertEqual(native.browser_pins("Claude", "6", {})["claude.ai"], "[2606:4700:4700::1111]")
        with patch.object(native, "browser_path", return_value=None):
            self.assertEqual(native.browser_check("MetaAI", "6", {}), "missing")

    @unittest.skipUnless(os.environ.get("ASTER_TEST_CHROME") == "1", "optional isolated Chromium test")
    def test_real_browser_offline_fixture(self):
        # Only a local data page; supply the test origin in lieu of a TLS server.
        for name, markup, expected in [
            ("Claude", "<title>Claude</title>Sign in to Claude", "login"),
            ("MetaAI", "<title>Meta AI</title><body><script>setTimeout(()=>document.body.innerText=\"Meta AI isn't available yet in your country\",300)</script>", "restricted"),
            ("MetaAI", "<title>Meta AI</title>Ask Meta AI<textarea></textarea>", "composer"),
        ]:
            with tempfile.TemporaryDirectory() as root, patch.object(native, "browser_pins", return_value={"fixture.invalid": "127.0.0.1"}), \
                    patch.object(native, "urlsplit", return_value=type("Fixture", (), {"hostname": "fixture.invalid"})), patch.dict(native.DIRECT_SERVICES, {name: "data:text/html," + quote(markup)}), \
                    patch.object(native, "_VISIBLE_PAGE", native._VISIBLE_PAGE.replace("location.origin", repr("https://" + native.BROWSER_HOSTS[name][0]))):
                self.assertEqual(native.browser_check(name, "4", {"TMPDIR": root, "PATH": "/usr/bin:/bin"}), expected)
                self.assertEqual(list(Path(root).iterdir()), [])
