import datetime as dt
import importlib.util
import io
import json
import unittest
from unittest import mock

from radar import ai, cv, cv_versions, db, keywords, mailer

from .sample import PROFILE, job

NOW = dt.datetime(2026, 12, 28, 4, 5)  # like main.py: UTC without a zone
POSTING = ("Business Analyst\nPrepare dashboards in Power BI and advanced Excel, gather requirements from stakeholders, write SQL queries, "
           "map processes and run Kaizen events. Excel is a must.")


class Ats(unittest.TestCase):
    def test_what_a_posting_asks_for(self):
        ask = keywords.wanted(POSTING)
        for x in ("Dashboards", "Power BI", "Excel", "SQL", "Stakeholder management", "Process mapping", "Kaizen"):
            self.assertIn(x, ask)
        self.assertNotIn("Reporting", keywords.wanted("MIS reporting and reports"))  # "MIS reporting" says it
        self.assertEqual(keywords.wanted("We are a friendly company."), [])

    def test_the_most_asked_words_of_many_postings(self):
        most = dict(keywords.most_asked([POSTING, "Business Analyst with SQL and Jira", "Analyst: SQL"]))
        self.assertEqual(most["SQL"], 100)
        self.assertEqual(most["Jira"], 33)

    def test_only_what_your_cv_shows_is_added(self):
        c = cv.check({"skills": ["PowerPoint"], "experience": [], "education": []}, PROFILE, "")
        ask = keywords.wanted(POSTING)
        out = cv.for_posting(dict(c, skills=["PowerPoint"], summary="", headline=""), PROFILE, ask)
        self.assertFalse(any("SQL" in s for s in out["skills"]))
        self.assertIn("SQL", out["ats"]["missing"])
        self.assertIn("Kaizen", out["ats"]["have"])
        self.assertEqual(out["ats"]["score"], round(100 * len(out["ats"]["have"]) / len(ask)))
        full = keywords.strengthen({"skills": [f"Skill {i}" for i in range(16)]}, "Power BI, Kaizen", ["Power BI", "Kaizen", "SQL"])
        self.assertEqual(len(full["skills"]), 16)  # room is made, the list doesn't grow
        self.assertEqual(full["skills"][-2:], ["Power BI", "Kaizen"])


class Versions(unittest.TestCase):
    def test_which_version_suits_a_title(self):
        for title, key in (("Senior Business Analyst - Operations", "analyst"), ("Operations Executive - Freshers", "operations"), ("Management Trainee", "trainee"),
                           ("Management Consultant", "consultant"), ("MIS Executive", "data"), ("Project Coordinator", "project"), ("Production Engineer", "production"),
                           ("Continuous Improvement Engineer", "operations"), ("Office Assistant (any graduate)", "trainee")):
            self.assertEqual(cv_versions.kind_of(title), key, title)
        self.assertEqual(set(cv_versions.USUAL), set(cv_versions.NAMES))
        for terms in cv_versions.USUAL.values():
            self.assertFalse([t for t in terms if t not in keywords._RX])

    def test_without_the_ai_your_own_lines_in_the_right_order(self):
        c = cv.from_your_lines(PROFILE, "Business Analyst", ["Kaizen", "Dashboards", "SQL"])
        self.assertIn("Kaizen", c["experience"][0]["bullets"][0] + c["experience"][0]["bullets"][1])
        for line in c["experience"][0]["bullets"]:
            self.assertIn(line, PROFILE["cv_text"])
        self.assertEqual(c["ats"]["missing"], ["SQL"])

    def _update(self, have, answer):
        saved = []
        rows = lambda q: have if q.startswith("cv_versions") else []  # noqa: E731
        with mock.patch.object(db, "rows", side_effect=rows), mock.patch.object(db, "post", side_effect=lambda p, r, *a, **k: saved.append(r)), \
                mock.patch.object(ai, "_generate", side_effect=answer):
            cv_versions.update(NOW, {"apply": {}}, PROFILE)
        return saved

    def test_two_a_scan_until_all_are_there(self):
        def limit(*a, **k):
            raise RuntimeError("AI limit")
        saved = self._update([], limit)
        self.assertEqual([r["role"] for r in saved], list(cv_versions.NAMES)[:2])
        self.assertEqual({r["made_by"] for r in saved}, {"own lines"})
        self.assertTrue(all(cv.tailored_pdf(r["cv"]).startswith(b"%PDF") for r in saved))
        good = json.dumps({"cv": {"headline": "Data analysis and process improvement", "summary": "Builds Excel and Power BI dashboards for plants.", "skills": ["Excel", "Power BI", "SAP"],
                                  "experience": [{"company": "Northwind Consulting", "bullets": ["Ran Kaizen workshops for 25 staff."]}]}})
        saved = self._update([], lambda *a, **k: good)
        self.assertEqual(saved[0]["made_by"], "ai")
        self.assertNotIn("SAP", saved[0]["cv"]["skills"])
        fresh = [{"role": k, "cv_hash": cv_versions._hash(PROFILE), "made_by": "ai", "updated_at": "2026-12-27T00:00:00+00:00"} for k in cv_versions.NAMES]
        self.assertEqual(self._update(fresh, limit), [])  # nothing to do
        fresh[3]["cv_hash"] = "older"
        self.assertEqual([r["role"] for r in self._update(fresh, limit)], [fresh[3]["role"]])  # your CV changed

    def test_goes_with_an_application_when_no_cv_could_be_written(self):
        version = {"cv": dict(cv.from_your_lines(PROFILE, "Business Analyst", []), headline="From the version"), "cv_hash": cv_versions._hash(PROFILE)}
        j = vars(job("Business Analyst", POSTING))
        rows = lambda q: [version] if q.startswith("cv_versions?role=eq.analyst") else [j] if q.startswith("jobs?") else []  # noqa: E731
        with mock.patch.object(db, "rows", side_effect=rows), mock.patch.object(ai, "_generate", side_effect=RuntimeError("AI limit")):
            c = mailer._late_cv("x", PROFILE, {})
        self.assertEqual(c["headline"], "From the version")
        self.assertIn("SQL", c["ats"]["missing"])

    @unittest.skipUnless(importlib.util.find_spec("pypdf"), "pypdf reads the PDF back")
    def test_the_pdf_reads_back_like_a_tracking_system_reads_it(self):
        from pypdf import PdfReader
        c = cv.from_your_lines(PROFILE, "Business Analyst", keywords.wanted(POSTING))
        text = PdfReader(io.BytesIO(cv.tailored_pdf(c))).pages[0].extract_text()
        order = [text.index(x) for x in (PROFILE["full_name"], "Professional Summary", "Skills", "Work Experience", "Education")]
        self.assertEqual(order, sorted(order))
        flat = " ".join(text.split())
        for x in [*c["skills"], PROFILE["email"], c["experience"][0]["company"], c["experience"][0]["period"], *c["experience"][0]["bullets"]]:
            self.assertIn(x, flat)


if __name__ == "__main__":
    unittest.main()
