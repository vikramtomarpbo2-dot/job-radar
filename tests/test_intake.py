"""Reading many sites at once, and scoring what has come in while the slow ones are still being read. Nothing is fetched."""
import threading
import time
import unittest
from unittest import mock

import pandas as pd

from radar import ai, boards, intake, sources, usage
from radar.models import Job

EVERYWHERE = {"title_include": ["analyst", "clerk"], "max_experience_years": 3}


def post(title, company="Fabrikam", **kw):
    return Job(title=title, company=company, location="Pune, India", country="India", url=f"https://jobs.example.org/{title}-{company}".replace(" ", "-"), source="Shine", origin="boards", **kw)


class Reading(unittest.TestCase):
    def test_the_fast_ones_do_not_wait_for_the_slow_one(self):
        go = threading.Event()

        def slow(emit):
            emit([post("Early Analyst")])
            go.wait(5)
            return [post("Late Analyst")]
        with mock.patch.object(intake, "PATIENCE", 0.05):
            parts = intake.read({"slow": [slow], "fast": [lambda emit: [post("Data Analyst")], lambda emit: [post("MIS Analyst")]]})
            seen = set()
            while len(seen) < 3:
                seen |= {j.title for j in next(parts)}
            self.assertEqual(seen, {"Early Analyst", "Data Analyst", "MIS Analyst"})
            go.set()
            self.assertEqual([j.title for part in parts for j in part], ["Late Analyst"])

    def test_a_source_that_breaks_costs_only_itself(self):
        def broken(emit):
            emit([post("Data Analyst")])
            raise ValueError("new page")
        told = []
        with self.assertLogs("radar", "ERROR"), mock.patch.object(intake, "PATIENCE", 0.05):
            got = [j.title for part in intake.read({"a": [broken], "b": [lambda emit: [post("MIS Analyst")]]}, lambda n, ex: told.append((n, type(ex).__name__))) for j in part]
        self.assertEqual(sorted(got), ["Data Analyst", "MIS Analyst"])
        self.assertEqual(told, [("a", "ValueError")])

    def test_nothing_to_read(self):
        self.assertEqual(list(intake.read({})), [])


@mock.patch.object(ai, "LANES", ("gemini",))
class Scoring(unittest.TestCase):
    def sieve(self, known=(), limit=500, **kw):
        self.asked = []

        def score(jobs, limit, budget_s):
            self.asked.append([j.title for j in jobs])
            for j in jobs[:limit]:
                j.ai_score = 60
            return len(jobs[:limit])
        return intake.Sieve(EVERYWHERE, lambda keys: {k for k in keys if k in known}, score, limit=limit, **kw)

    def test_new_jobs_once_and_full_batches(self):
        s = self.sieve(known={post("Data Analyst 0").key})
        s.add([post(f"Data Analyst {i}") for i in range(14)])
        self.assertEqual([len(x) for x in self.asked], [ai.BATCH])  # 13 are new; 3 wait for company
        s.add([post("Data Analyst 1", description="Long text with more in it, careers@fabrikam-consulting.com"), post("Data Analyst 20")])
        new = s.finish()
        self.assertEqual([len(x) for x in self.asked], [ai.BATCH, 4])
        self.assertEqual((s.fetched, len(new), s.scored), (16, 14, 14))
        one = next(j for j in new if j.title == "Data Analyst 1")
        self.assertEqual((one.emails, one.description), (["careers@fabrikam-consulting.com"], "Long text with more in it, careers@fabrikam-consulting.com"))

    def test_waits_until_every_model_has_a_batch(self):
        with mock.patch.object(ai, "LANES", ("gemini", "gemma", "gemma")):
            s = self.sieve()
            s.add([post(f"Data Analyst {i}") for i in range(25)])
            self.assertEqual(self.asked, [])
            s.add([post(f"MIS Analyst {i}") for i in range(10)])
            self.assertEqual([len(x) for x in self.asked], [3 * ai.BATCH])
            self.assertEqual(len(s.finish()), 35)
        self.assertEqual([len(x) for x in self.asked], [3 * ai.BATCH, 5])

    def test_your_fields_first_and_odd_titles_last(self):
        s = self.sieve(limit=12)
        s.add([post(f"Records Clerk {i}") for i in range(10)])  # not one of your fields by its title
        s.add([post(f"Business Analyst {i}") for i in range(11)])
        new = s.finish()
        order = [t for part in self.asked for t in part]
        self.assertTrue(all(t.startswith("Business Analyst") for t in order[:11]))
        self.assertEqual(len(order), 12)
        self.assertEqual(sum(j.title.startswith("Records") for j in new), 1)  # the nine the AI had no time for are left out

    def test_no_more_questions_once_no_ai_answers(self):
        asked = []
        s = intake.Sieve(EVERYWHERE, lambda keys: set(), lambda jobs, limit, budget_s: asked.append(len(jobs)) or 0)
        for part in range(4):
            s.add([post(f"Data Analyst {part}{n}") for n in range(ai.BATCH)])
        self.assertEqual(asked, [ai.BATCH] * 2)
        self.assertEqual(len(s.finish()), 4 * ai.BATCH)  # kept, so the next scans can score them

    def test_without_ai_everything_new_is_kept(self):
        s = intake.Sieve(EVERYWHERE, lambda keys: set())
        s.add([post("Records Clerk"), post("Data Analyst")])
        self.assertEqual(len(s.finish()), 2)


class Sites(unittest.TestCase):
    def run_it(self, answer, searches, **kw):
        import jobspy
        cfg = {"slots": 1, "searches": [{"term": t, "sites": list(sites), "location": {"name": "Pune, India", "country": "india", "label": "India"}} for t, sites in searches]}
        with mock.patch.object(jobspy, "scrape_jobs", answer), mock.patch.object(usage, "hit"), mock.patch.object(sources._Site, "BREAK", 0), \
                mock.patch.dict(sources._sites, clear=True):
            return sources.fetch_jobspy(cfg, 0, **kw)

    @staticmethod
    def frame(rows, **errors):
        df = pd.DataFrame(rows)
        df.attrs = {"errors": errors}
        return df

    def test_a_site_that_refuses_is_left_alone_and_the_others_go_on(self):
        asked = []

        def answer(site_name, search_term, **_):
            asked.append(site_name[0])
            if site_name[0] == "linkedin":  # gives a page, then says no
                return self.frame([{"title": f"{search_term} L", "job_url": "https://l.example/" + search_term}], linkedin="response status code 429 (blocked: use a proxy)")
            return self.frame([{"title": search_term, "job_url": "https://i.example/" + search_term, "company": float("nan"), "min_amount": float("nan")}])
        with mock.patch.dict(sources._Site.ENOUGH, {"linkedin": 3}), self.assertLogs("radar", "INFO") as said:
            jobs = self.run_it(answer, [(f"Analyst {i}", ("indeed", "linkedin")) for i in range(9)])
        self.assertEqual((asked.count("indeed"), asked.count("linkedin")), (9, 3))
        self.assertEqual(len(jobs), 12)  # what LinkedIn gave before it refused counts
        self.assertEqual({j.company for j in jobs}, {""})
        self.assertTrue(any("LinkedIn says no" in x for x in said.output))
        self.assertIn("not asked: LinkedIn 6", said.output[-1])

    def test_only_so_many_at_a_time(self):
        lock, now, most = threading.Lock(), {}, {}

        def answer(site_name, **_):
            s = site_name[0]
            with lock:
                now[s] = now.get(s, 0) + 1
                most[s] = max(most.get(s, 0), now[s])
            time.sleep(.01)
            with lock:
                now[s] -= 1
            return self.frame([])
        self.run_it(answer, [(f"A{i}", ("indeed", "naukri", "linkedin")) for i in range(20)])
        for site, n in most.items():
            self.assertLessEqual(n, sources._Site.AT_ONCE[site])

    def test_no_new_search_after_the_time_is_up(self):
        got = []
        jobs = self.run_it(lambda **_: self.frame([{"title": "A", "job_url": "https://x"}]), [("A", ("indeed",))], until=time.monotonic() - 1, emit=got.append)
        self.assertEqual((jobs, got), ([], []))
        self.run_it(lambda **_: self.frame([{"title": "A", "job_url": "https://x"}]), [("A", ("indeed",))], emit=got.append)
        self.assertEqual([j.title for part in got for j in part], ["A"])

    def test_a_big_board_that_shows_nothing_is_asked_again(self):
        answers = iter([[], [], [post("Data Analyst")], [], [], []])
        with mock.patch.dict(boards.BOARDS, {"shine": ("Shine", lambda *a: (next(answers), False), 15, 0, 2, False)}, clear=True), mock.patch.object(usage, "hit"), \
                mock.patch.object(boards, "AGAIN", 0):
            cfg = {"searches": {"shine": ["Data Analyst", "MIS Executive"]}, "slots": 1}
            self.assertEqual(len(boards.fetch(cfg, 0)), 1)
            answers = iter([[]] * 6)
            self.assertEqual(boards.fetch(cfg, 0), [])  # three times, not for ever
            self.assertEqual(list(answers), [])

    def test_boards_hand_over_early_and_read_what_matters_most(self):
        def search(term, page, days, years):
            return [post(f"{term} {i}") for i in range(3)], False
        read, parts = [], []
        with mock.patch.dict(boards.BOARDS, {"apna": ("Apna", search, 2, 0, 3, True)}, clear=True), mock.patch.object(usage, "hit"), mock.patch.object(boards, "DETAILS", 2), \
                mock.patch.object(boards, "posting_text", lambda url: read.append(url) or "Text"):
            boards.fetch({"searches": {"apna": ["Mechanical Engineer", "Business Analyst"]}, "slots": 1}, 0, None, None, parts.append)
        self.assertEqual(len(read), 2)
        self.assertTrue(all("Business-Analyst" in u for u in read))
        self.assertEqual([len(p) for p in parts], [4, 2])


if __name__ == "__main__":
    unittest.main()
