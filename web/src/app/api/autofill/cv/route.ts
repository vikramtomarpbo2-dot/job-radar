import { CORS, dataFor, preflight } from "@/lib/autofill";
import { adminClient } from "@/lib/db/server";
import { getFile } from "@/lib/storage";

export const OPTIONS = preflight;

/** Your CV for the extension / phone bookmark to attach to application forms (their connection code in ?k=). */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("k") ?? "";
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token) || !(await dataFor(token))) return new Response("Not allowed", { status: 401, headers: CORS });
  const { data: prof } = await adminClient().from("profile").select("cv_path,cv_file_name").eq("id", 1).maybeSingle();
  const file = prof?.cv_path ? await getFile(prof.cv_path as string) : null;
  if (!file) return new Response("No CV uploaded", { status: 404, headers: CORS });
  return new Response(new Uint8Array(file), { headers: { ...CORS, "Content-Type": "application/pdf", "Cache-Control": "private, no-store",
    "Content-Disposition": `inline; filename="${String(prof?.cv_file_name || "CV.pdf").replace(/[^\w .-]/g, "")}"` } });
}
