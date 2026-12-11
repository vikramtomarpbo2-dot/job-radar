import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/supabase/server";
import { publicKey } from "@/lib/push";

/** VAPID public key for subscribing this device to push notifications. */
export async function GET() {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  try {
    return NextResponse.json({ key: await publicKey(auth.supabase) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
