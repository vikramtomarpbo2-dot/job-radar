import json
import pathlib
import shutil
import subprocess
import unittest

from radar import fields

from .sample import job

ROOT = pathlib.Path(__file__).parent.parent
OWN = ["Mechanical Engineer", "Graduate Engineer Trainee - Production", "Quality Engineer", "Maintenance Engineer", "Business Analyst",
       "Management Consultant", "MIS Executive", "Data Entry Operator", "Data Analyst (Fresher)", "Supply Chain Executive", "Excel Executive"]
NEVER = ["Dentist", "Dental Surgeon - Fresher", "Physiotherapist", "Staff Nurse", "English Teacher", "Pharmacist", "Chartered Accountant",
         "Makeup Artist Trainer", "Civil Site Engineer", "Female Receptionist"]


class Fields(unittest.TestCase):
    def test_your_fields(self):
        for t in OWN:
            self.assertEqual(fields.verdict(job(t))[0], "own", t)

    def test_other_professions_and_groups(self):
        for t in NEVER:
            self.assertEqual(fields.verdict(job(t, "Freshers can apply. Any graduate."))[0], "", t)
        self.assertEqual(fields.verdict(job("Operations Executive", "This role is for UAE nationals only."))[0], "")
        self.assertEqual(fields.verdict(job("Mechanical Engineer", nationality_restricted=True))[0], "")

    def test_open_to_any_graduate(self):
        self.assertEqual(fields.verdict(job("Customer Support Executive", "Any graduate can apply, freshers welcome."))[0], "open")
        self.assertEqual(fields.verdict(job("Customer Support Executive", "Needs 5 years in telecom."))[0], "")
        self.assertEqual(fields.verdict(job("Travel Desk Executive", flags=[fields.OPEN]))[0], "open")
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
                for t in OWN + NEVER + ["Customer Support Executive", "Sales Executive", "Office Boy", "Store Keeper"] for d in texts for s in (None, 20, 40, 70)]
        ts = (ROOT / "web/src/lib/fields.ts").read_text().replace('"./fields.json"', json.dumps(str(ROOT / "web/src/lib/fields.json")) + ' with { type: "json" }')
        with tempfile.TemporaryDirectory() as d:
            (pathlib.Path(d) / "fields.ts").write_text(ts)
            (pathlib.Path(d) / "run.mjs").write_text('import { verdict, worthApplying } from "./fields.ts"; import fs from "node:fs";\n'
                                                     'const r = JSON.parse(fs.readFileSync(0, "utf8")); console.log(JSON.stringify(r.map((j) => [verdict(j), worthApplying(j) ?? ""])));')
            out = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", f"{d}/run.mjs"], input=json.dumps(rows), capture_output=True, text=True)
        if out.returncode and "strip-types" in out.stderr:
            self.skipTest("this node can't run TypeScript")
        self.assertEqual(out.returncode, 0, out.stderr[:400])
        for r, (kind, worth) in zip(rows, json.loads(out.stdout)):
            j = job(r["title"], r["description"], r["ai_score"])
            self.assertEqual((fields.verdict(j)[0], fields.worth_applying(j) or ""), (kind if kind in ("own", "open") else "", worth), r)


if __name__ == "__main__":
    unittest.main()
