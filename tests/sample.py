"""An invented candidate and invented jobs for the tests (this repo is public: no real people, companies or addresses)."""
from types import SimpleNamespace

CV = """Asha Example
Business Consultant | Mechanical Engineer

EXPERIENCE
Business Consultant – Northwind Consulting | Jun 2024 – Present
Consulting for manufacturing clients
- Built Excel and Power BI dashboards for 3 plants and cut reporting time by 40%.
- Ran Lean Six Sigma and Kaizen workshops for 25 shop-floor staff.
- Prepared PowerPoint reviews for plant management every month.
- Mapped material flow and proposed a new dispatch plan.
Production Intern – Contoso Motors | Jan 2024 – May 2024
- Tracked daily production and scrap in Excel.
- Wrote work instructions for 2 assembly lines.

PROJECTS
Inventory dashboard
- Excel dashboard for a steel yard, with stock ageing.

EDUCATION
B.Tech Mechanical Engineering, Example Institute of Technology, 2024

CERTIFICATIONS
Lean Six Sigma Green Belt
"""
PROFILE = {
    "full_name": "Asha Example", "headline": "Business Consultant | Mechanical Engineer", "location": "Sohar, Oman (open to relocate)",
    "email": "asha@example.org", "phone": "+968 0000 0000", "linkedin": "https://www.linkedin.com/in/asha-example",
    "summary": "Mechanical engineer working as a business consultant for manufacturing plants.",
    "skills": ["Excel", "Power BI", "PowerPoint", "Lean Six Sigma", "Kaizen", "Production planning", "Data analysis"],
    "experience_years": 3, "cv_text": CV,
    "autofill": {"degree": "B.Tech", "branch": "Mechanical Engineering", "grad_year": "2024", "notice_days": 15, "current_ctc_lpa": 5,
                 "expected_ctc_lpa": 7.5, "total_exp_years": 2.5, "current_company": "Northwind Consulting", "current_title": "Business Consultant",
                 "relocate": True, "languages": "English, Hindi"},
}


def job(title, description="", score=50, **kw):
    base = dict(title=title, description=description, flags=[], ai_score=score, nationality_restricted=False, min_experience=None, salary="",
                company="Fabrikam Industries", location="Pune, India", country="India", emails=["hr@fabrikam.example"], uid=title)
    return SimpleNamespace(**{**base, **kw})
