"""The hourly scan's trigger (infra/aws/scan_trigger): only callers with the key, and odd requests never crash it."""
import base64
import importlib.util
import os
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

KEY = "k" * 40
ENV = {"SCAN_KEY": KEY, "CLUSTER": "c", "TASK_FAMILY": "f", "SUBNETS": "s-1", "SECURITY_GROUP": "sg-1"}


class Ecs:
    def __init__(self):
        self.runs, self.busy = [], []

    def list_tasks(self, **_):
        return {"taskArns": self.busy}

    def run_task(self, **kw):
        self.runs.append({e["name"]: e["value"] for e in kw["overrides"]["containerOverrides"][0]["environment"]})
        return {"tasks": [{"taskArn": "arn/task/1"}]}


class ScanTrigger(unittest.TestCase):
    def setUp(self):
        self.ecs = Ecs()
        boto3 = types.ModuleType("boto3")
        boto3.client = lambda *_a, **_k: self.ecs
        with mock.patch.dict(sys.modules, {"boto3": boto3}):
            path = Path(__file__).parents[1] / "infra/aws/scan_trigger/handler.py"
            spec = importlib.util.spec_from_file_location("scan_trigger", path)
            self.mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(self.mod)
        env = mock.patch.dict(os.environ, ENV)
        env.start()
        self.addCleanup(env.stop)

    def call(self, key=None, body=None, **extra):
        event = {"requestContext": {}, "headers": {} if key is None else {"X-Scan-Key": key}, "body": body, **extra}
        return self.mod.handler(event, None)["statusCode"]

    def test_only_the_right_key_starts_a_scan(self):
        for key in (None, "", "wrong", KEY + "x", KEY[:-1], "clé-ü-\u4f60", "\udcff"):
            self.assertEqual(self.call(key), 401, repr(key))
        self.assertEqual(self.ecs.runs, [])
        self.assertEqual(self.call(KEY, '{"scan": "quick"}'), 200)
        self.assertEqual(self.ecs.runs, [{"SCAN": "quick", "MODE": "run"}])

    def test_no_key_configured_lets_nobody_in(self):
        for unset in ("", "short"):
            with mock.patch.dict(os.environ, {"SCAN_KEY": unset}):
                self.assertEqual(self.call(unset), 401)
                self.assertEqual(self.call(None), 401)
        with mock.patch.dict(os.environ):
            del os.environ["SCAN_KEY"]
            self.assertEqual(self.call(""), 401)
        self.assertEqual(self.ecs.runs, [])

    def test_odd_bodies_start_a_full_scan_and_never_choose_the_mode(self):
        for body in ("[]", "1", "null", "nonsense", '{"scan": ["quick"]}', '{"scan": {"a": 1}}', '{"scan": "rm -rf", "mode": "test-apply"}'):
            self.assertEqual(self.call(KEY, body), 200, body)
        for body in ("%%%", base64.b64encode(b"\xff\xfe").decode()):
            self.assertEqual(self.call(KEY, body, isBase64Encoded=True), 200, body)
        self.assertEqual({(r["SCAN"], r["MODE"]) for r in self.ecs.runs}, {("full", "run")})

    def test_the_hourly_schedule_still_works_and_never_doubles(self):
        self.assertTrue(self.mod.handler({"scan": "auto"}, None)["started"])
        self.assertIn(self.ecs.runs[0]["SCAN"], self.mod.TIERS)
        self.assertEqual(self.ecs.runs[0]["MODE"], "run")
        self.ecs.busy = ["arn/task/1"]
        self.assertFalse(self.mod.handler({"scan": "auto"}, None)["started"])
        self.assertEqual(len(self.ecs.runs), 1)


if __name__ == "__main__":
    unittest.main()
