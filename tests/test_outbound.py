"""One limit over everything the mailbox sends, and what happens when Gmail or a recruiter says stop. Invented addresses."""
import datetime as dt
import smtplib
import unittest
from unittest import mock

from radar import ai, bounces, db, mailer, notify, outbound, replies, usage

from .sample import PROFILE

NOW = dt.datetime(2026, 12, 29, 5, 5)  # Tuesday, 10:35 AM in India


class Limits(unittest.TestCase):
    def test_which_errors_are_about_the_mailbox(self):
        say = outbound.why_enough
        self.assertEqual(say(smtplib.SMTPDataError(550, b"5.4.5 Daily user sending limit exceeded")), "limit")
        self.assertEqual(say(smtplib.SMTPSenderRefused(421, b"4.7.0 Try again later, closing connection.", "a@example.org")), "slow")
        self.assertEqual(say(smtplib.SMTPRecipientsRefused({"x@parts.co": (550, b"5.4.5 Daily user sending limit exceeded")})), "limit")
        self.assertEqual(say(smtplib.SMTPRecipientsRefused({"x@parts.co": (550, b"5.1.1 The email account that you tried to reach does not exist")})), "")
        self.assertEqual(say(smtplib.SMTPDataError(552, b"5.7.0 This message was blocked because its content presents a potential security issue")), "")

    def test_a_pause_between_mails_a_new_connection_and_the_end_of_the_scan(self):
        first, second, waits = mock.Mock(), mock.Mock(), []
        first.send_message.side_effect = [None, smtplib.SMTPServerDisconnected("closed")]
        with mock.patch.object(outbound.time, "sleep", waits.append):
            box = outbound.Mailbox(mock.Mock(side_effect=[first, second]))
            box.send_message("a")
            box.send_message("b")
        self.assertEqual(len(waits), 1)
        self.assertTrue(outbound.PAUSE[0] <= waits[0] <= outbound.PAUSE[1])
        second.send_message.assert_called_once_with("b")
        late = outbound.Mailbox(mock.Mock(), until=0.0)
        with self.assertRaises(outbound.Enough):
            late.send_message("c")

    def test_room_counts_everything_sent(self):
        sizes = {"outbox?select=job_id&sent_at": 250, "outbox?select=job_id&followup_at": 60, "replies": 5}
        pause = [{}]

        def rows(q):
            if q.startswith("settings"):
                return pause
            n = next(v for k, v in sizes.items() if q.startswith(k))
            return [{}] * n if q.endswith("offset=0") else []
        with mock.patch.object(db, "rows", rows):
            self.assertEqual(outbound.room(NOW), outbound.A_DAY - 315)
            pause[0] = {"mail_paused_until": "2026-12-29T09:00:00+00:00"}
            self.assertEqual(outbound.room(NOW), 0)
            pause[0] = {"mail_paused_until": "2026-12-29T04:00:00+00:00"}
            self.assertEqual(outbound.room(NOW), 85)

    def test_bounces_slow_it_down(self):
        def sent(n, bad, days_ago=1):
            at = (NOW - dt.timedelta(days=days_ago)).isoformat() + "+00:00"
            return [{"sent_at": at, "error": "Bounced: address not found" if i < bad else None} for i in range(n)]
        self.assertEqual(outbound.allowance(sent(150, 5), NOW), 200)
        self.assertEqual(outbound.allowance(sent(150, 12), NOW), 150)  # 8%: no growth
        self.assertEqual(outbound.allowance(sent(150, 20), NOW), 50)   # 13%: back to a few
        self.assertEqual(outbound.allowance(sent(10, 5), NOW), 100)    # too few to judge

    def test_domains_that_take_no_mail(self):
        answers = {("gone.co", "MX"): {"Status": 3}, ("parts.co", "MX"): {"Status": 0, "Answer": [{"type": 15, "data": "10 mx.parts.co."}]},
                   ("nomail.co", "MX"): {"Status": 0, "Answer": [{"type": 15, "data": "0 ."}]}, ("site.co", "MX"): {"Status": 0}, ("site.co", "A"): {"Status": 0, "Answer": [{"type": 1, "data": "1.2.3.4"}]}}

        def get(url, params=None, timeout=0):
            return mock.Mock(json=lambda: answers[params["name"], params["type"]])
        with mock.patch.object(outbound.requests, "get", get), mock.patch.dict(outbound._dns, {}, clear=True):
            self.assertEqual([outbound.takes_mail(f"hr@{d}") for d in ("gone.co", "parts.co", "nomail.co", "site.co")], [False, True, False, True])
        with mock.patch.object(outbound.requests, "get", side_effect=outbound.requests.ConnectionError), mock.patch.dict(outbound._dns, {}, clear=True):
            self.assertTrue(outbound.takes_mail("hr@parts.co"))


class WhenGmailSaysStop(unittest.TestCase):
    def test_the_rest_of_the_queue_keeps_its_turn(self):
        smtp, saved = mock.Mock(), []
        smtp.send_message.side_effect = [None, smtplib.SMTPDataError(550, b"5.4.5 Daily user sending limit exceeded"), None]
        queue = [{"job_id": f"j{i}", "to_email": f"hr@own{i}-parts.co", "subject": "S", "body": "B", "mode": "manual", "attempts": 0,
                  "jobs": {"title": "Business Analyst", "company": f"Own {i}", "status": "new", "country": "India"}} for i in range(3)]

        def rows(q):
            return queue if q.startswith("outbox?select=job_id,to_email") else [dict(PROFILE)] if q.startswith("profile") else []
        with mock.patch.object(db, "rows", rows), mock.patch.object(db, "post"), mock.patch.object(db, "patch", lambda p, b: saved.append((p, b))), \
                mock.patch.object(mailer, "creds", lambda: ("asha@example.org", "x" * 16)), mock.patch.object(mailer, "_login", lambda now: (smtp, "")), \
                mock.patch.object(mailer, "_BLOCKED", set()), mock.patch.object(notify, "add"), mock.patch.object(usage, "hit"):
            _, warning = mailer.deliver(NOW, {"cv_mode": "uploaded"})
        self.assertEqual(smtp.send_message.call_count, 2)
        self.assertEqual([b["state"] for p, b in saved if p.startswith("outbox")], ["sent"])  # nothing failed, no attempt counted
        self.assertTrue(any("mail_paused_until" in b for _, b in saved))
        self.assertIn("daily limit", warning)


class WhenTheyDoNotWantMails(unittest.TestCase):
    def test_never_written_to_again(self):
        saved = []
        for text, stop in [("Please do not send us any emails.", True), ("Kindly remove my email from your list", True), ("You have the wrong person, I left the company", True),
                           ("Please don't hesitate to share your resume", False), ("Send us your CV and don't forget the salary slip", False)]:
            self.assertEqual(bool(replies.STOP.search(text)), stop, text)
        m = {"id": "<1>", "from": "Priya@parts.co", "from_name": "Priya", "subject": "Re", "body": "Stop emailing me.", "at": NOW, "robot": False,
             "app": {"job_id": "j1", "jobs": {"title": "Business Analyst", "company": "Parts", "status": "applied"}}}
        with mock.patch.object(ai, "_generate", side_effect=RuntimeError):
            info = replies.understand(m)
        self.assertEqual(info["kind"], "rejected")
        with mock.patch.object(db, "patch", lambda p, b: saved.append((p, b))), mock.patch.object(db, "post", lambda p, b, prefer=None: saved.append((p, b))):
            replies._job_update(m, info, NOW, None)
        self.assertIn(("jobs?id=eq.j1", {"status": "rejected"}), saved)
        self.assertTrue(any(p.startswith("email_blocklist") and b["email"] == "priya@parts.co" and b["source"] == "opt_out" for p, b in saved))
        self.assertTrue(callable(bounces.leave_alone))


if __name__ == "__main__":
    unittest.main()
