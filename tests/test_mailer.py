"""Who gets an application, and what is attached to it. Pretend database, AI and mail server."""
import datetime as dt
import json
import unittest
from unittest import mock

from radar import ai, contacts, cv, db, mailer, notify, outbound, usage

from .sample import PROFILE, job
from .test_cv import GOOD

NOW = dt.datetime(2026, 12, 28, 5, 5)  # Monday, 10:35 AM in India
CFG = {"rule": "my_fields", "daily_cap": 10, "min_monthly_inr": 35000, "include_unlisted_salary": True, "max_experience_years": 3, "cv_mode": "tailored"}
ANSWER = json.dumps({"subject": "Application for the role", "body": "I build Excel dashboards for 3 plants and ran Kaizen workshops for 25 staff there.", "cv": GOOD})


class Fits(unittest.TestCase):
    def test_rule(self):
        ok = lambda *a, **k: mailer.fits(job(*a, **k), CFG)  # noqa: E731
        self.assertTrue(ok("Mechanical Engineer"))
        self.assertTrue(ok("Office Executive", "Freshers can apply, any graduate.", 40))
        self.assertFalse(ok("Dentist", "Freshers can apply, any graduate.", 90))
        self.assertFalse(ok("Mechanical Engineer", min_experience=6))
        self.assertFalse(ok("Mechanical Engineer", salary="INR 15,000 / month"))
        self.assertTrue(ok("Mechanical Engineer", salary="INR 4.8L–7.2L / year"))
        self.assertTrue(mailer.fits(job("Mechanical Engineer"), dict(CFG, rule="fresher_pay")))  # the rule's old name
        self.assertFalse(mailer.fits(job("Dentist", score=95), {"rule": "score", "min_score": 80}))


class NoAiLeft(unittest.TestCase):
    """The free AI quota of the day is used up: applications go on, from the candidate's own CV lines."""

    def test_your_own_lines(self):
        j = job("Business Analyst - Insurance (Pune)", "Excel dashboards, Power BI, process mapping, stakeholder management and Lean Six Sigma.", company="Contoso Foods")
        with mock.patch.object(ai, "enabled", lambda: False), mock.patch.object(db, "rows", lambda path: []):
            (_, (subject, body, made)), = mailer._drafts([(j, "hr@contoso-parts.co")], PROFILE, {"apply": CFG})
        self.assertEqual(subject, "Application for Business Analyst - Asha Example")
        self.assertIn("In my work I built Excel and Power BI dashboards for 3 plants and cut reporting time by 40%.", body)
        self.assertIn("at Contoso Foods", body)
        self.assertEqual([e["company"] for e in made["experience"]], ["Northwind Consulting", "Contoso Motors"])

    def test_a_slow_moment_waits_for_the_next_scan(self):
        picks = [(job(f"Business Analyst {i}"), f"hr@c{i}-parts.co") for i in range(9)]
        with mock.patch.object(ai, "enabled", lambda: True), mock.patch.object(ai, "_generate", side_effect=RuntimeError("AI failed: out of time")):
            out = [made for _, made in mailer._drafts(picks, PROFILE, {"apply": CFG})]
        self.assertTrue(all(m is None or isinstance(m, RuntimeError) for m in out))
        self.assertIsNone(out[-1])


class StillYours(unittest.TestCase):
    def test_queued_jobs_you_no_longer_want(self):
        def row(i, title, mode="auto"):
            return {"job_id": i, "mode": mode, "jobs": {"title": title, "description": "", "flags": [], "ai_score": 80, "nationality_restricted": False}}
        queue, saved = [row("a", "Business Analyst"), row("b", "Sales Executive"), row("c", "Sales Executive", "manual")], []
        with mock.patch.object(db, "patch", lambda path, body: saved.append((path, body))):
            self.assertEqual([r["job_id"] for r in mailer._still_yours(queue, CFG)], ["a", "c"])  # what you asked for yourself always goes
            self.assertEqual(len(mailer._still_yours(queue, {"rule": "score"})), 3)
        self.assertEqual([(p, b["state"]) for p, b in saved], [("outbox?job_id=eq.b", "skipped")])


class Prepare(unittest.TestCase):
    def test_your_fields_first_and_one_per_company(self):
        jobs = [job(f"Office Executive {i}", "Freshers can apply, any graduate.", 45, company=f"Open {i}", emails=[f"hr@open{i}.example.org"]) for i in range(8)]
        jobs += [job(f"Mechanical Engineer {i}", score=50 + i, company=f"Own {i}", emails=[f"hr@own{i}.example.org"]) for i in range(4)]
        jobs += [job("Production Engineer", score=99, company="Own 3", emails=["jobs@own3.example.org"]), job("Dentist", "Any graduate", 99, company="Clinic")]
        for j in jobs:  # example.* is refused as an address on purpose, so use an invented domain
            j.emails = [e.replace(".example.org", "-parts.co") for e in j.emails]
        posted = []
        with mock.patch.object(db, "rows", lambda path: []), mock.patch.object(db, "post", lambda path, row, prefer=None: posted.append((path, row))), \
                mock.patch.object(mailer, "_BLOCKED", set()), mock.patch.object(ai, "enabled", lambda: True), \
                mock.patch.object(ai, "_generate", lambda *a, **k: ANSWER), mock.patch.object(notify, "add"):
            mailer.prepare(jobs, "full_auto", CFG, PROFILE, NOW, full_cfg={"apply": CFG})
        out = [row for path, row in posted if path.startswith("outbox")]
        kinds = ["open" if "open" in r["to_email"] else "own" for r in out]
        self.assertEqual(kinds, ["own"] * 4 + ["open"] * 2)  # 20% of 10
        self.assertEqual(out[0]["to_email"], "jobs@own3-parts.co")  # best first, and only one for that company
        self.assertLessEqual(len(out), mailer.DRAFTS_PER_SCAN)
        kits = [row for path, row in posted if path.startswith("apply_kits")]
        self.assertTrue(all(k["tailored_cv"]["experience"] for k in kits))


class Address(unittest.TestCase):
    def test_a_recruiter_before_info(self):
        with mock.patch.object(mailer, "_BLOCKED", {"gone@parts.co"}):
            self.assertEqual(mailer.recruiter_email(["info@parts.co", " Priya.N@parts.co, ", "hr@parts.co"]), "priya.n@parts.co")
            self.assertEqual(mailer.recruiter_email(["gone@parts.co", "info@parts.co"]), "info@parts.co")
            self.assertIsNone(mailer.recruiter_email(["noreply@parts.co"]))
            self.assertIsNone(mailer.recruiter_email(None))

    def test_info_waits_for_nearly_equal_jobs(self):
        jobs = [job("Mechanical Engineer 1", score=80, company="A", emails=["info@a-parts.co"]), job("Mechanical Engineer 2", score=70, company="B", emails=["hr@b-parts.co"]),
                job("Mechanical Engineer 3", score=60, company="C", emails=["hr@c-parts.co"])]
        posted = []
        with mock.patch.object(db, "rows", lambda path: []), mock.patch.object(db, "post", lambda path, row, prefer=None: posted.append((path, row))), \
                mock.patch.object(mailer, "_BLOCKED", set()), mock.patch.object(ai, "enabled", lambda: True), \
                mock.patch.object(ai, "_generate", lambda *a, **k: ANSWER), mock.patch.object(notify, "add"):
            mailer.prepare(jobs, "full_auto", CFG, PROFILE, NOW, full_cfg={"apply": CFG})
        self.assertEqual([r["to_email"] for p, r in posted if p.startswith("outbox")], ["hr@b-parts.co", "info@a-parts.co", "hr@c-parts.co"])


class Doubtful(unittest.TestCase):
    def test_a_small_part_of_the_day_at_most(self):
        """careers@ from websites waits when its share is used up; the same address in a posting's own text doesn't, nor does hr@."""
        jobs = [job(f"Mechanical Engineer {i}", score=90 - i, company=f"Site {i}", emails=[f"careers@site{i}-parts.co"]) for i in range(4)]
        jobs += [job("Mechanical Engineer 5", "Write to careers@post-parts.co", 60, company="Post", emails=["careers@post-parts.co"]),
                 job("Mechanical Engineer 6", score=59, company="Desk", emails=["hr@desk-parts.co"])]
        sites = [{"email": j.emails[0]} for j in jobs]
        posted = []

        def rows(path):
            return sites if path.startswith("contacts") and path.endswith("offset=0") else []
        with mock.patch.object(db, "rows", rows), mock.patch.object(db, "post", lambda path, row, prefer=None: posted.append((path, row))), \
                mock.patch.object(mailer, "_BLOCKED", set()), mock.patch.object(ai, "enabled", lambda: True), mock.patch.object(outbound, "takes_mail", lambda a: True), \
                mock.patch.object(ai, "_generate", lambda *a, **k: ANSWER), mock.patch.object(notify, "add"):
            mailer.prepare(jobs, "full_auto", CFG, PROFILE, NOW, full_cfg={"apply": CFG})
        self.assertEqual([r["to_email"] for p, r in posted if p.startswith("outbox")], ["careers@site0-parts.co", "careers@post-parts.co", "hr@desk-parts.co"])

    def test_an_address_in_the_posting_goes_first(self):
        jobs = [job("Mechanical Engineer 1", score=80, company="Site", emails=["hr@site-parts.co"]), job("Mechanical Engineer 2", score=75, company="Post", emails=["hr@post-parts.co"]),
                job("Mechanical Engineer 3", score=65, company="Late", emails=["hr@late-parts.co"])]
        posted = []
        with mock.patch.object(db, "rows", lambda p: [{"email": "hr@site-parts.co"}] if p.startswith("contacts") and p.endswith("offset=0") else []), \
                mock.patch.object(db, "post", lambda path, row, prefer=None: posted.append((path, row))), mock.patch.object(outbound, "takes_mail", lambda a: True), \
                mock.patch.object(mailer, "_BLOCKED", set()), mock.patch.object(ai, "enabled", lambda: True), mock.patch.object(ai, "_generate", lambda *a, **k: ANSWER), mock.patch.object(notify, "add"):
            mailer.prepare(jobs, "full_auto", CFG, PROFILE, NOW, full_cfg={"apply": CFG})
        self.assertEqual([r["to_email"] for p, r in posted if p.startswith("outbox")], ["hr@post-parts.co", "hr@site-parts.co", "hr@late-parts.co"])


class Volume(unittest.TestCase):
    def sent(self, n, days_ago):
        at = (NOW - dt.timedelta(days=days_ago)).isoformat() + "+00:00"
        return [{"job_id": f"{days_ago}-{i}", "sent_at": at} for i in range(n)]

    def test_grows_by_fifty_a_day(self):
        self.assertEqual(outbound.allowance([], NOW), 100)
        self.assertEqual(outbound.allowance(self.sent(12, 1) + self.sent(45, 3), NOW), 100)
        self.assertEqual(outbound.allowance(self.sent(100, 1), NOW), 150)
        self.assertEqual(outbound.allowance(self.sent(150, 2), NOW), 200)  # a day off doesn't start it over
        self.assertEqual(outbound.allowance(self.sent(150, 9) + self.sent(120, 0), NOW), 100)  # too long ago, and today doesn't count

    def test_every_page_is_read(self):
        table = [{"i": i} for i in range(2300)]

        def rows(q):
            limit, offset = (int(q.split(f"{k}=")[1].split("&")[0]) for k in ("limit", "offset"))
            return table[offset:offset + min(limit, 1000)]
        with mock.patch.object(db, "rows", rows):
            self.assertEqual(len(db.all_rows("x?select=i&order=i")), 2300)
            self.assertEqual(len(db.all_rows("x?select=i&order=i", page=5000)), 2300)  # the API gives fewer than asked


class Deliver(unittest.TestCase):
    def send(self, cv_mode="tailored", kit=None, answer=ANSWER):
        mails = []
        smtp = mock.Mock()
        smtp.send_message.side_effect = mails.append

        def rows(path):
            if path.startswith("outbox"):
                return [{"job_id": "j1", "to_email": "hr@own-parts.co", "subject": "S", "body": "B", "mode": "auto", "attempts": 0,
                         "jobs": {"title": "Mechanical Engineer", "company": "Own Parts & Co", "status": "new"}}]
            if path.startswith("profile"):
                return [dict(PROFILE, cv_path="cv.pdf", cv_file_name="Asha.pdf")]
            if path.startswith("apply_kits"):
                return [{"job_id": "j1", "tailored_cv": kit}] if kit else []
            return [{"title": "Mechanical Engineer", "company": "Own Parts", "location": "Pune", "country": "India", "description": ""}]

        def generate(*a, **k):
            if isinstance(answer, Exception):
                raise answer
            return answer
        with mock.patch.object(db, "rows", rows), mock.patch.object(db, "post"), mock.patch.object(db, "patch"), mock.patch.object(db, "download", lambda *a: b"%PDF-uploaded"), \
                mock.patch.object(mailer, "creds", lambda: ("asha@example.org", "x" * 16)), mock.patch.object(mailer, "_login", lambda now: (smtp, "")), \
                mock.patch.object(mailer, "_BLOCKED", set()), mock.patch.object(ai, "_generate", generate), mock.patch.object(notify, "add"), mock.patch.object(usage, "hit"):
            mailer.deliver(NOW, {"cv_mode": cv_mode})
        return next(mails[0].iter_attachments())

    def test_the_cv_made_for_the_job(self):
        a = self.send(kit=cv.check(json.loads(json.dumps(GOOD)), PROFILE))
        self.assertEqual(a.get_filename(), "Asha_Example_CV_Own_Parts_Co.pdf")
        self.assertTrue(a.get_payload(decode=True).startswith(b"%PDF-1"))
        self.assertEqual(self.send().get_filename(), "Asha_Example_CV_Own_Parts_Co.pdf")  # written now when the website queued the mail

    def test_the_uploaded_cv_when_there_is_no_other(self):
        self.assertEqual(self.send(answer=RuntimeError("no AI")).get_payload(decode=True), b"%PDF-uploaded")
        self.assertEqual(self.send(cv_mode="uploaded").get_payload(decode=True), b"%PDF-uploaded")


class OnceOnly(unittest.TestCase):
    """What goes out is marked as sent, or nothing more goes out."""

    def run_it(self, to="hr@own-parts.co", patch=None, takes=lambda a: True):
        mails, marks = [], []
        smtp = mock.Mock(send_message=mails.append)
        queue = [{"job_id": f"j{i}", "to_email": to, "subject": "S", "body": "B", "mode": "auto", "attempts": 0,
                  "jobs": {"title": "Mechanical Engineer", "company": f"Own Parts {i}", "status": "new"}} for i in range(3)]
        rows = lambda path: queue if path.startswith("outbox") else [dict(PROFILE, cv_path=None)] if path.startswith("profile") else []  # noqa: E731
        with mock.patch.object(db, "rows", rows), mock.patch.object(db, "patch", patch or (lambda p, d: marks.append((p, d)))), mock.patch.object(mailer.time, "sleep"), \
                mock.patch.object(mailer, "creds", lambda: ("asha@example.org", "x" * 16)), mock.patch.object(mailer, "_login", lambda now: (smtp, "")), \
                mock.patch.object(mailer, "_BLOCKED", set()), mock.patch.object(notify, "add"), mock.patch.object(usage, "hit"), \
                mock.patch.object(outbound, "room", lambda now: 50), mock.patch.object(outbound, "takes_mail", takes), mock.patch.object(mailer, "due", lambda q, now: list(q)):
            _, warning = mailer.deliver(NOW, {"cv_mode": "uploaded"})
        return mails, marks, warning

    def test_stops_when_it_cannot_be_saved(self):
        def broken(path, fields):
            raise RuntimeError("Amplify network error")
        mails, _, warning = self.run_it(patch=broken)
        self.assertEqual(len(mails), 1)
        self.assertIn("no more are sent", warning)

    def test_a_dead_domain_gets_nothing(self):
        mails, marks, _ = self.run_it(takes=lambda a: False)
        self.assertEqual(mails, [])
        self.assertEqual({d["state"] for _, d in marks}, {"failed"})

    def test_an_address_with_a_word_stuck_to_it(self):
        mails, _, _ = self.run_it(to="hr@own-parts.comor")
        self.assertEqual({m["To"] for m in mails}, {"hr@own-parts.com"})


class OfficeHours(unittest.TestCase):
    def row(self, i, mode="auto", country="India"):
        return {"job_id": f"{mode}{i}", "mode": mode, "jobs": {"country": country}}

    def test_automatic_ones_wait_for_the_recruiters_day(self):
        queue = [self.row(i) for i in range(40)] + [self.row(1, "manual"), self.row(2, "auto", "Saudi Arabia")]
        out = mailer.due(queue, NOW)
        self.assertEqual(out[0]["job_id"], "manual1")
        self.assertEqual(len(out), 1 + 14)  # a third of the 41 waiting
        night, sunday = dt.datetime(2026, 12, 27, 20, 35), dt.datetime(2026, 12, 27, 6, 5)
        self.assertEqual([r["job_id"] for r in mailer.due(queue, night)], ["manual1"])
        self.assertEqual([r["job_id"] for r in mailer.due(queue, sunday)], ["manual1", "auto2"])  # Sunday is a working day there
        self.assertEqual(len(mailer.due([self.row(i) for i in range(5)], NOW)), 5)


class Contacts(unittest.TestCase):
    def test_company_websites(self):
        rows = [{"id": "a", "title": "Mechanical Engineer", "company": "Own Parts Pvt Ltd", "ai_score": 80, "flags": [], "nationality_restricted": False},
                {"id": "b", "title": "Quality Engineer", "company": "Known Co", "ai_score": 75, "flags": [], "nationality_restricted": False},
                {"id": "c", "title": "Dentist", "company": "Clinic", "ai_score": 99, "flags": [], "nationality_restricted": False},
                {"id": "d", "title": "Production Engineer", "company": "Low Pay Works", "ai_score": 90, "flags": [], "nationality_restricted": False,
                 "salary": "INR 15,000 / month", "min_experience": 1}]  # wouldn't get an application, so its website isn't read
        saved, filled = [], []

        def get(path):
            if not path.endswith("offset=0"):
                return []
            if path.startswith("jobs"):
                return rows
            if path.startswith("contacts?select=company_key,email"):
                return [{"company_key": contacts.norm("Known Co"), "email": "hr@known.co", "phone": "917000054321", "checked_at": "2026-12-20T00:00:00+00:00"}]
            return []
        with mock.patch.object(db, "rows", get), mock.patch.object(db, "post", lambda p, r, prefer=None: saved.append(r)), \
                mock.patch.object(db, "patch", lambda p, d: filled.append((p, d))), mock.patch.object(contacts, "enabled", lambda: False), \
                mock.patch.object(contacts.web_search, "enabled", lambda: False), mock.patch.object(notify, "add"), \
                mock.patch.object(contacts.company_site, "find_many",
                lambda names, search=None: {n: ("ownparts.co", {"email": "careers@ownparts.co", "name": None, "position": None, "confidence": 80}, "917000012345") for n in names}):
            lines = contacts.find(CFG, NOW)
        self.assertEqual([(s["company"], s["email"], s["source"]) for s in saved], [("Own Parts Pvt Ltd", "careers@ownparts.co", "website")])
        self.assertEqual(filled, [("jobs?id=in.(b)&emails=eq.{}", {"emails": ["hr@known.co"]}), ("jobs?id=in.(b)&phones=eq.{}", {"phones": ["+91 70000 54321"]}),
                                  ("jobs?id=in.(a)&phones=eq.{}", {"phones": ["+91 70000 12345"]}), ("jobs?id=in.(a)&emails=eq.{}", {"emails": ["careers@ownparts.co"]})])
        self.assertEqual(saved[0]["phone"], "917000012345")
        self.assertIn("careers@ownparts.co", lines[0])

    def test_a_bounced_address_is_looked_up_again(self):
        rows = [{"id": "a", "title": "Mechanical Engineer", "company": "Own Parts", "ai_score": 80, "flags": [], "nationality_restricted": False}]
        contact = [{"company_key": contacts.norm("Own Parts"), "email": "careers@ownparts.co", "phone": None, "checked_at": "2026-12-27T00:00:00+00:00"}]
        read, saved = [], []

        def get(path):
            return [] if not path.endswith("offset=0") else rows if path.startswith("jobs") else contact if path.startswith("contacts?select=company_key,email") else []

        def find_many(names, search=None):
            read.extend(names)
            return {n: ("ownparts.co", {"email": "info@ownparts.co", "confidence": 60}, None) for n in names}
        with mock.patch.object(db, "rows", get), mock.patch.object(db, "post", lambda p, r, prefer=None: saved.append(r)), mock.patch.object(db, "patch"), \
                mock.patch.object(contacts, "enabled", lambda: False), mock.patch.object(contacts.web_search, "enabled", lambda: False), mock.patch.object(notify, "add"), \
                mock.patch.object(mailer, "_BLOCKED", {"careers@ownparts.co"}), mock.patch.object(contacts.company_site, "find_many", find_many):
            contacts.find(CFG, NOW)
        self.assertEqual((read, [r["email"] for r in saved]), (["Own Parts"], ["info@ownparts.co"]))

    def test_older_finds_are_checked_once_more(self):
        old = [{"company_key": k, "company": n, "domain": d, "email": e} for k, n, d, e in (
            ("a", "Fabrikam Works", "fabrikamworks.com", "careers@fabrikamworks.com"), ("b", "Contoso Tools", "contosotools.com", "hr@contosotools.com"),
            ("c", "Tailspin Toys", "tailspintoys.com", "jobs@tailspintoys.com"), ("d", "Litware Placement", "exampleplacement.com", "cv.other@gmail.com"),
            ("e", "Northwind Foods", "northwindfoods.com", "careers@northwindfoods.com"))]
        shown = {"Fabrikam Works": ("fabrikamworks.com", {"email": "career@fabrikamworks.com", "confidence": 90}, None),  # another one is shown
                 "Contoso Tools": ("contosotools.com", {"email": "hr@contosotools.com", "confidence": 90}, None),         # the same
                 "Tailspin Toys": ("tailspintoys.com", None, None)}                                                      # none; the other two: no answer
        saved, patched = [], []
        with mock.patch.object(db, "rows", lambda p: old if p.endswith("offset=0") else []), mock.patch.object(db, "post", lambda p, r, prefer=None: saved.extend(r)), \
                mock.patch.object(db, "patch", lambda p, d: patched.append((p, d))), mock.patch.object(contacts.company_site, "_get", lambda *a: ("", "")), \
                mock.patch.object(contacts.company_site, "find_many", lambda names, search=None, known=None: {n: shown.get(n, (None, None, None)) for n in names}):
            self.assertEqual(contacts.recheck(NOW), 3)
        self.assertEqual({r["company_key"]: r["email"] for r in saved}, {"a": "career@fabrikamworks.com", "b": "hr@contosotools.com", "c": None, "d": None,
                                                                       "e": "careers@northwindfoods.com"})
        self.assertFalse({r["confidence"] for r in saved} & set(contacts.company_site.OLD_SURE))  # so none of them is read again
        self.assertEqual([d for p, d in patched if p.startswith("jobs")], [{"emails": ["career@fabrikamworks.com"]}, {"emails": []}, {"emails": []}])
        self.assertIn("jobs?emails=eq.{careers@fabrikamworks.com}&status=in.(new,saved)&description=not.ilike.*careers@fabrikamworks.com*", [p for p, _ in patched])
        self.assertEqual([d.get("to_email") or d["state"] for p, d in patched if p.startswith("outbox")], ["career@fabrikamworks.com", "skipped", "skipped"])


if __name__ == "__main__":
    unittest.main()
