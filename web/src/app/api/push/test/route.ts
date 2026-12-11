import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/supabase/server";
import { sendAll } from "@/lib/push";

/** Sends a test notification to every device that turned push on. */
export async function POST() {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  try {
    const r = await sendAll(auth.supabase, { title: "✅ Phone notifications are on",
      body: "⚡ New jobs every hour\n📬 Recruiter replies the moment they arrive\n📤 Every application sent",
      url: "/notifications", tag: "test", actions: [{ action: "open", title: "🔔 Open notifications" }] });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
