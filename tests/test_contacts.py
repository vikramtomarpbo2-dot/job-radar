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

    def test_only_what_a_visitor_sees(self):
        hidden = """<form><input type="hidden" name="to" value="careers@fabrikam.in"></form><!-- <a href="mailto:hr@fabrikam.in">Mail</a> -->
            <script>var to = "jobs@fabrikam.in";</script><template>cv@fabrikam.in</template><span style="display: none">trap@fabrikam.in</span>
            <div data-mail="apply@fabrikam.in">Write to career@fabrikam.in</div>"""
        self.assertEqual(cs.addresses(hidden), ["career@fabrikam.in"])
        self.assertEqual(cs.addresses('<a href="mailto:%20HR@fabrikam.in?subject=Job">Apply</a>'), ["hr@fabrikam.in"])
        self.assertEqual(cs.addresses('<a href="&#109;ailto:h&#114;&#64;fabrikam.in">h&#114;&#64;fabrikam.in</a>'), ["hr@fabrikam.in"])

    def test_cloudflare_hides_them_only_from_robots(self):
        code = "2a" + "".join(f"{ord(c) ^ 0x2a:02x}" for c in "hr@fabrikam.in")
        self.assertEqual(cs.addresses(f'<span class="__cf_email__" data-cfemail="{code}">[email&#160;protected]</span>'), ["hr@fabrikam.in"])
        self.assertEqual(cs.addresses(f'<a href="/cdn-cgi/l/email-protection#{code}">Mail us</a>'), ["hr@fabrikam.in"])

    def test_a_warning_about_fake_recruiters(self):
        page = "Beware of fraud. These are not ours: fabrikam.recruiter@gmail.com, jobs@fabrikam-careers.com. Report them to info@fabrikam.in."
        self.assertEqual(cs.pick(cs.addresses(page), "fabrikam.in", "Fabrikam")["email"], "info@fabrikam.in")
        self.assertIn("fabrikam.recruiter@gmail.com", cs.addresses("Send your CV to fabrikam.recruiter@gmail.com"))

    def test_own_domain_before_a_free_mailbox(self):
        self.assertEqual(cs.pick(["fabrikam@gmail.com", "info@fabrikam.in"], "fabrikam.in", "Fabrikam")["email"], "info@fabrikam.in")
        self.assertEqual(cs.pick(["fabrikam.hr@gmail.com", "info@fabrikam.in"], "fabrikam.in", "Fabrikam")["email"], "fabrikam.hr@gmail.com")
        self.assertIsNone(cs.pick(["cv.capitalplacement@gmail.com"], "fabrikamplacement.com", "Fabrikam Placement"))  # "placement" is everybody's word

    def test_which_ones_often_turn_out_dead(self):
        self.assertEqual([cs.unproven(a) for a in ("careers@fabrikam.in", "fabrikam@gmail.com", "hr@fabrikam.in", "hr.apac@fabrikam.in", "hrd@fabrikam.in", "info@fabrikam.in")],
                         [True, True, False, False, False, False])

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
        self.assertFalse(cs.is_theirs("National Institute of Example Studies", f"<h1>National Institute</h1>{filler}"))  # words anybody could have

    def test_find(self):
        filler = "Fabrikam Industries makes parts for cars and trucks. " * 10
        pages = {"https://fabrikamindustries.com": f'{filler}<a href="/careers">Careers</a> info@fabrikamindustries.com',
                 "https://fabrikamindustries.com/careers": "Send your CV to jobs@fabrikamindustries.com"}
        with mock.patch.object(cs, "_get", lambda url, timeout=7: (url, pages[url]) if url in pages else ("", "")), mock.patch.object(cs.usage, "hit"):
            site, contact, phone = cs.find("Fabrikam Industries Pvt Ltd")
            self.assertEqual((site, contact["email"]), ("fabrikamindustries.com", "jobs@fabrikamindustries.com"))
            self.assertEqual(cs.find("Tailspin Toys"), (None, None, None))
            pages["https://fabrikamgases.com"] = "Fabrikam Gases sells oxygen and argon in cylinders. " * 10 + "hr@fabrikamgases.com"
            self.assertEqual(cs.find("Fabrikam Specialty Gases"), (None, None, None))
            self.assertEqual(cs.find("Fabrikam Specialty Gases", known="fabrikamgases.com")[1]["email"], "hr@fabrikamgases.com")
            self.assertEqual(cs.find("Moon Pharma", known="examplepharmajobs.com"), (None, None, None))

    def test_a_namesake_abroad_gets_no_application(self):
        """A firm with exactly the same name in a country where you don't look: nothing on its website names a place here."""
        about = "Contoso USA builds bridges between software makers in the U.S. and Japan. " * 10
        pages = {"https://contosousa.com": f'{about}<a href="/contact">Contact</a> info@contosousa.com', "https://contosousa.com/contact": "Boston and Tokyo. info@contosousa.com"}
        with mock.patch.object(cs, "_get", lambda url, timeout=7: (url, pages[url]) if url in pages else ("", "")), mock.patch.object(cs.usage, "hit"):
            self.assertEqual(cs.find("Contoso USA"), ("contosousa.com", None, None))
            for contact in ("Offices in Boston and Hyderabad. info@contosousa.com", "Call +91 40 2712 3456 info@contosousa.com", "Our office in Muscat"):
                pages["https://contosousa.com/contact"] = contact
                self.assertEqual(cs.find("Contoso USA")[1]["email"], "info@contosousa.com", contact)
            pages["https://contosousa.com/contact"] = "Boston and Tokyo. Applications: careers@contosousa.com"  # a hiring inbox passes a CV on
            self.assertEqual(cs.find("Contoso USA")[1]["email"], "careers@contosousa.com")
            pages["https://tailspintoys.in"] = "Tailspin Toys makes wooden toys for children. " * 10 + "info@tailspintoys.in"  # its address says where it is
            self.assertEqual(cs.find("Tailspin Toys")[1]["email"], "info@tailspintoys.in")

    def test_a_searched_site_must_carry_the_name(self):
        self.assertTrue(cs.host_fits("Hygienic Example Institute", "heiindia.com"))
        self.assertTrue(cs.host_fits("Fabrikam Pharmatech Pvt Ltd", "fabrikamppl.com"))
        self.assertFalse(cs.host_fits("Lagoon Retail Private Limited", "somejobsite.com"))
        self.assertFalse(cs.host_fits("Fabrikam Placement", "exampleplacement.com"))  # a directory that lists them
        self.assertFalse(cs.host_fits("Moon Pharma", "examplepharmajobs.com"))
        self.assertTrue(cs.host_fits("Moon Pharma", "moonpharma.com"))
        self.assertTrue(cs.host_fits("Fabrikam Steel", "careers.fabrikamsteel.co.in"))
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

    def test_a_word_stuck_before_an_address(self):
        for text, want in [("may share their CV tohr@contoso.com Please mention", "hr@contoso.com"), ("CV toHR2@contoso.com", "hr2@contoso.com"), ("emailcareers@contoso.com", "careers@contoso.com"),
                           ("tom@contoso.com", "tom@contoso.com"), ("tohrani@contoso.com", "tohrani@contoso.com"), ("mail to hr@contoso.com", "hr@contoso.com"), ("mail@contoso.com", "mail@contoso.com")]:
            self.assertEqual(process.emails(text), [want], text)
        self.assertFalse(mailer.usable("tohr@contoso.com"))  # saved with a job before this rule
        self.assertTrue(mailer.usable("tohrani@contoso.com"))

    def test_a_pattern_is_no_address(self):
        self.assertEqual(process.emails('Legitimate recruiting mails come from accounts formatted as " name@contoso.com " email address.'), [])
        self.assertEqual(process.emails("We write from firstname.lastname@contoso.com only. CV to hr@contoso.com"), ["hr@contoso.com"])
        for local in ("name", "yourname", "your.name", "first.last", "firstname_lastname", "firstname", "username", "youremail", "someone", "xyz"):
            self.assertFalse(mailer.usable(f"{local}@contoso.com"), local)
        for local in ("hr", "mail", "email", "info", "vinay", "naman", "lastra", "firstsource.hr", "hrteam"):
            self.assertTrue(mailer.usable(f"{local}@contoso.com"), local)

    def test_a_domain_in_a_safety_notice_is_no_address(self):
        self.assertEqual(process.emails("Always verify that email communications come from an @ contoso.com address."), [])
        self.assertEqual(process.emails("All official communications will come from an @contoso.com email address."), [])
        self.assertFalse(mailer.usable("an@contoso.com"))  # saved with a job before this rule
        self.assertTrue(all(mailer.usable(f"{n}@contoso.com") for n in ("ana", "ian", "theo", "anita")))
        self.assertEqual(process.emails("Our recruiters write from official @ contoso.com only. CV to hr @ contoso.com"), ["hr@contoso.com"])
        self.assertEqual(process.emails("Send your CV to asha @ contoso.com"), ["asha@contoso.com"])

    def test_the_inbox_for_help_with_applying_gets_no_application(self):
        for text in ("Individuals seeking an accommodation for the application or interview process should email Benefits@contoso.com .",
                     "You may request a reasonable accommodation because of your disability by sending an email to asha@contoso.com",
                     "If you need an accommodation during the hiring process, write to help.us@contoso.com"):
            self.assertEqual(process.emails(text), [], text)
        for text, want in [("Free accommodation in Muscat and transport. Contact asha@contoso.om", "asha@contoso.om"),
                           ("Salary 300 OMR, accommodation provided. Mail asha@contoso.om", "asha@contoso.om"),
                           ("Reasonable accommodation is available on request. Send your CV to asha@contoso.com", "asha@contoso.com"),
                           ("Reasonable accommodation is available: careers@contoso.com", "careers@contoso.com"),
                           ("We hire without regard to age, race or disability. Contact asha@contoso.com", "asha@contoso.com")]:
            self.assertEqual(process.emails(text), [want], text)
        self.assertFalse(mailer.usable("benefits@contoso.com"))
        self.assertTrue(mailer.usable("hr@contoso.com"))

    def test_symbols_around_a_title(self):
        for title, want in [("#*D2C Business Analyst*#", "D2C Business Analyst"), ("** MIS Executive !!", "MIS Executive"), ("C# Developer", "C# Developer"), ("Analyst #2", "Analyst #2")]:
            j = Job(title=title)
            process.enrich(j)
            self.assertEqual(j.title, want)


if __name__ == "__main__":
    unittest.main()
