"""Security: nobody can get the app to email your phone number and salary by writing in a recruiter's name."""
import datetime as dt
import email
import unittest
from unittest import mock

from radar import bounces, db, mail_auth, replies

from .test_replies import World, app, message, read_as

ASK = "What is your current CTC, notice period and phone number?"
PASS = "mx.google.com; dkim=pass header.i=@fabrikam.example header.s=s1; spf=pass smtp.mailfrom=hr@fabrikam.example; dmarc=pass (p=REJECT) header.from=fabrikam.example"
FAIL = ("mx.google.com; spf=pass (google.com: domain of x@evil.example designates 1.2.3.4) smtp.mailfrom=x@evil.example; "
        "dmarc=fail (p=NONE sp=NONE dis=NONE) header.from=fabrikam.example")


def scan(m, **kw):
    return World([(m, "77")], [app(**kw)], read_as("details", ["Current CTC", "Notice period", "Phone number"]))


class Spoofing(unittest.TestCase):
    def left_to_you(self, m, **kw):
        w = scan(m, **kw)
        self.assertEqual(w.mails, [], "no mail may leave")
        self.assertEqual([p for p, _ in w.patched if p.startswith(("jobs?", "outbox?"))], [], "no job may change")
        self.assertEqual([r["state"] for r in w.saved.values()], ["needs_you"])
        self.assertEqual(w.found[0]["state"], "needs_you")

    def test_a_real_recruiter_is_still_answered(self):
        w = scan(message("hr@fabrikam.example", ASK, Authentication_Results=PASS))
        self.assertEqual([m["To"] for m in w.mails], ["hr@fabrikam.example"])
        self.assertIn("5 LPA", w.text())

    def test_a_reply_in_your_own_thread_is_answered_without_dkim(self):
        w = scan(message("hr@fabrikam.example", ASK, Authentication_Results="mx.google.com; spf=neutral smtp.mailfrom=hr@fabrikam.example",
                         In_Reply_To="<app-1@example.org>"))
        self.assertEqual(len(w.mails), 1)

    def test_forged_from(self):
        self.left_to_you(message("hr@fabrikam.example", ASK, Authentication_Results=FAIL))

    def test_forged_from_with_the_answer_going_elsewhere(self):
        self.left_to_you(message("hr@fabrikam.example", ASK, Authentication_Results=FAIL, Reply_To="x@evil.example"))

    def test_real_domain_but_the_answer_going_elsewhere(self):
        self.left_to_you(message("hr@fabrikam.example", ASK, Authentication_Results=PASS, Reply_To="x@evil.example"))

    def test_known_thread_but_the_answer_going_elsewhere(self):
        self.left_to_you(message("hr@fabrikam.example", ASK, In_Reply_To="<app-1@example.org>", Reply_To="hr.fabrikam@gmail.com"))

    def test_another_gmail_box_is_another_person(self):
        gmail = "mx.google.com; dkim=pass header.i=@gmail.com; dmarc=pass (p=NONE) header.from=gmail.com"
        self.left_to_you(message("fabrikam.hr@gmail.com", ASK, Authentication_Results=gmail, Reply_To="other@gmail.com"), to="fabrikam.hr@gmail.com")

    def test_no_result_from_gmail(self):
        m = message("hr@fabrikam.example", ASK)
        del m["Authentication-Results"]
        self.left_to_you(m)

    def test_a_forged_rejection_or_interview_changes_no_job(self):
        for kind in ("rejected", "in_person", "online"):
            w = World([(message("hr@fabrikam.example", "x", Authentication_Results=FAIL), "77")], [app()], read_as(kind))
            self.assertEqual((w.mails, [p for p, _ in w.patched if p.startswith("jobs?")]), ([], []), kind)


class Verdict(unittest.TestCase):
    def check(self, header, frm="hr@fabrikam.example"):
        return mail_auth.verified(message(frm, "x", Authentication_Results=header))

    def test_tricks(self):
        self.assertTrue(self.check(PASS))
        for bad in (FAIL, "evil.example; dmarc=pass header.from=fabrikam.example", "mx.google.com; none",
                    'mx.google.com; spf=pass smtp.mailfrom="x; dmarc=pass header.from=fabrikam.example"@evil.example; dmarc=fail header.from=fabrikam.example',
                    "mx.google.com; spf=pass (ok; dmarc=pass header.from=fabrikam.example) smtp.mailfrom=evil.example",
                    "mx.google.com; dkim=pass header.i=@notfabrikam.example", "mx.google.com; dkim=pass header.i=@fabrikam.example.evil.test"):
            self.assertFalse(self.check(bad), bad)

    def test_only_gmails_own_header_counts(self):
        m = message("hr@fabrikam.example", "x", Authentication_Results=FAIL)
        m["Authentication-Results"] = PASS  # one that came with the message sits below Gmail's
        self.assertFalse(mail_auth.verified(m))

    def test_two_senders(self):
        self.assertFalse(self.check(PASS, "hr@fabrikam.example, x@evil.example"))

    def test_same_company(self):
        self.assertTrue(mail_auth.aligned("hr.acme.co.in", "acme.co.in"))
        self.assertFalse(mail_auth.aligned("evil.co.in", "co.in"))
        self.assertFalse(mail_auth.aligned("evil.com", "com"))
        self.assertFalse(mail_auth.aligned("notacme.com", "acme.com"))


class Limit(unittest.TestCase):
    def test_three_answers_at_most_even_when_one_was_never_marked(self):
        old = [{"id": f"<{i}@m.example>", "job_id": "job-1", "kind": "details", "state": "answering", "received_at": "2026-12-26T05:00:00+00:00"} for i in range(3)]
        w = World([(message("hr@fabrikam.example", ASK), "77")], [app()], read_as("details", ["Current CTC"]), old=old)
        self.assertEqual(w.mails, [])


class LeftHalfDone(unittest.TestCase):
    """A scan was cut off after "answering": the Sent folder says whether the answer went out."""

    def test_the_sent_folder_decides(self):
        asked, marks = [], []

        class Box:
            def select(self, box, readonly=False):
                assert readonly
                return "OK", [b"1"]

            def search(self, charset, *args):
                asked.append(args)
                return "OK", [b"7" if "sent-one" in args[2] else b""]

            def fetch(self, nums, what):
                return "OK", [(b"7 (BODY", b"Date: Sun, 27 Dec 2026 22:26:12 +0400\r\n\r\n"), b")"]
        with mock.patch.object(db, "patch", lambda path, fields: marks.append(fields)):
            replies.settle(Box(), "Sent", [{"id": "<sent-one@m.example>"}, {"id": "<cut-off@m.example>"}])
        self.assertEqual(asked[0], ("HEADER", "In-Reply-To", '"<sent-one@m.example>"'))
        self.assertEqual([m["state"] for m in marks], ["answered", "needs_you"])
        self.assertTrue(marks[0]["answered_at"].startswith("2026-12-27T18:26:12"))


class Filters(unittest.TestCase):
    """What comes from outside stays one value in a database filter."""

    def url(self, path, amplify=True):
        env = {"AMPLIFY_BACKEND_URL": "https://db.example"} if amplify else {"AMPLIFY_BACKEND_URL": "", "SUPABASE_URL": "https://db.example"}
        with mock.patch.dict("os.environ", env):
            return db._url(path)

    def test_a_message_id_cannot_add_a_filter(self):
        from urllib.parse import parse_qsl, urlsplit
        for mid in ("<a@b.example>", "<a&state=eq.noted@b>", "<a%26b#c@d>", "<a=b,c)(@d>"):
            q = parse_qsl(urlsplit(self.url(f"replies?id=eq.{db.lit(mid)}")).query, keep_blank_values=True)
            self.assertEqual(q, [("id", "eq." + mid)])

    def test_marking_an_answer_finds_its_row(self):
        with mock.patch.object(db, "_send") as send, mock.patch.dict("os.environ", {"AMPLIFY_BACKEND_URL": "https://db.example"}):
            send.return_value = mock.Mock(status_code=204, text="")
            replies._mark({"id": "<CAF+x=1@mail.gmail.com>"}, {"state": "answered"})
            self.assertEqual(db._url(send.call_args[0][1]), "https://db.example/rest/replies?id=eq.%3CCAF%2Bx%3D1%40mail.gmail.com%3E")

    def test_a_bounce_cannot_add_a_filter(self):
        with mock.patch.object(db, "post"), mock.patch.object(db, "patch") as patch:
            bounces.block("a&state=neq.x@b.example", "gone", dt.datetime(2026, 12, 27))
            self.assertNotIn("&state=neq", patch.call_args[0][0])


if __name__ == "__main__":
    unittest.main()


class Bounces(unittest.TestCase):
    """Only a real bounce stops the app from writing to a recruiter."""
    GMAIL = "mx.google.com; dkim=pass header.i=@googlemail.com header.s=s1; spf=pass smtp.helo=x.google.com; dmarc=pass header.from=googlemail.com"
    MINE = {"<app-1@example.org>"}

    def bounce(self, sender, auth=None, quoted="", to="hr@fabrikam.example"):
        m = message(sender, f"The response was: address not found\nYour message wasn't delivered to {to} because it doesn't exist.\n{quoted}",
                    subject="Delivery Status Notification (Failure)", Authentication_Results=auth or "")
        self.assertEqual(bounces.failed_recipients(m), {to})
        return bounces.proven(m.as_bytes(), to, self.MINE)

    def test_real_ones_count(self):
        self.assertTrue(self.bounce("mailer-daemon@googlemail.com", self.GMAIL))
        self.assertTrue(self.bounce("postmaster@fabrikam.example", PASS))
        self.assertTrue(self.bounce("postmaster@mail.other.example", None, "Message-ID: <app-1@example.org>"))

    def test_fake_ones_do_not(self):
        self.assertFalse(self.bounce("mailer-daemon@googlemail.com"))
        self.assertFalse(self.bounce("mailer-daemon@googlemail.com", FAIL))
        self.assertFalse(self.bounce("mailer-daemon@evil.example", "mx.google.com; dkim=pass header.i=@evil.example; dmarc=pass header.from=evil.example"))
        self.assertFalse(self.bounce("mailer-daemon.x@gmail.com", "mx.google.com; dkim=pass header.i=@gmail.com; dmarc=pass header.from=gmail.com"))
        self.assertFalse(self.bounce("postmaster@evil.example", None, "Message-ID: <another@example.org>"))
        self.assertFalse(bounces.proven(message("postmaster@evil.example", "x").as_bytes(), "hr@fabrikam.example", set()))

    def test_a_delay_is_no_bounce(self):
        """Gmail's "Delivery incomplete" says that it goes on trying; its last word comes in a mail of its own."""
        def dsn(action, status):
            return email.message_from_string(
                'From: mailer-daemon@googlemail.com\nSubject: Delivery Status Notification\nMIME-Version: 1.0\n'
                'Content-Type: multipart/report; boundary="b"; report-type=delivery-status\n\n--b\nContent-Type: text/plain; charset="UTF-8"\n\n'
                'There was a problem delivering your message to hr@fabrikam.example.\n--b\nContent-Type: message/delivery-status\n\n'
                'Reporting-MTA: dns; googlemail.com\n\nFinal-Recipient: rfc822; hr@fabrikam.example\n'
                f'Action: {action}\nStatus: {status}\n\n--b--\n')
        self.assertEqual(bounces.failed_recipients(dsn("delayed", "4.4.2")), set())
        self.assertEqual(bounces.failed_recipients(dsn("failed", "5.1.1")), {"hr@fabrikam.example"})

    def test_a_fake_one_blocks_nobody(self):
        """The whole check, with a mailbox that holds one real and one fake bounce."""
        real = message("mailer-daemon@googlemail.com", "Your message wasn't delivered to gone@fabrikam.example because", Authentication_Results=self.GMAIL)
        fake = message("mailer-daemon@googlemail.com", "Your message wasn't delivered to hr@fabrikam.example because", Authentication_Results=FAIL)
        imap = mock.Mock()
        imap.select.return_value = ("OK", [b"2"])
        imap.search.side_effect = [("OK", [b"1 2"]), ("OK", [b""])]
        imap.fetch.side_effect = [("OK", [(b"1", real.as_bytes())]), ("OK", [(b"2", fake.as_bytes())])]
        rows = [{"to_email": "hr@fabrikam.example", "message_id": "<app-1@example.org>"}, {"to_email": "gone@fabrikam.example", "message_id": None}]
        with mock.patch.object(bounces.imaplib, "IMAP4_SSL", return_value=imap), mock.patch("radar.mailer.creds", return_value=("me", "pw")), \
             mock.patch.object(db, "rows", side_effect=lambda q: rows if q.startswith("outbox") else []), mock.patch.object(bounces, "block") as block:
            self.assertEqual(bounces.check(dt.datetime(2026, 12, 27, tzinfo=dt.timezone.utc)), ["gone@fabrikam.example"])
        self.assertEqual(block.call_count, 1)
