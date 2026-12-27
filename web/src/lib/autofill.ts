import "server-only";
import { createHash } from "node:crypto";
import { adminClient } from "@/lib/db/server";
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

/** A connection code works this long, then the extension or bookmark asks for a new one. */
export const CODE_DAYS = 90;
const AI_A_DAY = 150; // AI answers a day for all codes together, so a leaked code can't use up the AI

/** Is this connection code one of ours, and not too old? The database keeps only its fingerprint. */
export async function codeFor(token: string): Promise<{ label: string; created_at: string } | null> {
  if (!token) return null;
  const { data, error } = await adminClient().from("autofill_tokens").select("label,created_at")
    .eq("hash", createHash("sha256").update(token).digest("hex")).maybeSingle();
  if (error || !data) return null;
  const age = Date.now() - new Date(data.created_at as string).getTime();
  return age < CODE_DAYS * 86400e3 ? (data as { label: string; created_at: string }) : null;
}

/** Codes made before 28 December 2026 may still fetch the CV with ?k= in the address (their bookmarks were made that way).
 *  All of them have expired by the end of March 2027. */
export const isOldCode = (c: { created_at: string }) => new Date(c.created_at).getTime() < Date.UTC(2026, 11, 28);

/** Counts one AI answer; false once today's are used up. */
export async function aiAllowed(): Promise<boolean> {
  const db = adminClient(), day = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10); // Oman date, like radar/usage.py
  const { data, error } = await db.from("api_usage").select("calls").eq("day", day).eq("source", "autofill_ai").maybeSingle();
  if (error || Number(data?.calls ?? 0) >= AI_A_DAY) return false;
  return !(await db.rpc("bump_usage", { p_rows: [{ day, source: "autofill_ai", calls: 1 }] })).error;
}

export type AutofillData = { full_name?: string; headline?: string; email?: string; phone?: string; location?: string; linkedin?: string;
  summary?: string; skills?: string[]; experience_years?: number; cv_text?: string; autofill?: Record<string, unknown>;
  cv_url?: string | null; cv_name?: string | null };

/** Your details for a valid autofill key, or null. */
export async function dataFor(token: string): Promise<AutofillData | null> {
  if (!(await codeFor(token))) return null;
  const { data, error } = await adminClient().rpc("autofill_data", { p_token: token });
  return error || !data ? null : (data as AutofillData);
}
