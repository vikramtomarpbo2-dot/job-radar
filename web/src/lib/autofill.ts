import "server-only";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

/** The extension and the phone bookmark call these routes from any job site, with their own key (no login cookie). */
export const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "86400" };

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: CORS });
}

export function preflight() {
  return new Response(null, { status: 204, headers: CORS });
}

export function bearer(req: Request) {
  const h = req.headers.get("authorization") || "";
  const t = h.replace(/^Bearer\s+/i, "").trim();
  return /^[A-Za-z0-9_-]{20,80}$/.test(t) ? t : "";
}

export function anon() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
}

export type AutofillData = { full_name?: string; headline?: string; email?: string; phone?: string; location?: string; linkedin?: string;
  summary?: string; skills?: string[]; experience_years?: number; cv_text?: string; autofill?: Record<string, unknown>;
  cv_url?: string | null; cv_name?: string | null };

/** Your details for a valid autofill key, or null. */
export async function dataFor(token: string): Promise<AutofillData | null> {
  if (!token) return null;
  const { data, error } = await anon().rpc("autofill_data", { p_token: token });
  return error || !data ? null : (data as AutofillData);
}
