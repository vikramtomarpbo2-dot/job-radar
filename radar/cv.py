"""A one-page CV tailored to a job (Settings → Auto-apply → "AI-tailored CV for each job").

Gemini reorganises the CV text from your Profile for the job: a matched summary, the most relevant skills first,
and the experience/project bullets that fit. It may only reword facts already in the CV; nothing is invented.
The result is drawn as a clean PDF with fpdf2. Any failure returns None, and your uploaded CV is attached instead.
"""
import json
import logging
import os
import re

from . import ai

log = logging.getLogger("radar")
FONT_DIRS = ["/usr/share/fonts/truetype/dejavu", "/data/data/com.termux/files/usr/share/fonts/TTF"]

PROMPT = """Rewrite this candidate's CV as a one-page CV tailored to the job below.
STRICT RULES: use only facts that appear in the CV text (names, employers, dates, numbers, degrees, tools). Never invent
experience, employers, numbers or certificates. You may reorder, shorten and reword, and choose which bullets to keep.
Put the skills and bullets most relevant to the job first. Keep it to what fits on one A4 page.

Return JSON:
{{"name": "", "headline": "<6-10 words matched to the job>", "contact": ["phone", "email", "city", "linkedin"],
 "summary": "<2-3 sentences matched to the job>",
 "skills": ["<up to 14, most relevant first>"],
 "experience": [{{"role": "", "org": "", "dates": "", "bullets": ["<max 4, max 22 words each>"]}}],
 "projects": [{{"name": "", "bullets": ["<max 2>"]}}],
 "education": [{{"degree": "", "school": "", "dates": "", "detail": ""}}],
 "certifications": [""]}}

JOB: {title} at {company}
WHAT THEY WANT: {description}

CANDIDATE PROFILE
{profile}"""


def content(job: dict, profile: dict) -> dict:
    raw = ai._generate(PROMPT.format(title=job.get("title", ""), company=job.get("company") or "the company",
                                     description=(job.get("description") or "")[:2500] or job.get("title", ""),
                                     profile=ai._profile_text(profile)), deadline_s=90, kind="write")
    data = json.loads(re.sub(r"^```(?:json)?|```$", "", raw.strip()))
    if not isinstance(data, dict) or not (data.get("experience") or data.get("education")):
        raise ValueError("incomplete CV")
    data["name"] = profile.get("full_name") or data.get("name") or ""
    contact = [profile.get(k) for k in ("phone", "email", "location", "linkedin") if profile.get(k)]
    data["contact"] = contact or [c for c in (data.get("contact") or []) if c]
    return data


def _txt(s, unicode_ok: bool) -> str:
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    if unicode_ok:
        return s
    for a, b in (("–", "-"), ("—", "-"), ("’", "'"), ("‘", "'"), ("“", '"'), ("”", '"'), ("•", "-"), ("₹", "Rs."), ("…", "...")):
        s = s.replace(a, b)
    return s.encode("latin-1", "replace").decode("latin-1")


def render(d: dict) -> bytes:
    from fpdf import FPDF
    pdf = FPDF(format="A4", unit="mm")
    pdf.set_auto_page_break(True, margin=12)
    pdf.set_margins(15, 13, 15)
    pdf.add_page()
    font, uni = "helvetica", False
    for folder in FONT_DIRS:
        reg, bold = os.path.join(folder, "DejaVuSans.ttf"), os.path.join(folder, "DejaVuSans-Bold.ttf")
        if os.path.exists(reg) and os.path.exists(bold):
            pdf.add_font("DejaVu", "", reg)
            pdf.add_font("DejaVu", "B", bold)
            font, uni = "DejaVu", True
            break
    t = lambda s: _txt(s, uni)  # noqa: E731
    accent, ink, muted = (14, 116, 196), (25, 32, 48), (90, 100, 118)
    w = pdf.w - pdf.l_margin - pdf.r_margin

    pdf.set_text_color(*ink)
    pdf.set_font(font, "B", 19)
    pdf.cell(w, 9, t(d.get("name")), new_x="LMARGIN", new_y="NEXT")
    if d.get("headline"):
        pdf.set_font(font, "", 10.5)
        pdf.set_text_color(*accent)
        pdf.cell(w, 5.5, t(d["headline"]), new_x="LMARGIN", new_y="NEXT")
    if d.get("contact"):
        pdf.set_font(font, "", 8.8)
        pdf.set_text_color(*muted)
        pdf.multi_cell(w, 4.6, t("  |  ".join(d["contact"])), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1.5)

    def section(title):
        pdf.ln(2)
        pdf.set_font(font, "B", 10.5)
        pdf.set_text_color(*accent)
        pdf.cell(w, 6, t(title.upper()), new_x="LMARGIN", new_y="NEXT")
        pdf.set_draw_color(*accent)
        pdf.set_line_width(0.3)
        pdf.line(pdf.l_margin, pdf.get_y(), pdf.l_margin + w, pdf.get_y())
        pdf.ln(1.6)
        pdf.set_text_color(*ink)

    def bullets(items, size=9.3):
        pdf.set_font(font, "", size)
        for b in items:
            if not b:
                continue
            pdf.set_x(pdf.l_margin + 2)
            pdf.multi_cell(w - 2, 4.5, t(("• " if uni else "- ") + b), align="L", new_x="LMARGIN", new_y="NEXT")

    if d.get("summary"):
        section("Profile")
        pdf.set_font(font, "", 9.5)
        pdf.multi_cell(w, 4.8, t(d["summary"]), align="L", new_x="LMARGIN", new_y="NEXT")
    if d.get("skills"):
        section("Key skills")
        pdf.set_font(font, "", 9.3)
        pdf.multi_cell(w, 4.8, t("  ·  ".join(d["skills"][:14]) if uni else "  |  ".join(d["skills"][:14])), new_x="LMARGIN", new_y="NEXT")
    if d.get("experience"):
        section("Experience")
        for e in d["experience"][:4]:
            pdf.set_font(font, "B", 9.8)
            head = " · ".join(x for x in (e.get("role"), e.get("org")) if x) if uni else " - ".join(x for x in (e.get("role"), e.get("org")) if x)
            dates = t(e.get("dates"))
            pdf.cell(w - 40, 5.2, t(head))
            pdf.set_font(font, "", 8.8)
            pdf.set_text_color(*muted)
            pdf.cell(40, 5.2, dates, align="R", new_x="LMARGIN", new_y="NEXT")
            pdf.set_text_color(*ink)
            bullets((e.get("bullets") or [])[:4])
            pdf.ln(1)
    if d.get("projects"):
        section("Projects")
        for pj in d["projects"][:3]:
            pdf.set_font(font, "B", 9.6)
            pdf.cell(w, 5, t(pj.get("name")), new_x="LMARGIN", new_y="NEXT")
            bullets((pj.get("bullets") or [])[:2])
    if d.get("education"):
        section("Education")
        for ed in d["education"][:3]:
            pdf.set_font(font, "B", 9.6)
            pdf.cell(w - 40, 5, t(" · ".join(x for x in (ed.get("degree"), ed.get("school")) if x) if uni else
                               " - ".join(x for x in (ed.get("degree"), ed.get("school")) if x)))
            pdf.set_font(font, "", 8.8)
            pdf.set_text_color(*muted)
            pdf.cell(40, 5, t(ed.get("dates")), align="R", new_x="LMARGIN", new_y="NEXT")
            pdf.set_text_color(*ink)
            if ed.get("detail"):
                pdf.set_font(font, "", 9)
                pdf.multi_cell(w, 4.5, t(ed["detail"]), new_x="LMARGIN", new_y="NEXT")
    certs = [c for c in (d.get("certifications") or []) if c]
    if certs:
        section("Certifications")
        bullets(certs[:5], 9)
    return bytes(pdf.output())


def tailored_pdf(job: dict, profile: dict) -> bytes | None:
    if not ai.enabled() or not (profile or {}).get("cv_text"):
        return None
    try:
        return render(content(job, profile))
    except Exception as ex:  # never block an application: the uploaded CV goes instead
        log.warning("Tailored CV not made for %s: %s", job.get("title"), type(ex).__name__ + ": " + str(ex)[:120])
        return None
