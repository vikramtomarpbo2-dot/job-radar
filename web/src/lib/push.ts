import "server-only";
import webpush from "web-push";
import type { DbClient as SupabaseClient } from "@/lib/db/server";

export const PUSH_SUBJECT = "https://job-finder-phi-murex.vercel.app";

/** The app's VAPID public key, creating the key pair (private half in the server-only app_secrets table) on first use. */
export async function publicKey(supabase: SupabaseClient): Promise<string> {
  const { data } = await supabase.from("push_keys").select("public_key").eq("id", 1).maybeSingle();
  if (data?.public_key) return data.public_key as string;
  const keys = webpush.generateVAPIDKeys();
  const { data: pub, error } = await supabase.rpc("push_keys_init", { p_public: keys.publicKey, p_private: keys.privateKey });
  if (error) throw new Error(error.message);
  return pub as string;
}

export type PushItem = { title: string; body?: string; url?: string; tag?: string; silent?: boolean; important?: boolean;
  actions?: { action: string; title: string }[]; job_id?: string; url2?: string };

/** Sends to every saved device; removes devices that unsubscribed. */
export async function sendAll(supabase: SupabaseClient, item: PushItem) {
  const pub = await publicKey(supabase);
  const { data: priv, error } = await supabase.rpc("push_private_key");
  if (error || !priv) throw new Error(error?.message ?? "push key missing");
  webpush.setVapidDetails(PUSH_SUBJECT, pub, priv as string);
  const { data: subs } = await supabase.from("push_subscriptions").select("endpoint,p256dh,auth");
  let sent = 0, removed = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(item), { TTL: 3600 });
      sent++;
      await supabase.from("push_subscriptions").update({ last_ok: new Date().toISOString(), failures: 0 }).eq("endpoint", s.endpoint);
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) { removed++; await supabase.from("push_subscriptions").delete().eq("endpoint", s.endpoint); }
    }
  }
  return { sent, removed, devices: (subs ?? []).length };
}
