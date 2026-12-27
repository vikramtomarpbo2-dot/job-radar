import type { TailoredCv } from "@/lib/types";

/** The CV on paper, with the usual headings that applicant tracking systems look for. Same order as the PDF the scanner mails (radar/cv.py). */
export function CvPaper({ cv }: { cv: TailoredCv }) {
  const contact = [cv.contact.location?.replace(/\s*\(.*?\)/g, ""), cv.contact.phone, cv.contact.email, cv.contact.linkedin?.replace(/^https?:\/\/(www\.)?/, "")].filter(Boolean);
  return (
    <article className="cv-paper">
      <header className="cv-head">
        <h1>{cv.name}</h1>
        {cv.headline && <p className="cv-headline">{cv.headline}</p>}
        {contact.length > 0 && <p className="cv-contact">{contact.join("   |   ")}</p>}
      </header>
      {cv.summary && <section><h2>Professional Summary</h2><p>{cv.summary}</p></section>}
      {cv.skills?.length > 0 && <section><h2>Skills</h2><p className="cv-skills">{cv.skills.join(", ")}</p></section>}
      {cv.experience?.length > 0 && (
        <section>
          <h2>Work Experience</h2>
          {cv.experience.map((e, i) => (
            <div key={i} className="cv-job">
              <div className="cv-row"><strong>{[e.role, e.company].filter(Boolean).join(", ")}</strong><span>{e.period}</span></div>
              <ul>{e.bullets.map((b, k) => <li key={k}>{b}</li>)}</ul>
            </div>
          ))}
        </section>
      )}
      {(cv.projects ?? []).length > 0 && (
        <section>
          <h2>Projects</h2>
          {cv.projects!.map((p, i) => (
            <div key={i} className="cv-job">
              <div className="cv-row"><strong>{p.name}</strong></div>
              <ul>{p.bullets.map((b, k) => <li key={k}>{b}</li>)}</ul>
            </div>
          ))}
        </section>
      )}
      {cv.education?.length > 0 && (
        <section>
          <h2>Education</h2>
          {cv.education.map((e, i) => (
            <div key={i} className="cv-row"><span>{[e.degree, e.school].filter(Boolean).join(", ")}</span><span>{e.year}</span></div>
          ))}
        </section>
      )}
      {cv.certifications?.length > 0 && <section><h2>Certifications</h2><p>{cv.certifications.join(", ")}</p></section>}
    </article>
  );
}
