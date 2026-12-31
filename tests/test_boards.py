"""Other job boards and employers' own career sites. Invented postings; nothing is fetched."""
import datetime as dt
import json
import unittest
from unittest import mock

from radar import boards, careers, process, usage

FOUNDIT = {"meta": {"paging": {"total": 45}}, "data": [
    {"title": "Business Analyst", "companyName": "Fabrikam Consulting", "locations": [{"city": "Pune", "country": "India"}, {"country": "India"}], "minimumExperience": {"years": 1},
     "minimumSalary": {"absoluteValue": 400000}, "maximumSalary": {"absoluteValue": 700000}, "hideSalary": 0, "postedAt": 1798394990000, "jdUrl": "/job/business-analyst-fabrikam-1",
     "description": "<p>Map processes &amp; build <b>Excel</b> reports</p>", "showContactDetails": 1, "recruiterName": "Asha Example", "recruiterContactNumber": "7000012345"},
    {"title": "Business Analyst", "companyName": "PT Contoso", "locations": [{"country": "Indonesia"}], "jdUrl": "/job/x"},
    {"title": "MIS Executive", "companyName": "Northwind", "locations": [{"city": "Delhi", "country": "India"}], "hideSalary": 1, "jdUrl": "/job/mis-2", "recruiterContactNumber": "7000099999",
     "showContactDetails": 0}]}
APNA = """<a href="/job/hyderabad/business-analyst-1"><h2>Business Analyst</h2><span>Fabrikam Associates</span><span>Kukatpally, Hyderabad</span><span>₹45,000 - ₹55,000</span>
<span>Full Time</span><span>Min. 3 years</span></a><a href="/jobs?x=1">More</a>"""
INTERNSHALA = """<div class="individual_internship" data-href="/job/detail/mis-executive-1"><h3><a class="job-title-href" href="#">MIS Executive</a></h3><p class="company-name">Northwind</p>
<p class="locations"><a>Noida</a></p> ₹ 3,00,000 - 4,20,000 /year 0 year(s) MS-Excel</div>"""


class Boards(unittest.TestCase):
    def ask(self, name, answer, **kw):
        with mock.patch.object(boards, "get", lambda url, params=None, as_json=True: answer):
            return boards.BOARDS[name][1]("Business Analyst", 0, 3, 3)

    def test_foundit(self):
        rows, more = self.ask("foundit", FOUNDIT)
        self.assertTrue(more)
        self.assertEqual([j.title for j in rows], ["Business Analyst", "MIS Executive"])  # India only
        a, b = rows
        self.assertEqual((a.company, a.location, a.exp_months, a.posted, a.url), ("Fabrikam Consulting", "Pune", 12, "2026-12-27", "https://www.foundit.in/job/business-analyst-fabrikam-1"))
        self.assertEqual(a.salary, "INR 4.0L–7.0L / year")
        self.assertIn("Map processes & build Excel reports", a.description)
        self.assertEqual([process.mobile(p) for p in process.phones(a.description)], ["917000012345"])
        self.assertEqual((b.salary, process.phones(b.description)), ("", []))  # a number the recruiter keeps to himself is not shown

    def test_shine(self):
        today = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")  # older ones are left out
        rows, more = self.ask("shine", {"next": None, "results": [{"jJT": "Process Analyst", "jCName": "Northwind", "jLoc": ["Pune", "Mumbai"], "jSlug": "process-analyst/northwind/1",
                                                                   "jJD": "<p>Six Sigma</p>", "jPDate": f"{today}T10:00:00", "jExp": "2 to 5 Yrs"}]})
        self.assertFalse(more)
        self.assertEqual((rows[0].url, rows[0].location, rows[0].exp_months, rows[0].posted), ("https://www.shine.com/jobs/process-analyst/northwind/1", "Pune, Mumbai", 24, today))

    def test_apna_and_internshala(self):
        (a,), _ = self.ask("apna", APNA)
        self.assertEqual((a.title, a.company, a.location, a.salary, a.exp_months), ("Business Analyst", "Fabrikam Associates", "Kukatpally, Hyderabad", "INR 45,000 - 55,000 / month", 36))
        (b,), _ = self.ask("internshala", INTERNSHALA)
        self.assertEqual((b.title, b.company, b.location, b.salary, b.url), ("MIS Executive", "Northwind", "Noida", "INR 3.0L–4.2L / year", "https://internshala.com/job/detail/mis-executive-1"))

    def test_iimjobs(self):
        rows, _ = self.ask("iimjobs", {"data": [{"title": "Fabrikam Labs - Consultant - Operations", "min": 1, "max": 3, "jobDetailUrl": "https://www.iimjobs.com/j/x-1", "hideSal": 1,
                                                 "createdTimeMs": 32503680000000, "companyData": {"companyName": "Fabrikam Labs"}, "locations": [{"name": "Pune"}], "tags": [{"name": "Lean"}]},
                                                {"title": "Women only", "femaleCandidate": 1}]})
        self.assertEqual([(j.title, j.company, j.exp_months, j.description) for j in rows], [("Consultant - Operations", "Fabrikam Labs", 12, "Skills: Lean")])

    def test_a_board_that_refuses_is_left_alone(self):
        asked = []

        def search(term, page, days, years):
            asked.append(term)
            raise boards.Refused("HTTP 403")
        with mock.patch.dict(boards.BOARDS, {"foundit": ("Foundit", search, 3, 0, 2, False)}), mock.patch.object(usage, "hit"):
            self.assertEqual(boards.fetch({"searches": {"foundit": ["A", "B"]}, "slots": 1}, 0), [])
        self.assertEqual(asked, ["A"])

    def test_robots_txt_is_respected(self):
        page = mock.Mock(status_code=200, text="User-agent: *\nDisallow: /private/")
        with mock.patch.object(boards.requests, "get", lambda *a, **k: page), mock.patch.dict(boards._robots, {}, clear=True):
            self.assertTrue(boards.allowed("https://jobs.example.org/search?q=x"))
            self.assertFalse(boards.allowed("https://jobs.example.org/private/x"))
        with mock.patch.object(boards.requests, "get", side_effect=boards.requests.ConnectionError), mock.patch.dict(boards._robots, {}, clear=True):
            self.assertFalse(boards.allowed("https://jobs.example.org/search"))  # not known: not asked


class Careers(unittest.TestCase):
    def test_openings_in_india_with_text_for_new_ones(self):
        answers = {"https://boards-api.greenhouse.io/v1/boards/fabrikam/jobs": {"jobs": [
                       {"id": 1, "title": "Business Analyst", "location": {"name": "Bengaluru"}, "absolute_url": "https://x/1", "updated_at": "2999-12-20T00:00:00Z"},
                       {"id": 2, "title": "Operations Analyst", "location": {"name": "Pune, India"}, "absolute_url": "https://x/2"},
                       {"id": 3, "title": "Business Analyst", "location": {"name": "Berlin"}, "absolute_url": "https://x/3"},
                       {"id": 4, "title": "Sales Executive", "location": {"name": "Mumbai"}, "absolute_url": "https://x/4"},
                       {"id": 5, "title": "Business Analyst", "location": {"name": "Mumbai"}, "absolute_url": "https://x/5", "updated_at": "2020-01-01T00:00:00Z"}]},
                   "https://boards-api.greenhouse.io/v1/boards/fabrikam/jobs/1": {"content": "&lt;p&gt;Excel &amp;amp; reports&lt;/p&gt;"}}
        asked = []

        def get(url, **kw):
            asked.append(url)
            return answers[url]
        with mock.patch.object(careers, "employers", lambda: [("greenhouse", "fabrikam", "Fabrikam")]), mock.patch.object(careers, "_get", get), mock.patch.object(usage, "hit"):
            jobs = careers.fetch({"slots": 1}, 0, known=lambda keys: {k for k in keys if k == careers.Job("Operations Analyst", "Fabrikam").key})
        self.assertEqual([(j.title, j.location) for j in jobs], [("Business Analyst", "Bengaluru"), ("Operations Analyst", "Pune, India")])
        self.assertEqual(jobs[0].description, "Excel & reports")
        self.assertEqual(len(asked), 2)  # no text for the one saved already, nor for a job you don't want

    def test_the_list_of_employers(self):
        found = careers.employers()
        self.assertGreater(len(found), 600)
        self.assertEqual(len(found), len({(a, b) for a, b, _ in found}))
        self.assertTrue(all(name.strip() for _, _, name in found))
        json.loads(careers.FILE.read_text(encoding="utf-8"))

    def test_one_silent_employer_does_not_stop_the_others(self):
        def get(url, **kw):
            raise careers.requests.ConnectionError
        with mock.patch.object(careers, "employers", lambda: [("lever", "a", "A"), ("ashby", "b", "B")]), mock.patch.object(careers, "_get", get), mock.patch.object(usage, "hit"):
            self.assertEqual(careers.fetch({"slots": 1}, 0), [])


if __name__ == "__main__":
    unittest.main()
