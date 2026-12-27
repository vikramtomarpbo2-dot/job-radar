import json
import pathlib
import shutil
import subprocess
import unittest

from radar import fields, process
from radar.models import Job

from .sample import job

ROOT = pathlib.Path(__file__).parent.parent
OWN = ["Mechanical Engineer", "Graduate Engineer Trainee - Production", "Quality Engineer", "Maintenance Engineer", "Business Analyst",
       "Management Consultant", "MIS Executive", "Data Entry Operator", "Data Analyst (Fresher)", "Supply Chain Executive", "Excel Executive",
       "Logistics Analyst", "Sales MIS Executive", "HR Data Analyst", "Business Analyst - Hotels", "Back Office Executive (Non Voice)", "Analyst",
       "Business Analyst - Real Estate", "Healthcare Business Analyst", "Insurance Operations Executive", "Travel Operations Executive"]
FOCUS = ["Business Analyst", "Business Consultant", "Business Operations Analyst", "Operations Consultant", "Process Improvement Analyst",
         "Management Analyst", "Project Coordinator", "Operations Manager", "Strategy & Business Operations", "Junior Business Analyst", "PMO Analyst",
         "Lean Consultant", "MIS Executive", "Sales Operations Analyst"]
UNWANTED = ["Sales Executive", "Sales Engineer", "Inside Sales Executive", "Business Development Executive", "Telecaller", "International Voice Process Executive",
            "Freight Forwarding Executive", "Logistics Executive", "Warehouse Executive", "Dispatch Executive", "Export Documentation Executive",
            "Store Keeper", "Customs Clearance Executive", "Digital Marketing Executive", "Relationship Manager", "Management Trainee - Sales",
            "Customer Support Executive", "HR Executive", "Human Resource Executive", "Hotel Management Trainee", "Stock Market Trader", "Accountant",
            "Real Estate Salesperson", "Property Consultant", "Travel Consultant", "Event Management Trainee",
            "Management Trainee (US Recruitment)"]
NEVER = ["Dentist", "Dental Surgeon - Fresher", "Physiotherapist", "Staff Nurse", "English Teacher", "Pharmacist", "Chartered Accountant",
         "Makeup Artist Trainer", "Civil Site Engineer", "Female Receptionist", "Full time orthodontist", "Playgroup Assistant"]


class Fields(unittest.TestCase):
    def test_your_fields(self):
        for t in OWN:
            self.assertEqual(fields.verdict(job(t))[0], "own", t)

    def test_other_professions_and_groups(self):
        for t in NEVER:
            self.assertEqual(fields.verdict(job(t, "Freshers can apply. Any graduate."))[0], "", t)
        self.assertEqual(fields.verdict(job("Operations Executive", "This role is for UAE nationals only."))[0], "")
        self.assertEqual(fields.verdict(job("Mechanical Engineer", nationality_restricted=True))[0], "")

    def test_roles_to_go_for_first(self):
        for t in FOCUS:
            self.assertTrue(fields.focus(t), t)
            self.assertEqual(fields.verdict(job(t))[0], "own", t)
        for t in ("Mechanical Engineer", "Quality Analyst", "Sales Executive", "Dentist"):
            self.assertFalse(fields.focus(t), t)
        first = sorted([job("Mechanical Engineer", score=88), job("Business Analyst", score=80), job("Business Analyst", score=85, country="Oman")],
                       key=fields.priority, reverse=True)
        self.assertEqual([(j.title, j.country) for j in first], [("Business Analyst", "India"), ("Mechanical Engineer", "India"), ("Business Analyst", "Oman")])

    def test_lines_of_work_left_out(self):
        for t in UNWANTED:
            self.assertEqual(fields.verdict(job(t, "Freshers can apply. Any graduate.", 90))[0], "", t)
        jobs = process.run([Job(title=t, company=t, description="Any graduate, freshers welcome.") for t in UNWANTED + ["Business Analyst"]],
                           {"title_include": ["executive", "business analyst"]})
        self.assertEqual([j.title for j in jobs], ["Business Analyst"])

    def test_open_to_any_graduate(self):
        self.assertEqual(fields.verdict(job("Office Executive", "Any graduate can apply, freshers welcome."))[0], "open")
        self.assertEqual(fields.verdict(job("Office Executive", "Needs 5 years in telecom."))[0], "")
        self.assertEqual(fields.verdict(job("Office Assistant", flags=[fields.OPEN]))[0], "open")
        self.assertEqual(fields.verdict(job("Mechanical Engineer", flags=[fields.NOT_YOURS]))[0], "")

    def test_worth_applying_needs_a_score(self):
        self.assertFalse(fields.worth_applying(job("Mechanical Engineer", score=None)))
        self.assertFalse(fields.worth_applying(job("Mechanical Engineer", score=fields.MIN_OWN - 1)))
        self.assertEqual(fields.worth_applying(job("Mechanical Engineer", score=fields.MIN_OWN)), "own")

    @unittest.skipUnless(shutil.which("node"), "needs node")
    def test_website_agrees(self):
        """web/src/lib/fields.ts and radar/fields.py read the same word lists and must judge alike."""
        import tempfile
        texts = ["", "Freshers can apply. Any graduate.", "Only female candidates.", "Must hold a B.Pharm.", "UAE nationals only"]
        rows = [{"title": t, "description": d, "flags": [], "ai_score": s, "nationality_restricted": False}
                for t in OWN + FOCUS + UNWANTED + NEVER + ["Office Executive", "Office Boy"] for d in texts for s in (None, 20, 40, 70)]
        ts = (ROOT / "web/src/lib/fields.ts").read_text().replace('"./fields.json"', json.dumps(str(ROOT / "web/src/lib/fields.json")) + ' with { type: "json" }')
        with tempfile.TemporaryDirectory() as d:
            (pathlib.Path(d) / "fields.ts").write_text(ts)
            (pathlib.Path(d) / "run.mjs").write_text('import { focus, verdict, worthApplying } from "./fields.ts"; import fs from "node:fs";\n'
                                                     'const r = JSON.parse(fs.readFileSync(0, "utf8")); console.log(JSON.stringify(r.map((j) => [verdict(j), worthApplying(j) ?? "", focus(j.title)])));')
            out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", f"{d}/run.mjs"], input=json.dumps(rows), capture_output=True, text=True)
        if out.returncode and "strip-types" in out.stderr:
            self.skipTest("this node can't run TypeScript")
        self.assertEqual(out.returncode, 0, out.stderr[:400])
        for r, (kind, worth, first) in zip(rows, json.loads(out.stdout)):
            j = job(r["title"], r["description"], r["ai_score"])
            self.assertEqual((fields.verdict(j)[0], fields.worth_applying(j) or "", fields.focus(j.title)), (kind if kind in ("own", "open") else "", worth, first), r)


if __name__ == "__main__":
    unittest.main()
