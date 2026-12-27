import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { CODE_DAYS } from "@/lib/autofill";
import { requireOwnerApi } from "@/lib/db/server";

/** New connection code for the extension or the phone bookmark (shown once; only its fingerprint is stored). */
export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;
  const label = (await req.json().catch(() => null))?.label;
  const token = randomBytes(24).toString("base64url");
  const { data: prof } = await supabase.from("profile").select("cv_path,cv_file_name").eq("id", 1).maybeSingle();
  const { error } = await supabase.from("autofill_tokens").insert({
    hash: createHash("sha256").update(token).digest("hex"), label: label === "phone" ? "phone" : "browser",
    cv_url: null, cv_name: (prof?.cv_file_name as string | null) ?? "CV.pdf",
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ token, cv: Boolean(prof?.cv_path), days: CODE_DAYS });
}

/** "Disconnect all": every extension and phone bookmark needs a new code (a lost phone, a borrowed laptop). */
export async function DELETE() {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { data, error } = await auth.supabase.from("autofill_tokens").delete().neq("hash", "").select("hash");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, removed: data?.length ?? 0 });
}
