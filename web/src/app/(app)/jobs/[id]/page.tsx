import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Building2, MapPin, CalendarDays, Banknote, Mail, MessageCircle, Phone, ShieldAlert, TriangleAlert, UserRound, ChevronDown } from "lucide-react";
import { createClient } from "@/lib/db/server";
import type { ApplyKit, Job, Outbox } from "@/lib/types";
import { Panel, PanelTitle, ScoreOrb, Chip, btn } from "@/components/ui";
import { cn, flagOf, recruiterSearchUrl, scoreWord, shortDate, timeAgo, whatsappUrl } from "@/lib/format";
import { safeUrl } from "@/lib/safe";
import { aiConfigured } from "@/lib/gemini";
import { companyKey } from "@/lib/autoapply";
import { OPEN } from "@/lib/fields";
import { wanted } from "@/lib/keywords";
import { StatusControl, NotesBox, ScoreButton, CopyButton, InterviewBox } from "./job-actions";
import { KitPanel } from "./kit-panel";

export default async function JobPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [{ data: job }, { data: kit }, { data: profile }, { data: outbox }] = await Promise.all([
    supabase.from("jobs").select("*").eq("id", id).maybeSingle(),
    supabase.from("apply_kits").select("*").eq("job_id", id).maybeSingle(),
    supabase.from("profile").select("cv_path,cv_file_name,full_name,cv_text").eq("id", 1).maybeSingle(),
    supabase.from("outbox").select("*").eq("job_id", id).maybeSingle(),
  ]);
  if (!job) notFound();
  await supabase.from("jobs").update({ viewed_at: new Date().toISOString() }).eq("id", id); // "Recently viewed" on the homepage
  const j = job as Job;
  const key = companyKey(j.company);
  const { data: contact } = key && j.emails.length
    ? await supabase.from("contacts").select("email,name,position,confidence").eq("company_key", key).maybeSingle()
    : { data: null };
  const found = contact?.email && j.emails.includes(contact.email) ? contact : null;
  const mailReady = Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
  // eslint-disable-next-line react-hooks/purity -- server component, rendered per request
  const appliedDays = j.applied_at ? Math.floor((Date.now() - new Date(j.applied_at).getTime()) / 86400000) : null;

  return (
    <div className="space-y-6">
      <Link href="/jobs" className={cn(btn.base, btn.soft, "py-2 text-sm")}><ArrowLeft size={15} /> Back to jobs</Link>

      <Panel strong className="relative overflow-hidden p-6 md:p-8">
        <div className="relative flex flex-col gap-6 md:flex-row md:items-start">
          <ScoreOrb score={j.ai_score} size={120} label />
          <div className="min-w-0 flex-1">
            <p className="inline-flex rounded-full bg-[color-mix(in_srgb,var(--c-yellow)_16%,transparent)] px-2.5 py-1 text-xs font-semibold uppercase tracking-wider text-lagoon">{scoreWord(j.ai_score)}</p>
            <h1 className="mt-3 font-display text-[2rem] leading-[1.02] md:text-[2.7rem]">{j.title}</h1>
            <div className="mt-4 flex flex-wrap gap-2">
              {j.company && <Chip><Building2 size={13} />{j.company}</Chip>}
              {j.location && <Chip><MapPin size={13} />{flagOf(j.country)} {j.location}</Chip>}
              {j.posted && <Chip><CalendarDays size={13} />Posted {shortDate(j.posted)}</Chip>}
              {j.salary ? <Chip tone="amber"><Banknote size={13} />{j.salary}</Chip>
                : j.ai_salary ? <Chip tone="amber"><Banknote size={13} />{j.ai_salary} <span className="opacity-70">(AI estimate)</span></Chip> : null}
              <Chip>Found {timeAgo(j.found_at)} via {j.source}</Chip>
            </div>
            {j.ai_summary && <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-muted">{j.ai_summary}</p>}
          </div>
          <div className="flex flex-wrap gap-2 md:w-52 md:flex-col">
            {safeUrl(j.url) && (
              <a href={safeUrl(j.url)} target="_blank" rel="noreferrer" className={cn(btn.base, btn.primary)}>
                Open job posting <ArrowUpRight size={16} />
              </a>
            )}
            <StatusControl id={j.id} status={j.status} />
          </div>
        </div>
      </Panel>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <KitPanel jobId={j.id} company={j.company} initialKit={kit as ApplyKit | null} initialOutbox={outbox as Outbox | null} initialTab={tab} recruiterEmail={j.emails[0] ?? ""}
            aiReady={aiConfigured()} mailReady={mailReady} hasCv={Boolean(profile?.cv_path)} hasCvText={Boolean(profile?.cv_text)}
            appliedDays={appliedDays} ask={wanted(`${j.title}\n${(j.description ?? "").slice(0, 6000)}`)} />

          <Panel className="p-5 md:p-6">
            <details className="group" open={!kit}>
              <summary className="flex cursor-pointer list-none items-center justify-between">
                <h2 className="font-display text-[21px]">Job description</h2>
                <ChevronDown size={18} className="text-muted transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-4 max-w-[72ch] whitespace-pre-line text-[15px] leading-relaxed text-muted">
                {j.description || "This source didn't include a description. Open the job posting to read it."}
              </div>
            </details>
          </Panel>
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Panel className="p-5 md:p-6">
            <PanelTitle aside={<ScoreButton id={j.id} scored={j.ai_score != null} aiReady={aiConfigured()} />}>AI analysis</PanelTitle>
            {j.ai_reason ? <p className="leading-relaxed">{j.ai_reason}</p>
              : <p className="text-sm text-muted">Not scored yet. Score it to see how well it fits your CV.</p>}
            {j.flags.includes(OPEN) && <p className="mt-4"><Chip tone="good">Open to any graduate</Chip></p>}
            {(j.nationality_restricted || j.flags.some((f) => f !== OPEN) || (j.min_experience ?? 0) > 3) && (
              <ul className="mt-4 space-y-2 text-sm">
                {j.nationality_restricted && <li className="flex gap-2 text-rose"><ShieldAlert size={16} className="mt-0.5 shrink-0" />Open only to nationals of a specific country.</li>}
                {(j.min_experience ?? 0) > 3 && <li className="flex gap-2 text-amber"><TriangleAlert size={16} className="mt-0.5 shrink-0" />Asks for at least {j.min_experience} years of experience.</li>}
                {j.flags.filter((f) => f !== OPEN).map((f) => <li key={f} className="flex gap-2 text-amber"><TriangleAlert size={16} className="mt-0.5 shrink-0" />{f}</li>)}
              </ul>
            )}
            {j.matched_skills.length > 0 && (
              <div className="mt-5">
                <p className="mb-2 text-sm font-semibold text-muted">You bring</p>
                <div className="flex flex-wrap gap-1.5">{j.matched_skills.map((s) => <Chip key={s} tone="good">{s}</Chip>)}</div>
              </div>
            )}
            {j.missing_skills.length > 0 && (
              <div className="mt-4">
                <p className="mb-2 text-sm font-semibold text-muted">Gaps to address</p>
                <div className="flex flex-wrap gap-1.5">{j.missing_skills.map((s) => <Chip key={s} tone="amber">{s}</Chip>)}</div>
              </div>
            )}
          </Panel>

          <Panel className="p-5 md:p-6">
            <PanelTitle>Hiring contacts</PanelTitle>
            <ul className="space-y-2">
              {j.emails.map((e) => (
                <li key={e} className="glass-flat flex items-center gap-3 rounded-2xl px-3 py-2.5">
                  <Mail size={16} className="shrink-0 text-lagoon" />
                  <span className="min-w-0 flex-1">
                    <a href={`mailto:${e}`} className="block truncate hover:underline">{e}</a>
                    {found?.email === e && (
                      <span className="block truncate text-xs text-muted">
                        Found by the email finder{found.name ? ` · ${found.name}` : ""}{found.position ? `, ${found.position}` : ""}{found.confidence ? ` · ${found.confidence}% sure` : ""}
                      </span>
                    )}
                  </span>
                  <CopyButton text={e} />
                </li>
              ))}
              {j.phones.map((p) => {
                const chat = whatsappUrl(p, `Hello, I am ${profile?.full_name ?? "a candidate"}. I saw your opening for ${j.title}${j.company ? ` at ${j.company.replace(/[. ]+$/, "")}` : ""}. Is it still open? May I send you my CV here?`);
                return (
                  <li key={p} className="glass-flat flex items-center gap-3 rounded-2xl px-3 py-2.5">
                    <Phone size={16} className="shrink-0 text-lagoon" /><a href={`tel:${p.replace(/\s/g, "")}`} className="min-w-0 flex-1 truncate hover:underline">{p}</a>
                    {chat && <a href={chat} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-lagoon hover:underline"><MessageCircle size={15} /> WhatsApp</a>}
                    <CopyButton text={p} />
                  </li>
                );
              })}
              {j.emails.length + j.phones.length === 0 && <li className="text-sm text-muted">No email or phone in this posting.</li>}
            </ul>
            {j.company && (
              <a href={recruiterSearchUrl(j.company)} target="_blank" rel="noreferrer" className={cn(btn.base, btn.ghost, "mt-4 w-full")}>
                <UserRound size={16} /> Find {j.company} recruiters on LinkedIn
              </a>
            )}
          </Panel>

          <Panel className="p-5 md:p-6">
            <PanelTitle>Interview</PanelTitle>
            <InterviewBox job={{ id: j.id, title: j.title, company: j.company, location: j.location, status: j.status,
              interview_at: j.interview_at, interview_note: j.interview_note }} />
          </Panel>

          <Panel className="p-5 md:p-6">
            <PanelTitle>Your notes</PanelTitle>
            <NotesBox id={j.id} initial={j.notes} />
          </Panel>
        </div>
      </div>
    </div>
  );
}
