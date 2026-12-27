import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireOwnerPage } from "@/lib/db/server";
import type { TailoredCv } from "@/lib/types";
import { PrintBar } from "./print-bar";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tailored CV" };

export default async function CvPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase } = await requireOwnerPage();
  const [{ data: kit }, { data: job }] = await Promise.all([
    supabase.from("apply_kits").select("tailored_cv").eq("job_id", id).maybeSingle(),
    supabase.from("jobs").select("title,company").eq("id", id).maybeSingle(),
  ]);
  const cv = kit?.tailored_cv as TailoredCv | null;
  if (!cv || !job) notFound();
  const contact = [cv.contact.email, cv.contact.phone, cv.contact.location, cv.contact.linkedin?.replace(/^https?:\/\/(www\.)?/, "")].filter(Boolean);
  const fileName = `${cv.name || "CV"} - ${job.company || job.title}`.replace(/[^\w\s-]/g, "").trim();

  return (
    <div className="cv-wrap">
      <PrintBar fileName={fileName} jobId={id} label={`Tailored for ${job.title}${job.company ? ` · ${job.company}` : ""}`} />
      <article className="cv-paper">
        <header className="cv-head">
          <h1>{cv.name}</h1>
          {cv.headline && <p className="cv-headline">{cv.headline}</p>}
          {contact.length > 0 && <p className="cv-contact">{contact.join("  ·  ")}</p>}
        </header>
        {cv.summary && <section><h2>Profile</h2><p>{cv.summary}</p></section>}
        {cv.skills.length > 0 && (
          <section><h2>Key skills</h2><p className="cv-skills">{cv.skills.join("  ·  ")}</p></section>
        )}
        {cv.experience.length > 0 && (
          <section>
            <h2>Experience</h2>
            {cv.experience.map((e, i) => (
              <div key={i} className="cv-job">
                <div className="cv-row"><strong>{e.role}</strong><span>{e.period}</span></div>
                {e.company && <p className="cv-company">{e.company}</p>}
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
        {cv.education.length > 0 && (
          <section>
            <h2>Education</h2>
            {cv.education.map((e, i) => (
              <div key={i} className="cv-row"><span><strong>{e.degree}</strong>{e.school ? `, ${e.school}` : ""}</span><span>{e.year}</span></div>
            ))}
          </section>
        )}
        {cv.certifications.length > 0 && (
          <section><h2>Certifications</h2><ul>{cv.certifications.map((c, i) => <li key={i}>{c}</li>)}</ul></section>
        )}
      </article>
    </div>
  );
}
