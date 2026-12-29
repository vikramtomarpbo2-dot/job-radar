import "server-only";
import type { Profile } from "./types";

/** The AI behind Sky, application kits, interview practice and scores on the website. Every free model has a quota of its own,
 *  and the hourly scanner (radar/ai.py) uses the same ones. So when a model is used up or busy, the next one answers, the
 *  fastest first, because Amplify cuts off a request that hasn't answered within 25 seconds: the open-source models on Groq
 *  (GROQ_API_KEY), then Gemini's Flash-Lite, then its full Flash models. Last comes Gemma, Google's open model on the same key: it is
 *  slower, but it has 14,400 answers a day, so the others running out no longer leaves you without one. */
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
const GROQ = "https://api.groq.com/openai/v1";
const GEMINI_USUAL = ["gemini-flash-lite-latest", "gemini-flash-latest", "gemini-3.6-flash"];
const GEMMA_USUAL = ["gemma-4-26b-a4b-it"];
const GROQ_USUAL = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];
const HOUR = 3600e3;
const TIME = 23_000; // for all tries together
const GROQ_FITS = 18_000; // characters: Groq's free plan takes 8,000 tokens a minute, question and answer together

export class AiError extends Error {}

export function aiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY);
}

type Part = { text: string } | { inline_data: { mime_type: string; data: string } };
type Try = { service: "Google" | "Groq"; model: string; send: (signal: AbortSignal) => Promise<Response>; read: (data: unknown) => string };

const resting = new Map<string, number>(); // model -> when to ask it again
const listed = new Map<string, { until: number; names: string[] }>();

/** The models a key can use, asked again every six hours; [] when the service doesn't say. */
async function models(service: string, url: string, headers: HeadersInit, names: (data: never) => string[]): Promise<string[]> {
  const known = listed.get(service);
  if (known && known.until > Date.now()) return known.names;
  try {
    const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(6000) });
    if (!res.ok) return [];
    const found = names((await res.json()) as never);
    listed.set(service, { until: Date.now() + 6 * HOUR, names: found });
    return found;
  } catch {
    return [];
  }
}

const version = (n: string) => parseFloat(n.match(/(\d+(?:\.\d+)?)/)?.[1] ?? "0.5") + (/preview|exp/.test(n) ? 0 : 100); // stable first, then newest
const size = (n: string) => parseInt(n.match(/(\d+)b\b/)?.[1] ?? "0", 10);

async function* google(parts: Part[], temperature: number): AsyncGenerator<Try> {
  const key = process.env.GEMINI_API_KEY;
  if (key) {
    const auth = { "x-goog-api-key": key };
    const names = await models("gemini", `${GEMINI}/models?pageSize=200`, auth, (d: { models?: { name: string; supportedGenerationMethods?: string[] }[] }) =>
      (d.models ?? []).filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace(/^models\//, "")));
    const flash = names.filter((n) => /flash/.test(n) && !/tts|image|live|audio|embedding|thinking|robotics|native|computer/.test(n)).sort((a, b) => version(b) - version(a));
    const full = flash.filter((n) => !/lite/.test(n)).slice(0, 3), lite = flash.filter((n) => /lite/.test(n)).slice(0, 3);
    const best = [...lite, ...full];
    const open = names.filter((n) => /^gemma-\d+-\d\db/.test(n)).sort((a, b) => version(b) - version(a) || size(a) - size(b)).slice(0, 2);
    const gemma = parts.every((p) => "text" in p) ? (open.length ? open : GEMMA_USUAL) : []; // it doesn't read PDFs
    for (const model of new Set([process.env.GEMINI_MODEL ?? "", ...(best.length ? best : GEMINI_USUAL), ...gemma])) {
      if (model) yield {
        service: "Google", model,
        send: (signal) => fetch(`${GEMINI}/models/${model}:generateContent`, {
          method: "POST", headers: { "Content-Type": "application/json", ...auth }, cache: "no-store", signal,
          body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json", temperature,
            thinkingConfig: { thinkingLevel: "minimal" } } }),
        }),
        read: (d) => ((d as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] }).candidates?.[0]?.content?.parts ?? [])
          .filter((p) => !p.thought).map((p) => p.text ?? "").join(""),
      };
    }
  }
}

async function* groq(parts: Part[], temperature: number, chat: boolean): AsyncGenerator<Try> {
  const key = process.env.GROQ_API_KEY;
  if (key && parts.every((p) => "text" in p)) { // these models don't read PDFs
    const auth = { Authorization: `Bearer ${key}` };
    const names = await models("groq", `${GROQ}/models`, auth, (d: { data?: { id: string; active?: boolean }[] }) =>
      (d.data ?? []).filter((m) => m.active !== false && /oss|llama|qwen|kimi|deepseek/.test(m.id) && !/guard|safeguard|vision|whisper|tts/.test(m.id)).map((m) => m.id));
    const content = `${parts.map((p) => ("text" in p ? p.text : "")).join("\n")}\n\nAnswer with JSON only. If the answer is a list, return it as {"items": [...]}.`;
    const sorted = [...names].sort((a, b) => size(b) - size(a)).slice(0, 4), best = sorted.length ? sorted : GROQ_USUAL;
    for (const model of chat ? [...best.slice(1), best[0]] : best) { // chat leaves the best one's 100 answers a day to applications
      yield {
        service: "Groq", model,
        send: (signal) => fetch(`${GROQ}/chat/completions`, {
          method: "POST", headers: { "Content-Type": "application/json", ...auth }, cache: "no-store", signal,
          body: JSON.stringify({ model, messages: [{ role: "user", content }], temperature, max_tokens: 3000, response_format: { type: "json_object" }, // 8,000 tokens a minute with the question
            ...(/gpt-oss/.test(model) ? { reasoning_effort: "low" } : {}) }),
        }),
        read: (d) => (d as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? "",
      };
    }
  }
}

/** Every model that may answer, in the order to ask them. */
async function* tries(parts: Part[], temperature: number, chat: boolean) {
  const long = parts.reduce((n, p) => n + ("text" in p ? p.text.length : 0), 0) > GROQ_FITS;
  if (!long) yield* groq(parts, temperature, chat);
  yield* google(parts, temperature);
  if (long) yield* groq(parts, temperature, chat);
}

/** The AI's answer as JSON, from the first model that gives one. chat: a short answer to a question, not an application. */
export async function generateJson<T>(parts: Part[], temperature = 0.4, { chat = false } = {}): Promise<T> {
  if (!aiConfigured()) throw new AiError("Add GEMINI_API_KEY to the app’s environment variables (Amplify), then redeploy.");
  const end = Date.now() + TIME;
  const refused = new Set<string>(); // services that turned the key down
  let last = "", full = false;
  for await (const t of tries(parts, temperature, chat)) {
    if (refused.has(t.service)) continue;
    if ((resting.get(t.model) ?? 0) > Date.now()) { full = true; continue; }
    const left = end - Date.now();
    if (left < 4000) break;
    let res: Response;
    try {
      res = await t.send(AbortSignal.timeout(Math.round(Math.min(left, Math.max(8000, left - 7000))))); // a slow one leaves time for another
      if (res.ok) {
        const answer = JSON.parse(t.read(await res.json()).replace(/^\s*```(?:json)?|```\s*$/g, "").trim());
        const list = t.service === "Groq" && answer && Object.keys(answer).length === 1 && Array.isArray(answer.items);
        return (list ? answer.items : answer) as T;
      }
    } catch (e) {
      last = `${t.model}: ${e instanceof SyntaxError ? "an unreadable answer" : "no answer in time"}`;
      console.warn(`AI: ${last}`);
      continue;
    }
    const body = await res.text().catch(() => "");
    last = `${t.model} ${res.status}: ${body.replace(/\s+/g, " ").slice(0, 200)}`;
    console.warn(`AI: ${last}`);
    if (res.status === 429) {
      full = true;
      resting.set(t.model, Date.now() + (/per_?\s?day|\((?:TPD|RPD)\)/i.test(body) ? HOUR : 60e3)); // used up for today, or only for this minute
    } else if (res.status === 401 || res.status === 403 || (res.status === 400 && /api.?key/i.test(body))) refused.add(t.service);
    else if (res.status === 404) resting.set(t.model, Date.now() + 6 * HOUR); // a model that no longer exists
  }
  if (full) throw new AiError("All the free AI models are busy or used up for now. Please try again in a few minutes.");
  if (refused.size) throw new AiError(`${[...refused].join(" and ")} rejected the AI key. Check GEMINI_API_KEY and GROQ_API_KEY in the app’s environment variables.`);
  throw new AiError(`AI request failed (${last || "no model answered in time"}).`);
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
