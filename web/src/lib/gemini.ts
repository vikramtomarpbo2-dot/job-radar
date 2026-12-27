import "server-only";
import type { Profile } from "./types";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const PREFERRED = [process.env.GEMINI_MODEL, "gemini-3.8-flash", "gemini-3.6-flash", "gemini-flash-latest"].filter(Boolean) as string[];
let discovered: string | null = null; // newest Flash model this key can use, found on first failure

export class AiError extends Error {}

export function aiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

type Part = { text: string } | { inline_data: { mime_type: string; data: string } };

/** Asks Google which models this key can call and picks the newest stable Flash model. */
async function discoverModel(key: string): Promise<string | null> {
  try {
    const res = await fetch(`${BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": key }, cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    const names: string[] = (data.models ?? [])
      .filter((m: { supportedGenerationMethods?: string[] }) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
      .map((m: { name: string }) => m.name.replace(/^models\//, ""))
      .filter((n: string) => /flash/.test(n) && !/(lite|tts|image|live|audio|embedding|thinking|robotics|native|computer)/.test(n));
    const rank = (n: string) => parseFloat(n.match(/(\d+(?:\.\d+)?)/)?.[1] ?? "0") - (/preview|exp/.test(n) ? 0.05 : 0);
    names.sort((a, b) => rank(b) - rank(a));
    return names[0] ?? null;
  } catch {
    return null;
  }
}

async function call(model: string, key: string, parts: Part[], temperature: number) {
  return fetch(`${BASE}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json", temperature } }),
    cache: "no-store",
  });
}

/** Calls Gemini and parses a JSON answer, falling back to the newest model the key supports. */
export async function generateJson<T>(parts: Part[], temperature = 0.4): Promise<T> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new AiError("Add GEMINI_API_KEY to the app’s environment variables (Amplify), then redeploy.");
  const tried = new Set<string>();
  let queue = discovered ? [discovered] : [...PREFERRED];
  let last = "";
  for (let round = 0; round < 2; round++) {
    for (const model of queue) {
      if (tried.has(model)) continue;
      tried.add(model);
      const res = await call(model, key, parts, temperature);
      if (res.ok) {
        discovered = model;
        const data = await res.json();
        const text: string = (data?.candidates?.[0]?.content?.parts ?? [])
          .filter((p: { thought?: boolean }) => !p.thought)
          .map((p: { text?: string }) => p.text ?? "")
          .join("");
        try {
          return JSON.parse(text.replace(/^```(?:json)?|```$/g, "").trim()) as T;
        } catch {
          throw new AiError("The AI returned an unreadable answer. Try again.");
        }
      }
      const body = await res.text();
      if (res.status === 429) throw new AiError("AI rate limit reached. Wait a minute and try again.");
      if (res.status === 400 && /api key/i.test(body)) throw new AiError("Google rejected the Gemini API key. Check GEMINI_API_KEY in the app’s environment variables.");
      last = `${res.status} ${body.replace(/\s+/g, " ").slice(0, 300)}`;
    }
    const found = await discoverModel(key);
    if (!found || tried.has(found)) break;
    queue = [found];
  }
  throw new AiError(`AI request failed (${last}).`);
}

export function profileText(p: Partial<Profile> | null): string {
  if (!p) return "No profile yet.";
  const a = (p.autofill ?? {}) as Record<string, string | number | undefined>;
  const degree = ["degree", "branch", "college", "grad_year"].map((k) => a[k]).filter(Boolean).join(", ");
  const lines = [
    p.full_name && `Name: ${p.full_name}`,
    degree && `Degree (completed): ${degree}`,
    p.headline && `Headline: ${p.headline}`,
    p.location && `Based in: ${p.location}`,
    p.experience_years != null && `Years of experience: ${p.experience_years}`,
    p.summary && `Summary: ${p.summary}`,
    p.skills?.length && `Skills: ${p.skills.join(", ")}`,
    p.cv_text && `CV:\n${p.cv_text.slice(0, 7000)}`,
  ].filter(Boolean);
  return lines.join("\n") || "No profile yet.";
}

export const SCORE_PROMPT = `You screen job postings for one candidate who wants to start a new job as soon as possible.

CANDIDATE
{profile}

WHAT THE CANDIDATE WANTS
First choice, at any level including trainee and fresher roles: mechanical / production / quality / maintenance / supply
chain work; business analyst, consultant, operations or project coordination work; data, MIS, Excel or PowerPoint work.
Second choice: entry-level jobs in any other field that take a graduate of any discipline.

For each job return a JSON array with one object per job, same order:
{"i": <job number>, "score": <0-100, see the guide>, "reason": "<max 25 words>", "summary": "<max 20 words: what the role is>",
 "matched": [<up to 5 candidate skills the job wants>], "missing": [<up to 5 requirements the candidate lacks>],
 "nationality_restricted": <true if only nationals of a specific country may apply>, "min_experience": <years or null>,
 "salary": "<pay stated in the posting, else a realistic estimate for this role, level and city in local currency, prefixed with ~, e.g. '~OMR 700-1,000/month' or '~INR 6-9 LPA'>"}

Scoring guide: how likely the candidate is to be shortlisted, and able to do the job. 85+ excellent; 70-84 good; 50-69
first-choice work the candidate could do with some gaps; 30-49 second-choice work open to any graduate; below 30 for jobs that
need a degree, licence or trade the candidate doesn't have, or that they could not do. A junior title, a trainee role or being
overqualified never lowers the score. Asking for far more experience than the candidate has lowers it heavily.

JOBS
{jobs}`;
