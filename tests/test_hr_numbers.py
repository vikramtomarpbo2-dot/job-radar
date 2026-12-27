"""Recruiters' numbers: which count, what the WhatsApp message says, and that nobody is sent twice. Invented names and numbers."""
import datetime as dt
import unittest
from unittest import mock
from urllib.parse import parse_qs, urlsplit

from radar import company_site as cs
from radar import db, hr_book, hr_numbers, wati, web_search, whatsapp
from radar.availability import settings
from radar.process import mobile, pretty_phone

from .sample import PROFILE

NOW = dt.datetime(2026, 12, 28, 6, 10)  # Monday, 10:10 AM in Oman
CFG = {"apply": {"rule": "my_fields", "min_monthly_inr": 25000, "include_unlisted_salary": True, "max_experience_years": 3}}
S = settings({})


def row(title, phones, score=80, **kw):
    return {**dict(id=title, title=title, company="Fabrikam Industries Pvt Ltd", location="Pune, Maharashtra, India", country="India", description="",
                   ai_score=score, flags=[], nationality_restricted=False, salary="", min_experience=None, phones=phones, source="Indeed", status="new"), **kw}


class Numbers(unittest.TestCase):
    def test_mobiles_only(self):
        for raw, country, want in [("+91 70000 12345", "India", "917000012345"), ("070000-12345", "India", "917000012345"), ("7000012345", "Oman", "917000012345"),
                                   ("+968 9012 3456", "India", "96890123456"), ("9012 3456", "Oman", "96890123456"), ("0501234567", "UAE", "971501234567"),
                                   ("020 2712 3456", "India", ""), ("1800 123 4567", "India", ""), ("9999999999", "India", ""), ("9876543210", "India", ""), ("", "India", "")]:
            self.assertEqual(mobile(raw, country), want, raw)
        self.assertEqual(pretty_phone("917000012345"), "+91 70000 12345")
        self.assertEqual(pretty_phone("96890123456"), "+968 9012 3456")

    def test_on_a_website(self):
        page = '<a href="tel:+91-20-2712-3456">Office</a> <a href="https://wa.me/917000012345">Chat</a> <script>var x="7000099999"</script> HR: 70000 54321'
        self.assertEqual(cs.numbers(page), ["917000012345", "917000054321"])
        filler = "Fabrikam Industries makes parts for cars and trucks. " * 10
        pages = {"https://fabrikamindustries.com": f'{filler}<a href="/contact">Contact</a>', "https://fabrikamindustries.com/contact": "Call 70000 12345"}
        with mock.patch.object(cs, "_get", lambda url, timeout=7: (url, pages[url]) if url in pages else ("", "")), mock.patch.object(cs.usage, "hit"):
            self.assertEqual(cs.find("Fabrikam Industries Pvt Ltd"), ("fabrikamindustries.com", None, "917000012345"))  # a number, no address

    def test_a_hiring_post_with_only_a_number(self):
        rows = [{"title": "Hiring Mechanical Engineer in Pune", "snippet": "WhatsApp your CV on 7000012345", "link": "https://www.linkedin.com/posts/y"}]
        with mock.patch.object(web_search, "search", lambda q, **k: rows):
            jobs = web_search.hiring_posts({"search": {"roles": ["Mechanical Engineer"]}}, 0)
        self.assertEqual([(j.title, j.emails) for j in jobs], [("Mechanical Engineer · hiring post", [])])  # once, although both searches find it


class Message(unittest.TestCase):
    def run_send(self, jobs, refs=(), now=NOW, on=lambda n: True, ok=True):
        sent, saved, self.marks = [], [], []

        def rows(path):
            if path.startswith("jobs"):
                return jobs
            if path.startswith("wa_outbox"):
                return [{"refs": list(refs)}] if path.endswith("offset=0") else []
            return []
        links = []
        with mock.patch.object(db, "rows", rows), mock.patch.object(db, "enabled", lambda: True), mock.patch.object(wati, "provider", lambda: "waha"), \
                mock.patch.object(wati, "send", lambda text: (sent.append(text) or ok, "x")), mock.patch.object(wati, "_record"), \
                mock.patch.object(wati, "_remember", lambda now, text, refs, kind: saved.append((refs, kind))), mock.patch.object(hr_numbers, "on_whatsapp", on), \
                mock.patch.object(whatsapp, "short", lambda url, app="": links.append(url) or f"{app}/s/x"), \
                mock.patch.object(db, "patch", lambda p, b: self.marks.append((p, b))):
            n = hr_numbers.send(now, CFG, PROFILE, "https://app.example")
        return n, sent, saved, links

    def test_your_field_best_first_and_once(self):
        jobs = [row("Production Engineer", ["70000 12345"], 90), row("Quality Engineer", ["+91 7000012345"], 85), row("Dentist", ["70000 67891"], 95),
                row("Mechanical Engineer", ["70000 56789"], 80, min_experience=9), row("MIS Executive", ["70000 23456", "70000 34567"], 70), row("Planner", ["70000 45678"], 60)]
        n, sent, saved, links = self.run_send(jobs, refs=["917000045678"])
        self.assertEqual((n, saved), (2, [(["917000012345", "917000023456"], "hr_numbers")]))
        self.assertIn("+91 70000 12345", sent[0])
        self.assertLess(sent[0].index("Production Engineer"), sent[0].index("MIS Executive"))
        self.assertNotIn("Dentist", sent[0])

    def test_the_chat_opens_with_a_true_message(self):
        _, sent, _, links = self.run_send([row("URGENT HIRING - PRODUCTION ENGINEER", ["70000 12345"])])
        self.assertEqual(urlsplit(links[0]).path, "/917000012345")
        text = parse_qs(urlsplit(links[0]).query)["text"][0]
        self.assertIn(PROFILE["full_name"], text)
        self.assertIn("your opening for Production Engineer at Fabrikam Industries Pvt Ltd", text)
        self.assertIn("May I send you my CV here?", text)
        self.assertIn("https://app.example/s/x", sent[0])
        self.assertIn("applied by email for Planner at Fabrikam Pvt. Ltd. Is it still open?",
                      hr_book.opener(row("Planner", [], status="applied", company="Fabrikam Pvt. Ltd."), PROFILE, S))

    def test_landlines_call_only_and_quiet_hours(self):
        self.assertEqual(self.run_send([row("Production Engineer", ["020 2712 3456"])])[0], 0)
        _, sent, _, links = self.run_send([row("Production Engineer", ["70000 12345"])], on=lambda n: False)
        self.assertEqual(links, [])
        self.assertIn("Call only", sent[0])
        self.assertEqual(self.marks, [("hr_contacts?contact_key=eq.917000012345", {"on_whatsapp": False})])
        self.assertEqual(self.run_send([row("Production Engineer", ["70000 12345"])], now=NOW.replace(hour=20))[0], 0)  # midnight in Oman
        self.assertEqual(self.run_send([row("Production Engineer", ["70000 12345"])], ok=False)[2], [])  # not sent: tried again next time

    def test_the_first_message_of_the_day_is_the_report(self):
        day = {"new": 23, "numbers": 14, "waiting": 95, "due": 4, "mailed": 41, "answers": 3}
        with mock.patch.object(hr_book, "day_numbers", lambda now: day):
            n, sent, _, _ = self.run_send([row("Business Analyst", ["70000 12345"], description="Contact Person: Ms. Neha Example, 70000 12345")], now=NOW.replace(hour=4))
            self.assertEqual(n, 1)
            for part in ("HR REPORT · Mon, 28 Dec", "*23* new HR contacts since yesterday, *14* with a mobile number", "*41* applications mailed", "*4* of your WhatsApp chats",
                         "+91 70000 12345 · Neha Example", "https://app.example/contacts"):
                self.assertIn(part, sent[0])
            self.assertIn("HR REPORT", self.run_send([], now=NOW.replace(hour=4))[1][0])  # also on a morning without new numbers
            self.assertEqual(self.run_send([], now=NOW)[1], [])

    def test_eight_at_a_time(self):
        jobs = [row(f"Production Engineer {i}", [f"70000 1234{i}" if i < 10 else f"70000 1235{i - 10}"]) for i in range(12)]
        n, sent, _, _ = self.run_send(jobs)
        self.assertEqual(n, 8)
        self.assertIn("4 more in the next hours", sent[0])
        self.assertLess(len(sent[0]), 3500)  # one WhatsApp message


if __name__ == "__main__":
    unittest.main()
