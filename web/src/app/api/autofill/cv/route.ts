import { CORS, bearer, codeFor, isOldCode, preflight } from "@/lib/autofill";
import { adminClient } from "@/lib/db/server";
import { getFile } from "@/lib/storage";
import { pdfName } from "@/lib/safe";

export const OPTIONS = preflight;

/** Your CV for the extension / phone bookmark to attach to application forms (their connection code in the Authorization header). */
export async function GET(req: Request) {
  const sent = bearer(req);
  const old = sent ? "" : new URL(req.url).searchParams.get("k") ?? ""; // bookmarks made before the code moved out of the address
  const code = await codeFor(sent || (/^[A-Za-z0-9_-]{20,80}$/.test(old) ? old : ""));
  // no CORS headers on a refusal: an old bookmark would attach the error text as your CV, this way it fills without one
  if (!code || (!sent && !isOldCode(code))) return new Response("Not allowed", { status: 401 });
  const { data: prof } = await adminClient().from("profile").select("cv_path,cv_file_name").eq("id", 1).maybeSingle();
  const file = prof?.cv_path ? await getFile(prof.cv_path as string) : null;
  if (!file) return new Response("No CV uploaded", { status: 404 });
  return new Response(new Uint8Array(file), { headers: { ...CORS, "Content-Type": "application/pdf", "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff", "Content-Disposition": `attachment; filename="${pdfName(prof?.cv_file_name).replace(/[^\w .-]/g, "")}"` } });
}
