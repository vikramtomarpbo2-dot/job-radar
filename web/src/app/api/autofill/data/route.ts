import { bearer, codeFor, dataFor, isOldCode, json, preflight } from "@/lib/autofill";

export const OPTIONS = preflight;

/** GET your autofill details (extension / phone bookmark). */
export async function GET(req: Request) {
  const token = bearer(req);
  const code = await codeFor(token);
  // the phone bookmark carries your details inside it: its code only needs them while it is being made
  const spent = code?.label === "phone" && Date.now() - new Date(code.created_at).getTime() > 3600e3;
  const d = code && !spent ? await dataFor(token) : null;
  if (!code || !d) return json({ error: "This connection code isn't valid any more. Make a new one in Seeker’s Rest → Profile → Autofill." }, 401);
  const { cv_text: _cv, ...rest } = d; // eslint-disable-line @typescript-eslint/no-unused-vars
  // fetched with the same Authorization header: a code in the address would end up in browser history and logs
  return json({ ...rest, cv_url: `${new URL(req.url).origin}/api/autofill/cv${isOldCode(code) ? `?k=${encodeURIComponent(token)}` : ""}` });
}
