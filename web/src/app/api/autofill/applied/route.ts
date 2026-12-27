import { bearer, codeFor, json, preflight } from "@/lib/autofill";
import { adminClient } from "@/lib/db/server";
import { oneLine, safeUrl } from "@/lib/safe";

export const OPTIONS = preflight;

/** "Mark as applied" from the extension / bookmark: tracks the job in Seeker's Rest. */
export async function POST(req: Request) {
  const token = bearer(req);
  if (!(await codeFor(token))) return json({ error: "Connection code not valid." }, 401);
  const b = await req.json().catch(() => ({}));
  const url = safeUrl(b?.url);
  if (!url) return json({ error: "That page has no web address." }, 400);
  const { data, error } = await adminClient().rpc("autofill_mark_applied", {
    p_token: token, p_url: url.slice(0, 1000), p_title: oneLine(b.title, 200), p_company: oneLine(b.company, 120),
  });
  if (error) {
    console.error("autofill applied:", error.message);
    return /invalid/.test(error.message) ? json({ error: "Connection code not valid." }, 401) : json({ error: "Couldn't save it. Try again." }, 500);
  }
  return json({ ok: true, result: data });
}
