"""The HR contact book: names, ready messages and what gets in. Invented people and numbers."""
import datetime as dt
import unittest
from unittest import mock

from radar import db, hr_book, mailer
from radar.availability import settings

from .sample import PROFILE
from .test_hr_numbers import row

NOW = dt.datetime(2026, 12, 28, 6, 10)
CFG = {"apply": {"rule": "my_fields", "min_monthly_inr": 25000, "include_unlisted_salary": True, "max_experience_years": 3}}
S = settings({})


class Names(unittest.TestCase):
    def test_beside_the_number(self):
        for text, want in [("Interested? Contact Person: Ms. Neha Example, 70000 12345", "Neha Example"), ("Share your CV. Contact: Asha Example, 70000 12345", "Asha Example"),
                           ("Regards, Ravi Kumar (HR) 70000 12345", "Ravi Kumar"), ("Call 70000 12345 (Meera) for details", "Meera"),
                           ("Interested candidates can call 70000 12345", ""), ("Contact Number 70000 12345", ""), ("WhatsApp Now: 70000 12345", ""), ("Pune, Maharashtra 70000 12345", ""),
                           ("HR Team - 70000 12345", "")]:
            self.assertEqual(hr_book.person({"description": text}, "70000 12345"), want, text)

    def test_in_the_address(self):
        for address, want in [("neha.sharma@fabrikam.co", "Neha Sharma"), ("hr.team@fabrikam.co", ""), ("careers@fabrikam.co", ""), ("neha.example@gmail.com", ""), ("jobs.pune@fabrikam.co", "")]:
            self.assertEqual(hr_book.person({"description": ""}, "", address), want, address)


class Texts(unittest.TestCase):
    def test_each_message_is_about_this_job_and_true(self):
        j = row("URGENT HIRING - BUSINESS ANALYST", [], matched_skills=["Excel", "Power BI", "SAP HANA", "Lean Six Sigma", "Data analysis"])
        first = hr_book.opener(j, PROFILE, S, "Neha Sharma")
        self.assertTrue(first.startswith("Hello Neha, I am Asha Example. I saw your opening for Business Analyst at Fabrikam Industries Pvt Ltd. Is it still open?"), first)
        self.assertIn("I have worked with Excel, Power BI and Lean Six Sigma.", first)
        self.assertNotIn("SAP", first)  # the job wants it, the CV doesn't show it
        self.assertIn("I can join within 15 days", first)
        again = hr_book.follow_up(j, PROFILE, S)
        self.assertTrue(again.startswith("Hello, this is Asha Example. I wrote to you about Business Analyst at Fabrikam Industries Pvt Ltd."), again)
        subject, body = hr_book.email(j, PROFILE, S, "Neha Sharma")
        self.assertEqual(subject, "Application for Business Analyst - Asha Example")
        self.assertIn("Dear Neha Sharma,", body)
        self.assertIn("I would like to apply for the Business Analyst position at Fabrikam Industries Pvt Ltd.", body)
        self.assertNotIn("..", first + again + body)

    def test_nothing_to_boast_about(self):
        self.assertEqual(hr_book.skills(row("Planner", [], matched_skills=["SAP HANA"]), PROFILE), "")
        self.assertEqual(hr_book.skills(row("Planner", []), PROFILE), "")


class Update(unittest.TestCase):
    def test_new_contacts_of_jobs_you_would_apply_to(self):
        jobs = [row("Business Analyst", ["70000 12345"], 80, emails=["hr@fabrikam-parts.co"]), row("Mechanical Engineer", [], 90, emails=["neha.sharma@parts.co"]),
                row("Sales Executive", ["70000 67891"], 95, emails=[]), row("MIS Executive", ["70000 23456"], 70, emails=[]), row("Quality Engineer", ["020 2712 3456"], 80, emails=[])]
        saved = []

        def rows(q):
            if not q.endswith("offset=0"):
                return []
            if q.startswith("hr_contacts"):
                return [{"contact_key": "917000023456"}]
            return [j for j in jobs if (j["phones"] if "phones=neq" in q else j["emails"])]
        with mock.patch.object(db, "rows", rows), mock.patch.object(db, "enabled", lambda: True), mock.patch.object(mailer, "_BLOCKED", set()), \
                mock.patch.object(db, "post", lambda path, body, prefer="": saved.append((path, body))):
            self.assertEqual(hr_book.update(NOW, CFG, PROFILE), 2)
        (path, found), = saved
        self.assertTrue(path.startswith("hr_contacts"))
        self.assertEqual([(r["contact_key"], r["phone"], r["email"], r["name"]) for r in found],
                         [("917000012345", "917000012345", "hr@fabrikam-parts.co", None), ("neha.sharma@parts.co", None, "neha.sharma@parts.co", "Neha Sharma")])
        self.assertTrue(found[0]["whatsapp_text"] and found[0]["followup_text"] and found[0]["email_text"])
        self.assertIsNone(found[1]["whatsapp_text"])
        self.assertEqual({len(r) for r in found}, {len(found[0])})  # the same columns in every row, as a bulk insert needs


if __name__ == "__main__":
    unittest.main()
