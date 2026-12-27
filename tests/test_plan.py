"""Which searches run in a day, and how deep."""
import unittest

from radar import plan, sources

SEARCH = {"roles": ["Production Engineer", "Design Engineer", "MIS Executive"] + [f"Role {i}" for i in range(27)], "skills": ["Excel"], "posted_days": 2, "max_experience": 3,
          "locations": [{"country": "India", "city": "", "weight": 2}, {"country": "India", "city": "Pune", "weight": 4}, {"country": "India", "city": "Surat", "weight": 0.5},
                        {"country": "UAE", "city": "", "weight": 0.5}]}
CFG = {"search": SEARCH, "jobspy": {"sites": ["indeed", "linkedin", "naukri", "bayt"], "workers": 3, "results_per_search": 50}, "scale": {"enabled": True}}


class Plan(unittest.TestCase):
    def test_every_term_across_india_once_a_day(self):
        jp = plan.build(CFG, 5, 5, scale=True)["jobspy"]
        asks = [s for s in jp["searches"] if s["term"].startswith('"')]
        wide = [s for s in jp["searches"] if s.get("want") and s not in asks]
        self.assertEqual(sorted(s["term"] for s in wide), sorted(plan.terms(SEARCH)))
        self.assertEqual({s["location"]["name"] for s in wide + asks}, {"India"})
        self.assertEqual(len(jp["searches"]) - len(wide) - len(asks), plan.SCALE_BUDGET["jobspy"])
        self.assertEqual(plan.coverage(CFG, True)["jobspy"]["per_day"], len(jp["searches"]))
        self.assertFalse(any(s["location"]["name"] == "India" for s in jp["searches"] if not s.get("want")))  # not a second time among the cities

    def test_postings_that_say_where_to_write(self):
        found = plan.build(CFG, 5, 5, scale=True)["jobspy"]["searches"]
        hours = {}
        for i, s in enumerate(found):
            if s["term"].startswith('"'):
                self.assertEqual(s["sites"], ["indeed"])
                hours.setdefault(s["term"], []).append(i % 24)
        self.assertEqual(len(hours), len(plan.CONTACT))
        self.assertTrue(all(len(h) == 2 and (h[1] - h[0]) % 24 == 12 for h in hours.values()))  # twice a day, twelve hours apart

    def test_other_boards_get_every_term(self):
        c = plan.build(CFG, 5, 5, scale=True)
        self.assertEqual(c["boards"]["searches"]["foundit"], plan.terms(SEARCH))
        self.assertEqual(c["boards"]["searches"]["amazon"][0], "MIS Executive")  # a small board gets the roles to go for first
        self.assertEqual((c["boards"]["slots"], c["careers"]["slots"], c["boards"]["max_experience"]), (24, 24, 3))
        gulf = dict(CFG, search=dict(SEARCH, locations=[{"country": "UAE", "city": "", "weight": 1}]))
        self.assertNotIn("boards", plan.build(gulf, 5, 5, scale=True))  # these boards are about India

    def test_a_rare_place_looks_back_further(self):
        few = dict(CFG, jobspy=dict(CFG["jobspy"], daily=50))
        back = {s["location"]["name"]: s["hours"] for s in plan.build(few, 5, 5, scale=True)["jobspy"]["searches"] if s.get("hours")}
        self.assertEqual(back["Pune, India"], 60)  # its 40 searches a day cover all 32 turns
        self.assertEqual(back["Surat, India"], 168)

    def test_what_the_search_library_is_asked(self):
        jp = plan.build(CFG, 5, 5, scale=True)["jobspy"]
        term, loc, sites, want, back = next(s for s in sources._jobspy_searches(jp) if not s[0].startswith('"'))
        self.assertEqual((loc["name"], sites, want["indeed"], back), ("India", ["indeed", "linkedin", "naukri"], 1000, None))
        near = {s[1]["name"]: s[2] for s in sources._jobspy_searches(jp) if not s[3]}
        self.assertEqual(near, {"Pune, India": ["indeed", "linkedin", "naukri"], "Surat, India": ["indeed", "naukri"], "United Arab Emirates": ["indeed", "linkedin", "bayt"]})

    def test_naukri_credit_is_spread_over_the_days_left(self):
        self.assertEqual(sources._naukri_share(1.79, 5, 9, 0.9, 12), 31)
        self.assertEqual(sources._naukri_share(0, 5, 31, 0.9, 12), 15)
        self.assertEqual(sources._naukri_share(4.4, 5, 1, 0.9, 1), 100)


if __name__ == "__main__":
    unittest.main()
