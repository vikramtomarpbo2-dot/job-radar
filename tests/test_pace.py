import datetime as dt
import threading
import time
import unittest
from unittest import mock

from radar import ai, db, mailer, models, pace, usage

from .sample import PROFILE, job


class Pace(unittest.TestCase):
    def test_every_hours_searches_run_once(self):
        ran = [h for h in range(24) if not pace.resting("quick", h)]
        self.assertEqual(len(ran), 19)
        done = [x for h in ran for x in pace.hours_of(h)]
        self.assertEqual(sorted(done), list(range(24)))  # nothing is lost, nothing runs twice
        self.assertEqual(pace.hours_of(22), [20, 21, 22])
        self.assertEqual(pace.hours_of(1), [23, 0, 1])  # over midnight
        self.assertEqual(pace.hours_of(10), [10])
        for every in (2, 3):  # fewer scans when hours are short: the same searches
            ran = [h for h in range(24) if pace.runs(h, every)]
            self.assertLess(len(ran), 19)
            self.assertEqual(sorted(x for h in ran for x in pace.hours_of(h, every)), list(range(24)))

    def test_the_big_scans_never_rest(self):
        for hour in (1, 4, 7, 10, 13, 16, 19, 22):  # "regular" and "morning" on AWS (infra/aws/scan_trigger/handler.py)
            self.assertNotIn(hour, pace.NIGHT_OFF)
        self.assertFalse(pace.resting("full", 21))  # "Scan now" at night
        self.assertTrue(pace.resting("quick", 21))

    def test_hours_used(self):
        rows = [{"calls": 19, "amount": 200}, {"calls": 19, "amount": 219}]
        with mock.patch.object(db, "rows", return_value=rows):
            spent = pace.used(dt.datetime(2027, 1, 3, 6))
        self.assertAlmostEqual(spent, (419 + 4 * 38) / 60 * .5 + 2 * pace.VISITS, places=1)
        with mock.patch.object(db, "rows", side_effect=RuntimeError("down")):
            self.assertIsNone(pace.used(dt.datetime(2027, 1, 3, 6)))

    def test_fewer_scans_when_the_month_would_run_dry(self):
        mid = dt.datetime(2027, 1, 16)  # half of the month: 46 to 48 hours are fine
        self.assertEqual([pace.thin_out(mid, x, 100) for x in (None, 20, 48, 55, 62)], [1, 1, 1, 2, 3])
        self.assertEqual(pace.thin_out(mid, 120, pace.limit({"scale": {"aws_plan": "pro"}})), 1)
        self.assertEqual(pace.limit({}), 100)
        self.assertEqual(pace.thin_out(dt.datetime(2027, 1, 1, 2), 1.5, 100), 1)  # the first hours of a month


class SideBySide(unittest.TestCase):
    def test_scores_go_to_the_right_jobs(self):
        jobs = [job(f"Job {i}", score=None) for i in range(47)]
        lock, now, most = threading.Lock(), [0], [0]

        def answer(batch, *_, **__):
            with lock:
                now[0] += 1
                most[0] = max(most[0], now[0])
            time.sleep(.02)
            with lock:
                now[0] -= 1
            return [{"i": i, "score": int(j.title.split()[1])} for i, j in enumerate(batch)]
        with mock.patch.object(ai, "_score_batch", side_effect=answer), mock.patch.object(ai.time, "sleep"):
            self.assertEqual(ai.score(jobs, PROFILE, limit=45), 45)
        self.assertEqual([j.ai_score for j in jobs], list(range(45)) + [None, None])
        self.assertLessEqual(most[0], len(ai.LANES))

    def test_a_batch_gets_another_turn_when_everybody_is_busy(self):
        jobs, said = [job(f"Job {i}", score=None) for i in range(20)], []

        def answer(batch, *_, **__):
            said.append(batch[0].title)
            if len(said) <= 3:
                raise ai.Busy("this minute is full")
            return [{"i": i, "score": 60} for i in range(len(batch))]
        with mock.patch.object(ai, "_score_batch", side_effect=answer), mock.patch.object(ai.time, "sleep"):
            self.assertEqual(ai.score(jobs, PROFILE), 20)
        with mock.patch.object(ai, "_score_batch", side_effect=ai.Busy("full")) as ask, mock.patch.object(ai.time, "sleep"):
            self.assertEqual(ai.score(jobs, PROFILE), 0)
        self.assertLessEqual(ask.call_count, 1 + 3 * 2 + 2)  # three turns each, and once more for both together

    def test_gemini_scores_what_is_outside_your_fields_twenty_at_a_time(self):
        jobs, asked = [job(f"Job {i}", score=None) for i in range(40)], []

        def answer(batch, _, first, only=False):
            asked.append((first, len(batch), only))
            if len(batch) > ai.BATCH and batch[0].title == "Job 0":
                raise RuntimeError("no answer to so many")
            return [{"i": i, "score": int(j.title.split()[1])} for i, j in enumerate(batch)]
        with mock.patch.object(ai, "_score_batch", side_effect=answer), mock.patch.object(ai.time, "sleep"), mock.patch.object(ai, "LANES", ("gemini",)):
            self.assertEqual(ai.score(jobs, PROFILE), 40)
        self.assertEqual([j.ai_score for j in jobs], list(range(40)))
        self.assertEqual(asked, [("gemini", 20, True), ("gemini", 10, False), ("gemini", 10, False), ("gemini", 20, True)])
        asked.clear()
        jobs = [job(f"Business Analyst {i}", score=None) for i in range(20)] + [job(f"Dentist {i}", score=None) for i in range(20)]
        with mock.patch.object(ai, "_score_batch", side_effect=lambda b, _, f, only=False: asked.append(len(b)) or [{"i": 0, "score": 1}]), \
                mock.patch.object(ai.time, "sleep"), mock.patch.object(ai, "LANES", ("gemini",)):
            ai.score(jobs, PROFILE)
        self.assertEqual(asked, [10, 10, 20])

    def test_stops_when_no_ai_answers(self):
        jobs = [job(f"Job {i}", score=None) for i in range(200)]
        with mock.patch.object(ai, "_score_batch", side_effect=RuntimeError("limit")) as ask, mock.patch.object(ai, "enabled", return_value=True), \
                self.assertLogs("radar", "ERROR"):
            self.assertEqual(ai.score(jobs, PROFILE), 0)
        self.assertLessEqual(ask.call_count, len(ai.LANES) + 1)

    def test_applications_in_order(self):
        picks = [(job(f"J{i}"), f"hr{i}@fabrikam.example") for i in range(6)]

        def write(j, *_):
            if j.title == "J2":
                raise ValueError("empty draft")
            return j.title, "body", None
        with mock.patch.object(mailer, "draft", side_effect=write), mock.patch.object(ai, "enabled", lambda: True), mock.patch.object(db, "rows", lambda q: []):
            out = list(mailer._drafts(picks, PROFILE, {}))
        self.assertEqual([p[1] for p, _ in out], [a for _, a in picks])
        self.assertEqual([made[0] for _, made in out], ["J0", "J1", "Application for J2 - Asha Example", "J3", "J4", "J5"])  # J2: from the CV's own lines
        with mock.patch.object(mailer, "draft", side_effect=RuntimeError("no AI")) as ask, mock.patch.object(ai, "enabled", lambda: True):
            out = list(mailer._drafts(picks, PROFILE, {}))
        self.assertLess(ask.call_count, 6)
        self.assertIsNone(out[-1][1])

    def test_counters_lose_nothing(self):
        usage._counts.pop("pace_test", None)
        ts = [threading.Thread(target=lambda: [usage.hit("pace_test", 2) for _ in range(2000)]) for _ in range(4)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        c = usage._counts.pop("pace_test")
        self.assertEqual((c["calls"], c["results"]), (8000, 16000))


class Weak(unittest.TestCase):
    def test_out_of_sight_but_remembered(self):
        j = models.Job(title="Playgroup Assistant", company="X", description="a" * 5000, url="https://x.example", source="Indeed")
        j.ai_score = 10
        row = j.to_row()
        self.assertEqual((row["status"], len(row["description"])), ("hidden", 300))
        j.ai_score = 60
        self.assertEqual((j.to_row()["status"], len(j.to_row()["description"])), ("new", 5000))
        j.ai_score = None  # not read yet
        self.assertEqual(j.to_row()["status"], "new")


if __name__ == "__main__":
    unittest.main()
