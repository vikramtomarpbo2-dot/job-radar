"""WhatsApp alerts: when they go out, what "apply 3" does, and what happens when the server stops. Invented jobs and numbers."""
import datetime as dt
import os
import unittest
from unittest import mock

from radar import db, mailer, pace, wati, whatsapp

ENV = {"WAHA_URL": "http://waha.test:3000", "WAHA_API_KEY": "k" * 24, "WAHA_PHONE": "917000012345", "WAHA_SESSION": "", "WATI_SLOTS": "",
       "WATI_API_ENDPOINT": "", "WATI_ACCESS_TOKEN": "", "WATI_UTC_OFFSET": "4", "WATI_MONTHLY_CAP": "", "WATI_SEND_EMPTY": "", "WATI_DAILY_HOUR": "8"}
ENV = {k: v for k, v in ENV.items() if v}
NOW = dt.datetime(2026, 12, 28, 6, 10)  # Monday, 10:10 AM in Oman


class Answer:
    def __init__(self, data=None, status=200):
        self.data, self.status_code, self.text = data, status, str(data)

    def json(self):
        return self.data


class Server:
    """A pretend WAHA: a session status, the messages sent, and what is in the chat."""

    def __init__(self, status="WORKING", after_restart="WORKING", chat=()):
        self.status, self.after, self.chat, self.sent, self.restarts = status, after_restart, list(chat), [], 0

    def __call__(self, method, url, **kw):
        path = url.split("/api/", 1)[1]
        if path == "sendText":
            if self.status != "WORKING":
                return Answer({"error": "Session status is not as expected"}, 422)
            self.sent.append(kw["json"]["text"])
            return Answer({"id": "true_917000012345@c.us_ABC"}, 201)
        if path.endswith("/restart"):
            self.restarts += 1
            self.status = self.after
            return Answer({}, 201)
        if path.startswith("sessions/"):
            return Answer({"status": self.status})
        if "/messages" in path:
            return Answer(self.chat)
        raise AssertionError(path)


class Base(unittest.TestCase):
    def setUp(self):
        off = {k: "" for k in os.environ if k.startswith(("WATI_", "WAHA_"))}
        for patch in (mock.patch.dict(os.environ, {**off, **ENV}), mock.patch.object(wati.time, "sleep"), mock.patch.object(whatsapp, "_flush_links"),
                      mock.patch.object(db, "enabled", lambda: True), mock.patch.object(wati, "TROUBLE", ""), mock.patch.object(wati, "LAST_ID", None),
                      mock.patch.object(whatsapp, "short", lambda url, app="": url)):
            patch.start()
            self.addCleanup(patch.stop)

    def server(self, **kw):
        s = Server(**kw)
        patch = mock.patch.object(wati.requests, "request", s)
        patch.start()
        self.addCleanup(patch.stop)
        return s


class Slots(Base):
    def test_every_hour_by_day_and_each_slot_once(self):
        with mock.patch.dict(os.environ, {"WATI_SLOTS": "8,9,10,11"}):
            self.assertEqual(wati.due_slot(NOW), dt.datetime(2026, 12, 28, 6))
            self.assertIsNone(wati.due_slot(NOW, "slot 2026-12-28 10:00"))  # done already
            self.assertIsNone(wati.due_slot(dt.datetime(2026, 12, 28, 3, 50)))  # 7:50 AM: nothing yet
            self.assertIsNone(wati.due_slot(dt.datetime(2026, 12, 28, 10, 30)))  # 2:30 PM: too late for the 11 AM one
            self.assertEqual(wati.window_start(dt.datetime(2026, 12, 28, 4)), dt.datetime(2026, 12, 27, 7))  # the first one reaches back to last night

    def test_your_first_choice_roles_and_india_on_top(self):
        def row(title, score, country="India"):
            return {"id": title, "title": title, "company": "Fabrikam", "location": "Pune", "country": country, "ai_score": score, "url": "https://jobs.test/1"}
        found = [row("Production Engineer", 95), row("Sales Executive", 94), row("Business Consultant", 92, "United Arab Emirates"), row("Business Analyst", 88)]
        with mock.patch.object(db, "rows", lambda q: found if q.startswith("jobs") else []), mock.patch.object(db, "count", lambda q: 4):
            wati.summary(dt.datetime(2026, 12, 28, 6), "https://app.test")
        self.assertEqual(wati.LAST_REFS, ["Business Analyst", "Production Engineer", "Business Consultant"])

    def test_the_morning_summary_counts_every_application(self):
        eight = [{"title": "Business Analyst", "company": f"Company {i}", "status": "applied"} for i in range(8)]
        with mock.patch.object(db, "rows", lambda q: eight if "applied_at=gte" in q and "limit=8" in q else []), \
                mock.patch.object(db, "count", lambda q: 137 if "applied_at" in q else 412 if "applied" in q else 0), \
                mock.patch.object(db, "interviews_between", lambda a, b: []), mock.patch.object(db, "due_followups", lambda a: []):
            text = wati.daily_summary(NOW, "https://app.test")
        self.assertIn("Applied in the last 24 h: 137", text)
        self.assertIn("…and 129 more", text)
        self.assertIn("Applied *412*", text)


class Commands(Base):
    def chat(self, body, minutes_ago=20, **kw):
        ts = int((NOW - dt.timedelta(minutes=minutes_ago)).replace(tzinfo=dt.timezone.utc).timestamp())
        return {**dict(id=f"m{minutes_ago}", timestamp=ts, body=body, fromMe=False, **{"from": "917000012345@c.us"}), **kw}

    def run_it(self, chat, jobs, seen=()):
        server, posts, patches = self.server(chat=chat), [], []
        alerts = [{"refs": ["new1", "new2"], "sent_at": "2026-12-28T06:00:00+00:00"}, {"refs": ["old1", "old2"], "sent_at": "2026-12-28T03:00:00+00:00"}]

        def rows(q):
            if q.startswith("wa_commands"):
                return [{"msg_id": x} for x in seen]
            if q.startswith("wa_outbox"):
                return alerts
            wanted = q.split("id=in.(")[1].rstrip(")").split(",")
            return [j for j in jobs if j["id"] in wanted]
        with mock.patch.object(db, "rows", rows), mock.patch.object(db, "post", lambda p, r, *a: posts.append((p.split("?")[0], r))), \
                mock.patch.object(db, "patch", lambda p, r: patches.append((p, r))), mock.patch.object(db, "rpc"), \
                mock.patch.object(mailer, "_BLOCKED", set()):
            n = wati.handle_commands(NOW, "https://app.test")
        return n, server.sent, posts, patches

    def test_words(self):
        for body, want in [("apply 3", ("apply", [3])), ("Apply #2", ("apply", [2])), ("SKIP 1, 4 & 5", ("skip", [1, 4, 5])), ("apply 1 and 2", ("apply", [1, 2])),
                           ("help", ("help", [])), ("please apply 3", None), ("applying soon", None), ("", None)]:
            self.assertEqual(wati.parse(body), want, body)

    def test_apply_skip_and_no_address(self):
        jobs = [{"id": "new1", "title": "Business Analyst", "company": "Fabrikam", "emails": ["hr@fabrikam-parts.co"], "url": "https://jobs.test/1", "status": "new"},
                {"id": "new2", "title": "MIS Executive", "company": "Contoso", "emails": [], "url": "https://jobs.test/2", "status": "new"},
                {"id": "old1", "title": "Data Analyst", "company": "Litware", "emails": ["jobs@litware-data.co"], "url": "https://jobs.test/3", "status": "new"}]
        n, sent, posts, patches = self.run_it([self.chat("apply 1 2 7", 5)], jobs)
        self.assertEqual(n, 1)
        self.assertEqual([r["job_id"] for p, r in posts if p == "apply_requests"], ["new1"])
        self.assertIn("Applying: *Business Analyst*", sent[0])
        self.assertIn("https://jobs.test/2", sent[0])  # no HR address: the link to apply yourself
        self.assertIn("there's no 7", sent[0])
        n, sent, posts, patches = self.run_it([self.chat("skip 1", 90)], jobs)  # written before the newest alert: means the one before
        self.assertEqual(patches, [("jobs?id=eq.old1", {"status": "hidden"})])

    def test_only_you_and_only_once(self):
        jobs = [{"id": "new1", "title": "Business Analyst", "company": "Fabrikam", "emails": ["hr@fabrikam-parts.co"], "url": "u", "status": "new"}]
        for chat, seen in (([self.chat("apply 1", 5, fromMe=True)], ()), ([self.chat("apply 1", 5, **{"from": "917000099999@c.us"})], ()),
                           ([self.chat("apply 1", 5)], ("m5",)), ([self.chat("apply 1", 7 * 60)], ()), ([self.chat("good morning", 5)], ())):
            self.assertEqual(self.run_it(chat, jobs, seen)[:2], (0, []))
        self.assertEqual(self.run_it([self.chat("apply 1", 5, **{"from": "88000011112222@lid"})], jobs)[0], 1)  # WhatsApp's new kind of id, in your chat

    def test_a_command_sent_after_the_last_scan_of_the_evening_still_counts(self):
        longest = max(pace.next_in(h) for h in range(24) if not pace.resting("quick", h))
        self.assertGreater(wati.INBOX_HOURS, longest)


class Trouble(Base):
    def test_a_stopped_session_is_started_again(self):
        server = self.server(status="FAILED")
        self.assertEqual(wati.send("Hello"), (True, "WAHA sent it"))
        self.assertEqual((server.restarts, server.sent, wati.TROUBLE), (1, ["Hello"], ""))

    def test_an_unlinked_phone_is_told_once(self):
        server = self.server(status="SCAN_QR_CODE")
        ok, detail = wati.send("Hello")
        self.assertFalse(ok)
        self.assertIn("isn't linked", detail)
        self.assertEqual((server.restarts, server.sent), (0, []))  # a restart doesn't help there
        with mock.patch.object(db, "rows", lambda q: []):
            self.assertIn("pairing code", wati.trouble(NOW))
        with mock.patch.object(db, "rows", lambda q: [{"id": 1}]):  # told within the last 12 hours
            self.assertEqual(wati.trouble(NOW), "")

    def test_a_refused_message_is_never_sent_twice(self):
        server = self.server()
        with mock.patch.object(wati.requests, "request", lambda m, u, **k: Answer("oops", 500) if u.endswith("sendText") else server(m, u, **k)):
            ok, detail = wati.send("Hello")
        self.assertFalse(ok)
        self.assertIn("HTTP 500", detail)
        self.assertTrue(wati.TROUBLE)


class Pings(Base):
    def test_before_the_interview_whatever_the_scans_do(self):
        asked = []

        def between(a, b):
            asked.append((a, b))
            return [{"id": "j1", "interview_at": "2026-12-28T08:45:00+00:00", "title": "Business Analyst", "company": "Fabrikam", "interview_note": "Teams"}]
        server = self.server()
        with mock.patch.object(db, "interviews_between", between), mock.patch.object(db, "rows", lambda q: []), mock.patch.object(db, "post"), mock.patch.object(db, "rpc"):
            self.assertEqual(wati.interview_pings(NOW, "https://app.test", 3), 1)
            wati.interview_pings(NOW, "https://app.test")
        self.assertIn("INTERVIEW IN 155 MIN", server.sent[0])
        self.assertEqual([b for _, b in asked], [db.iso(NOW + dt.timedelta(minutes=210)), db.iso(NOW + dt.timedelta(minutes=90))])


if __name__ == "__main__":
    unittest.main()
