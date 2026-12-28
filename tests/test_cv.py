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

    def test_no_title_you_have_not_held(self):
        for head, ok in (("MIS Analyst with Excel and KPI reporting", False), ("Business Consultant for manufacturing plants", True), ("Data analysis and process improvement", True)):
            c = cv.check(dict(json.loads(json.dumps(GOOD)), headline=head), PROFILE)
            self.assertEqual(c["headline"], head if ok else PROFILE["headline"])

    def test_a_line_that_says_more_than_the_cv(self):
        lines = cv._lines(PROFILE["cv_text"])
        same = "Tracked daily production and scrap in Excel."
        self.assertEqual(cv.as_written("Tracked daily production and scrap", lines), "Tracked daily production and scrap")
        self.assertEqual(cv.as_written("Tracked daily production and scrap in Excel, reducing downtime", lines), same)
        self.assertEqual(cv.as_written("Tracked production and scrap via APIs with real-time cloud sensors", lines), same)
        self.assertIsNone(cv.as_written("Negotiated supplier contracts for castings", lines))
        self.assertTrue(cv.results_true("I cut reporting time by 40%.", lines))
        self.assertFalse(cv.results_true("I improved OEE and reduced downtime.", lines))

    def test_lines_stay_with_their_employer(self):
        c = json.loads(json.dumps(GOOD))
        c["experience"] = [{"company": "Contoso Motors", "bullets": ["Built Excel and Power BI dashboards for 3 plants."]}, c["experience"][0]]
        out = cv.check(c, PROFILE)
        self.assertEqual(out["experience"][1]["bullets"], ["Tracked daily production and scrap in Excel."])
        self.assertGreaterEqual(len(out["experience"][0]["bullets"]), 4)

    def test_role_names(self):
        for title, role in (("URGENT HIRING – QUALITY ENGINEER", "Quality Engineer"), ("GET (Graduate Engineer Trainee)", "Graduate Engineer Trainee"),
                            ("Job Description – Business Analyst (AI & Automation)", "Business Analyst (AI & Automation)"), ("Operations Executive 177992", "Operations Executive"),
                            ("Walk-In || MIS Executive (Pune)", "MIS Executive"), ("Quality Engineer- Manufacturing", "Quality Engineer"),
                            ("Production Engineer · hiring post", "Production Engineer")):
            self.assertEqual(cv.role_name({"title": title}), role)

    def test_what_the_ai_left_out_comes_from_the_real_cv(self):
        c = cv.check({"skills": ["SAP"], "experience": [], "education": []}, PROFILE, "Kaizen and material flow")
        self.assertEqual(c["skills"][0], "Kaizen")  # the job asks for it
        self.assertNotIn("SAP", c["skills"])
        self.assertGreaterEqual(len(c["skills"]), 5)
        self.assertEqual(c["education"], [{"degree": "B.Tech, Mechanical Engineering", "school": "", "year": "2024"}])
        self.assertEqual(len(c["experience"][0]["bullets"]), 4)
        self.assertTrue(cv.tailored_pdf(c).startswith(b"%PDF"))
        self.assertIsNone(cv.check({}, {"cv_text": "scan", "full_name": "A"}))  # nothing to go by: the uploaded CV goes
        self.assertEqual(cv._own_skills("KEY SKILLS\nTools: MS Excel, AutoCAD (2D, 3D)\nLean: 5S, Kaizen\n\nEXPERIENCE\nX, Y"), ["MS Excel", "AutoCAD (2D, 3D)", "5S", "Kaizen"])

    def test_one_page_pdf(self):
        c = cv.check(json.loads(json.dumps(GOOD)), PROFILE)
        big = json.loads(json.dumps(c))
        big["experience"][0]["bullets"] = [f"{i} Built Excel and Power BI dashboards for the plants and " + "ran workshops there, " * 14 for i in range(9)]
        big["experience"][1]["bullets"] = big["experience"][0]["bullets"][:6]
        for d in (c, big):
            pdf = cv.tailored_pdf(d)
            self.assertTrue(pdf and pdf.startswith(b"%PDF"))
            self.assertEqual(pdf.count(b"/Type /Page\n"), 1)

    def test_email(self):
        answer = {"subject": "Application for Production Engineer", "cv": GOOD,
                  "body": "Dear Sir,\n\nI build Excel dashboards for 3 plants. I have 9 years of SAP experience.\n\nI ran Kaizen workshops for 25 staff.\n\nBest regards,\nAsha"}
        with mock.patch.object(ai, "_generate", return_value=json.dumps(answer)):
            d = cv.write(job("Production Engineer"), PROFILE, {})
        self.assertIn("Dear Hiring Team,\n\nI would like to apply for the Production Engineer position at Fabrikam Industries. "
                      "I work as a Business Consultant at Northwind Consulting, and have 2+ years of work experience and a B.Tech in Mechanical Engineering.\n\nI build", d["body"])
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

    def test_lines_that_give_the_tool_away(self):
        for line in ("Generates an AI-tailored one-page CV per job; tracks every application from found to interview.", "Auto-applies to top matches with a daily cap.",
                     "Drafts cover letters and emails.", "Autofills any job application form."):
            self.assertTrue(cv.SENT_BY_TOOL.search(line), line)
        for line in ("Track and report production data in daily and monthly MIS.", "Led 5S implementation on site.", "Built an own WBS tracker app to plan and track project work packages."):
            self.assertFalse(cv.SENT_BY_TOOL.search(line), line)
        c = cv.check(json.loads(json.dumps(GOOD)), PROFILE)
        with mock.patch.object(cv, "render", lambda d: d):
            out = cv.tailored_pdf(dict(c, projects=[{"name": "App", "bullets": ["Auto-applies to jobs."]}, {"name": "Dashboard", "bullets": ["Excel dashboard."]}]))
        self.assertEqual([p["name"] for p in out["projects"]], ["Dashboard"])

    def test_subject(self):
        self.assertEqual(cv.subject_line("Application for Quality Engineer (QA) Asha Example", "Asha Example"), "Application for Quality Engineer (QA) - Asha Example")
        self.assertEqual(cv.subject_line("Application for Quality Engineer – Asha Example.", "Asha Example"), "Application for Quality Engineer - Asha Example")
        self.assertEqual(cv.subject_line("QE-2026 application", "Asha Example"), "QE-2026 application")
        self.assertEqual(cv.subject_line("Application for Quality Engineer - [Candidate Name]", "Asha Example"), "Application for Quality Engineer - Asha Example")

    def test_the_email_says_each_thing_once(self):
        s = availability.settings({})
        body = ("I am applying for this role. I work as a Business Consultant with a B.Tech in Mechanical Engineering. I built Excel dashboards for 3 plants, "
                "and an app that scores jobs with Excel. I have 3 years of experience in Kaizen.")
        text = cv.email_text(body, job("Production Engineer"), PROFILE, s)
        self.assertEqual(text.count("B.Tech"), 1)
        self.assertEqual(text.count("Production Engineer"), 1)
        self.assertIn("I built Excel dashboards for 3 plants, and an app that scores records with Excel.", text)
        self.assertNotIn("3 years", text)

    def test_a_job_where_you_are(self):
        self.assertNotIn("online", cv.closing(job("Engineer", country="Oman"), PROFILE, availability.settings({})))


if __name__ == "__main__":
    unittest.main()
