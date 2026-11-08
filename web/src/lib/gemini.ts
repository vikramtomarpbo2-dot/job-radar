import "server-only";
import type { Profile } from "./types";

const API = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent";
const MODELS = [process.env.GEMINI_MODEL, "gemini-flash-latest", "gemini-2.5-flash"].filter(Boolean) as string[];

export class AiError extends Error {}

export function aiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

type Part = { text: string } | { inline_data: { mime_type: string; data: string } };

/** Calls Gemini and parses a JSON answer. Tries fallback models if one is unavailable. */
export async function generateJson<T>(parts: Part[], temperature = 0.4): Promise<T> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new AiError("Add GEMINI_API_KEY in Vercel → Settings → Environment Variables, then redeploy.");
  let last = "";
  for (const model of MODELS) {
    const res = await fetch(API.replace("{model}", model), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", temperature },
      }),
      cache: "no-store",
    });
    if (res.ok) {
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
    last = `${res.status} ${(await res.text()).slice(0, 160)}`;
    if (res.status === 429) throw new AiError("AI rate limit reached. Wait a minute and try again.");
    if (res.status === 400 || res.status === 403) break;
  }
  throw new AiError(`AI request failed (${last}).`);
}

export function profileText(p: Partial<Profile> | null): string {
  if (!p) return "No profile yet.";
  const lines = [
    p.full_name && `Name: ${p.full_name}`,
    p.headline && `Headline: ${p.headline}`,
    p.location && `Based in: ${p.location}`,
    p.experience_years != null && `Years of experience: ${p.experience_years}`,
    p.summary && `Summary: ${p.summary}`,
    p.skills?.length && `Skills: ${p.skills.join(", ")}`,
    p.cv_text && `CV:\n${p.cv_text.slice(0, 7000)}`,
  ].filter(Boolean);
  return lines.join("\n") || "No profile yet.";
}

export const SCORE_PROMPT = `You screen job postings for one candidate. Be strict and realistic, like a senior recruiter.

CANDIDATE
{profile}

For each job return a JSON array with one object per job, same order:
{"i": <job number>, "score": <0-100 fit>, "reason": "<max 25 words>", "summary": "<max 20 words: what the role is>",
 "matched": [<up to 5 candidate skills the job wants>], "missing": [<up to 5 requirements the candidate lacks>],
 "nationality_restricted": <true if only nationals of a specific country may apply>, "min_experience": <years or null>}

Scoring guide: 85+ excellent, 70-84 good, 50-69 partial, below 50 weak. Lower the score heavily when the
experience required is far above the candidate's or the field is unrelated.

JOBS
{jobs}`;
