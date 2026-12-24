import { bearer, dataFor, json, preflight } from "@/lib/autofill";

export const OPTIONS = preflight;

/** GET your autofill details (extension / phone bookmark). */
export async function GET(req: Request) {
  const d = await dataFor(bearer(req));
  if (!d) return json({ error: "This connection code isn't valid any more. Make a new one in Seeker’s Rest → Profile → Autofill." }, 401);
  const { cv_text: _cv, ...rest } = d; // eslint-disable-line @typescript-eslint/no-unused-vars
  const token = bearer(req);
  const origin = new URL(req.url).origin;
  return json({ ...rest, cv_url: `${origin}/api/autofill/cv?k=${encodeURIComponent(token)}` });
}
