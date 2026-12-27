"""Security: the scanner never talks to our own network, and never prints people's details to GitHub's public logs."""
import http.server
import logging
import threading
import unittest
from unittest import mock

import requests

from radar import company_site, safe_http, sources


class Server:
    """A web server on this machine: it stands for the WhatsApp server or a cloud metadata address."""

    def __init__(self, location=None):
        hits = self.hits = []

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                hits.append(self.path)
                self.send_response(302 if location else 200)
                if location:
                    self.send_header("Location", location)
                self.send_header("Content-Type", "text/html")
                self.end_headers()
                self.wfile.write(b"<html>secret hr@inside.example</html>")

            def log_message(self, *a): ...
        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()


class OwnNetwork(unittest.TestCase):
    def test_which_addresses_are_public(self):
        for ip in ("127.0.0.1", "10.0.1.23", "172.31.46.94", "192.168.1.1", "169.254.169.254", "169.254.170.2", "100.64.0.1", "0.0.0.0", "224.0.0.1",
                   "::1", "fd00:ec2::254", "fe80::1%eth0", "::ffff:169.254.169.254", "::ffff:10.0.0.1", "not an ip"):
            self.assertFalse(safe_http.public(ip), ip)
        for ip in ("8.8.8.8", "13.234.1.1", "2606:4700:4700::1111"):
            self.assertTrue(safe_http.public(ip), ip)

    def test_a_private_address_is_refused_before_anything_is_sent(self):
        s = Server()
        try:
            with mock.patch.object(safe_http, "PORTS", {s.port}):  # the port is not what stops it
                for host in ("127.0.0.1", "localhost", "[::ffff:127.0.0.1]", "2130706433"):
                    with self.assertRaises(requests.RequestException):
                        safe_http.get(f"http://{host}:{s.port}/", timeout=3)
                self.assertEqual(company_site._get(f"http://127.0.0.1:{s.port}/"), ("", ""))
            self.assertEqual(s.hits, [])
        finally:
            s.close()

    def test_a_redirect_inside_is_refused(self):
        inside = Server()
        outside = Server(location=f"http://localhost:{inside.port}/latest/meta-data/")
        try:
            allowed = lambda ip: seen.append(ip) or len(seen) == 1  # noqa: E731 - the first hop counts as public
            seen = []
            with mock.patch.object(safe_http, "PORTS", {inside.port, outside.port}), mock.patch.object(safe_http, "public", allowed):
                with self.assertRaises(requests.RequestException):
                    safe_http.get(f"http://127.0.0.1:{outside.port}/", timeout=3)
            self.assertEqual((outside.hits, inside.hits), (["/"], []))
        finally:
            inside.close()
            outside.close()

    def test_other_ports_and_schemes(self):
        s = Server()
        try:
            with mock.patch.object(safe_http, "public", lambda ip: True), self.assertRaises(requests.RequestException):
                safe_http.get(f"http://127.0.0.1:{s.port}/", timeout=3)
            self.assertEqual(s.hits, [])
        finally:
            s.close()
        for url in ("file:///etc/passwd", "ftp://x.example/", "http://user:pw@x.example/", "http:///x", "gopher://x"):
            with self.assertRaises(requests.RequestException):
                safe_http.get(url, timeout=3)

    def test_a_public_page_still_loads(self):
        s = Server()
        try:
            with mock.patch.object(safe_http, "public", lambda ip: True), mock.patch.object(safe_http, "PORTS", {s.port}):
                url, page = company_site._get(f"http://127.0.0.1:{s.port}/contact")
            self.assertEqual((s.hits, "hr@inside.example" in page), (["/contact"], True))
        finally:
            s.close()

    def test_a_watchlist_name_stays_one_part_of_the_address(self):
        with mock.patch.object(sources, "_get_json", return_value={}) as get:
            sources._ats_jobs("greenhouse", "../../v1/x?y=#z", "Acme")
        self.assertEqual(get.call_args[0][0], "https://boards-api.greenhouse.io/v1/boards/..%2F..%2Fv1%2Fx%3Fy%3D%23z/jobs")


class PublicLogs(unittest.TestCase):
    LINE = "Sent application: Planner → hr@fabrikam.example, call +91 98765 43210 or 9876543210, key 123456789:AAAAAAAAAABBBBBBBBBBCCCCCCCCCCDDDDD"

    def logged(self, github):
        import io
        import os
        from radar import privacy
        out, root, before = io.StringIO(), logging.getLogger(), logging.getLogger().handlers[:]
        env = {k: v for k, v in os.environ.items() if k != "GITHUB_ACTIONS"} | ({"GITHUB_ACTIONS": "true"} if github else {})
        root.handlers = [logging.StreamHandler(out)]
        try:
            with mock.patch.dict("os.environ", env, clear=True):
                privacy.setup()
                logging.getLogger("radar").warning("%s", self.LINE)
                try:
                    raise RuntimeError("550 no such user hr@fabrikam.example")
                except RuntimeError:
                    logging.getLogger("radar").exception("Failed")
        finally:
            root.handlers = before
        return out.getvalue()

    def test_nothing_personal_on_github(self):
        text = self.logged(True)
        for secret in ("fabrikam.example", "98765", "9876543210", "AAAAAAAAAA"):
            self.assertNotIn(secret, text)
        self.assertIn("Sent application: Planner → [email], call [phone] or [phone]", text)

    def test_the_private_log_keeps_the_details(self):
        self.assertIn(self.LINE, self.logged(False))

    def test_ordinary_numbers_stay(self):
        from radar import privacy
        with mock.patch.dict("os.environ", {"GITHUB_ACTIONS": "true"}):
            for line in ("Fetched 1204 → matched 33 → new 12", "since 2026-12-27T20:05:00Z", "scan 2026-12-27 done", "HTTP 429"):
                self.assertEqual(privacy.hide(line), line)

    def test_modes_that_print_mail_refuse_to_run_on_github(self):
        import os
        import pathlib
        import subprocess
        import sys
        root = pathlib.Path(__file__).resolve().parent.parent
        for mode in ("debug-gmail", "test-replies", "test-apply", "test-contacts"):
            r = subprocess.run([sys.executable, "main.py", "--mode", mode], cwd=root, capture_output=True, text=True, timeout=60,
                               env={"PATH": os.environ["PATH"], "GITHUB_ACTIONS": "true"})
            self.assertEqual(r.returncode, 1)
            self.assertIn("logs are public", r.stderr)


if __name__ == "__main__":
    unittest.main()
