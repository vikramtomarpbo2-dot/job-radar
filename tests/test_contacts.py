import unittest
from unittest import mock

from radar import company_site as cs, process
from radar.models import Job
from radar import mailer, web_search


class CompanySite(unittest.TestCase):
    def setUp(self):
        p = mock.patch.object(mailer, "_BLOCKED", set())
        p.start()
        self.addCleanup(p.stop)

    def test_names(self):
        self.assertEqual(cs.guesses("Fabrikam Industries Pvt Ltd")[:3], ["fabrikamindustries.com", "fabrikamindustries.in", "fabrikamindustries.co.in"])
        self.assertEqual(cs.guesses("Global Services Ltd"), [])  # nothing that is their own

    def test_addresses(self):
        page = '<a href="mailto:HR@fabrikam.co.in">Mail</a> <p>careers [at] fabrikam [dot] co [dot] in</p><img src="logo@2x.png">'
        self.assertIn("hr@fabrikam.co.in", cs.addresses(page))
        self.assertFalse(any(a.endswith(".png") for a in cs.addresses(page)))

    def test_hiring_address_first_and_only_theirs(self):
        best = cs.pick(["info@fabrikam.co.in", "careers@fabrikam.co.in", "sales@fabrikam.co.in", "hr@webdesigner.com"], "fabrikam.co.in", "Fabrikam")
        self.assertEqual(best["email"], "careers@fabrikam.co.in")
        self.assertIsNone(cs.pick(["hr@webdesigner.com", "sales@fabrikam.co.in"], "fabrikam.co.in", "Fabrikam"))
        self.assertEqual(cs.pick(["fabrikam2015@gmail.com", "fabrikam.hr@gmail.com", "someone@gmail.com"], "fabrikam.in", "Fabrikam")["email"], "fabrikam.hr@gmail.com")
        self.assertEqual(cs.pick(["sales@fabrikam.in", "fabrikam2015@gmail.com"], "fabrikam.in", "Fabrikam")["email"], "fabrikam2015@gmail.com")

    def test_a_page_that_is_not_theirs(self):
        filler = "We make parts for cars and trucks. " * 10
        self.assertTrue(cs.is_theirs("Fabrikam Industries", f"<h1>Fabrikam Industries</h1>{filler}"))
        self.assertFalse(cs.is_theirs("Fabrikam Industries", f"<h1>Fabrikam Bakery</h1>{filler}"))
        self.assertFalse(cs.is_theirs("Fabrikam Industries", f"<h1>Fabrikam Industries</h1>This domain is for sale {filler}"))

    def test_find(self):
        filler = "Fabrikam Industries makes parts for cars and trucks. " * 10
        pages = {"https://fabrikamindustries.com": f'{filler}<a href="/careers">Careers</a> info@fabrikamindustries.com',
                 "https://fabrikamindustries.com/careers": "Send your CV to jobs@fabrikamindustries.com"}
        with mock.patch.object(cs, "_get", lambda url, timeout=7: (url, pages[url]) if url in pages else ("", "")), mock.patch.object(cs.usage, "hit"):
            site, contact, phone = cs.find("Fabrikam Industries Pvt Ltd")
            self.assertEqual((site, contact["email"]), ("fabrikamindustries.com", "jobs@fabrikamindustries.com"))
            self.assertEqual(cs.find("Tailspin Toys"), (None, None, None))

    def test_a_searched_site_must_carry_the_name(self):
        self.assertTrue(cs.host_fits("Hygienic Example Institute", "heiindia.com"))
        self.assertTrue(cs.host_fits("Fabrikam Pharmatech Pvt Ltd", "fabrikamppl.com"))
        self.assertFalse(cs.host_fits("Lagoon Retail Private Limited", "somejobsite.com"))
        self.assertEqual(cs.find("Leading Manufacturing company founded in 1966"), (None, None, None))

    def test_hiring_posts(self):
        rows = [{"title": "We are hiring Mechanical Engineer in Pune", "snippet": "Send CV to hr@fabrikam.co.in", "link": "https://www.linkedin.com/posts/x"},
                {"title": "Tips for Mechanical Engineers", "snippet": "hello@blog.example", "link": "https://blog.example"},
                {"title": "Hiring nurses", "snippet": "hr@clinic.co.in", "link": "https://x.example"}]
        with mock.patch.object(web_search, "search", lambda q, **k: rows):
            jobs = web_search.hiring_posts({"search": {"roles": ["Mechanical Engineer"]}}, 0)
        self.assertEqual([(j.title, j.emails, j.source) for j in jobs], [("Mechanical Engineer · hiring post", ["hr@fabrikam.co.in"], "LinkedIn post")])

    def test_plain_search_words(self):
        q = web_search._plain('site:linkedin.com/posts ("hiring" OR "vacancy") "Quality Engineer" (Delhi OR Noida)')
        self.assertFalse(set('"()') & set(q) or "site:" in q or " OR " in q)
        self.assertIn("Quality Engineer", q)


class FromPostings(unittest.TestCase):
    def test_words_stuck_to_an_address(self):
        for text, want in [("mail hr@fabrikam-parts.comor call", "hr@fabrikam-parts.com"), ("to hr@fabrikam.co.inor", "hr@fabrikam.co.in"), ("jobs@contoso.comMobile 98", "jobs@contoso.com"),
                           ("cv@contoso.com.Regards", "cv@contoso.com"), ("hr@contoso.inSubject", "hr@contoso.in"), ("hr@contoso.com.sa", "hr@contoso.com.sa"),
                           ("hr@contoso.org.in", "hr@contoso.org.in"), ("a@contoso.company", "a@contoso.company"), ("a@contoso.info", "a@contoso.info"),
                           ("HR@CONTOSO.CO.IN", "hr@contoso.co.in"), ("hr [at] contoso [dot] com", "hr@contoso.com")]:
            self.assertEqual(process.emails(text), [want], text)

    def test_symbols_around_a_title(self):
        for title, want in [("#*D2C Business Analyst*#", "D2C Business Analyst"), ("** MIS Executive !!", "MIS Executive"), ("C# Developer", "C# Developer"), ("Analyst #2", "Analyst #2")]:
            j = Job(title=title)
            process.enrich(j)
            self.assertEqual(j.title, want)


if __name__ == "__main__":
    unittest.main()
