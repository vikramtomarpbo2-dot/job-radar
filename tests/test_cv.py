import json
import unittest
from unittest import mock

from radar import ai, availability, cv

from .sample import PROFILE, job

GOOD = {
    "headline": "Production planning and data analysis", "summary": "Mechanical engineer who builds Excel and Power BI dashboards for plants and runs Lean Six Sigma workshops.",
    "skills": ["Excel", "Power BI", "PowerPoint", "Lean Six Sigma", "Kaizen", "Data analysis", "SAP MM", "Welding inspection"],
    "experience": [
        {"role": "Senior Plant Manager", "company": "Northwind Consulting", "period": "2019 – Present",
         "bullets": ["Built Excel and Power BI dashboards for 3 plants, cutting reporting time by 40%.", "Ran Kaizen workshops for 25 staff.",
                     "Implemented SAP MM for 12 plants.", "Prepared PowerPoint reviews for plant management."]},
        {"role": "Engineer", "company": "Imaginary Steel", "period": "2020 – 2022", "bullets": ["Led a team of 50."]}],
    "projects": [{"name": "Inventory dashboard", "bullets": ["Excel dashboard for a steel yard."]}],
    "education": [{"degree": "B.Tech Mechanical Engineering", "school": "Example Institute of Technology", "year": "2024"}],
    "certifications": ["Lean Six Sigma Green Belt", "PMP"],
}


class Cv(unittest.TestCase):
    def test_only_what_the_real_cv_says(self):
        c = cv.check(json.loads(json.dumps(GOOD)), PROFILE)
        self.assertNotIn("SAP MM", c["skills"])
        self.assertNotIn("Welding inspection", c["skills"])
        self.assertEqual([e["company"] for e in c["experience"]], ["Northwind Consulting", "Contoso Motors"])  # no invented employer, no gap
        self.assertEqual(c["experience"][0]["role"], "Business Consultant")
        self.assertEqual(c["experience"][0]["period"], "Jun 2024 – Present")
        self.assertFalse(any("SAP" in b for b in c["experience"][0]["bullets"]))
        self.assertEqual(c["certifications"], ["Lean Six Sigma Green Belt"])

    def test_too_little_left_means_the_uploaded_cv(self):
        self.assertIsNone(cv.check({"skills": ["SAP"], "experience": [], "education": []}, PROFILE))

    def test_one_page_pdf(self):
        big = json.loads(json.dumps(GOOD))
        big["experience"][0]["bullets"] = ["Built Excel and Power BI dashboards for 3 plants, cutting reporting time by 40% " * 3] * 5
        for d in (GOOD, big):
            pdf = cv.tailored_pdf(cv.check(json.loads(json.dumps(d)), PROFILE))
            self.assertTrue(pdf and pdf.startswith(b"%PDF"))
            self.assertEqual(pdf.count(b"/Type /Page\n"), 1)

    def test_email(self):
        answer = {"subject": "Application for Production Engineer", "cv": GOOD,
                  "body": "Dear Sir,\n\nI build Excel dashboards for 3 plants. I have 9 years of SAP experience.\n\nI ran Kaizen workshops for 25 staff.\n\nBest regards,\nAsha"}
        with mock.patch.object(ai, "_generate", return_value=json.dumps(answer)):
            d = cv.write(job("Production Engineer"), PROFILE, {})
        self.assertIn("Dear Hiring Team,", d["body"])
        self.assertNotIn("9 years", d["body"])
        self.assertNotIn("Dear Sir", d["body"])
        self.assertIn("currently working in Oman and can join within 15 days", d["body"])
        self.assertIn("10:30 AM to 7:00 PM India time", d["body"])
        self.assertTrue(d["cv"])

    def test_nothing_about_tools_that_apply(self):
        c = json.loads(json.dumps(GOOD))
        c["summary"] = "Mechanical engineer who built an AI job-search platform that applies to jobs, with Excel dashboards for plants."
        c["projects"] = [{"name": "Inventory dashboard job search", "bullets": ["Auto-applies to matching jobs.", "Excel dashboard for a steel yard."]},
                         {"name": "Inventory dashboard", "bullets": ["Fills application forms: autofill for any job application."]}]
        source = dict(PROFILE, cv_text=PROFILE["cv_text"] + "\nInventory dashboard job search: applies to matching jobs, autofill for application forms")
        out = cv.check(c, source)
        self.assertEqual(out["projects"], [{"name": "Inventory dashboard", "bullets": ["Excel dashboard for a steel yard."]}])
        self.assertEqual(out["summary"], PROFILE["summary"])

    def test_subject(self):
        self.assertEqual(cv.subject_line("Application for Quality Engineer (QA) Asha Example", "Asha Example"), "Application for Quality Engineer (QA) - Asha Example")
        self.assertEqual(cv.subject_line("Application for Quality Engineer – Asha Example.", "Asha Example"), "Application for Quality Engineer - Asha Example")
        self.assertEqual(cv.subject_line("QE-2026 application", "Asha Example"), "QE-2026 application")

    def test_a_job_where_you_are(self):
        self.assertNotIn("online", cv.closing(job("Engineer", country="Oman"), PROFILE, availability.settings({})))


if __name__ == "__main__":
    unittest.main()
