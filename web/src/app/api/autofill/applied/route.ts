import { anon, bearer, json, preflight } from "@/lib/autofill";

export const OPTIONS = preflight;

/** "Mark as applied" from the extension / bookmark: tracks the job in Seeker's Rest. */
export async function POST(req: Request) {
  const token = bearer(req);
  if (!token) return json({ error: "Connection code not valid." }, 401);
  const b = await req.json().catch(() => ({}));
  const { data, error } = await anon().rpc("autofill_mark_applied", {
    p_token: token, p_url: String(b.url || "").slice(0, 1000), p_title: String(b.title || "").slice(0, 200), p_company: String(b.company || "").slice(0, 120),
  });
  if (error) return json({ error: /invalid/.test(error.message) ? "Connection code not valid." : error.message }, /invalid/.test(error.message) ? 401 : 500);
  return json({ ok: true, result: data });
}
