"""The scan as a whole: what happens without the database, and what an hourly scan writes on Telegram. Nothing real is asked."""
import datetime as dt
import os
import unittest
from unittest import mock

import main
from radar import db, telegram, wati

from .sample import job


class NoDatabase(unittest.TestCase):
    def test_no_scan_and_you_hear_about_it(self):
        for hour, told in ((4, 1), (5, 0), (10, 1), (21, 0)):  # 8 AM, 2 PM and 8 PM in Oman
            said, chat = [], []
            with mock.patch.object(db, "get_settings", side_effect=RuntimeError("Amplify error 503: paused")), mock.patch.object(main.time, "sleep"), \
                    mock.patch.object(telegram, "send", lambda m, **k: said.extend(m)), mock.patch.object(wati, "enabled", lambda: True), \
                    mock.patch.object(wati, "send", lambda t: (chat.append(t) or True, "sent")), self.assertRaises(SystemExit) as stop:
                main.settings_and_profile(dt.datetime(2027, 1, 20, hour, 5), "run")
            self.assertIn("No database, no scan", str(stop.exception))
            self.assertEqual((len(said), len(chat)), (told, told), hour)
            self.assertTrue(all("Pro plan" in x for x in said + chat))

    def test_a_short_silence_is_waited_out(self):
        with mock.patch.object(db, "get_settings", side_effect=[RuntimeError("waking up"), {"config": {}}]), mock.patch.object(db, "get_profile", return_value={"id": 1}), \
                mock.patch.object(main.time, "sleep"):
            self.assertEqual(main.settings_and_profile(dt.datetime(2027, 1, 20, 4, 5), "run"), ({"config": {}}, {"id": 1}))


class Hourly(unittest.TestCase):
    def test_one_message_with_the_best(self):
        jobs = [job(f"Business Analyst <{i}>", score=90 - i, uid=f"u{i}") for i in range(9)]
        with mock.patch.dict(os.environ, {"APP_URL": "https://app.test"}):
            text = telegram.brief(jobs, 40, {"Alerts": 40}, "28 Dec 2026, 10:05 AM")
        self.assertIn("40 new jobs", text)
        self.assertEqual(text.count("/jobs/u"), telegram.BRIEF_JOBS)
        self.assertIn("Business Analyst &lt;0&gt;", text)


if __name__ == "__main__":
    unittest.main()
