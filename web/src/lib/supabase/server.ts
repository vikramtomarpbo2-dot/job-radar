import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";

export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

export async function createClient() {
  const cookieStore = await cookies();
  return createServerClient(SUPABASE_URL, SUPABASE_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        try {
          toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component: the proxy refreshes the session instead.
        }
      },
    },
  });
}

/** For pages: signed-in owner or redirect. */
export async function requireOwnerPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  const { data: owner } = await supabase.rpc("is_owner");
  if (!owner) redirect("/login?error=not-owner");
  return { supabase, user: data.user };
}

/** For API routes: returns the client or a 401 response. */
export async function requireOwnerApi() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { error: NextResponse.json({ error: "Sign in again." }, { status: 401 }) } as const;
  const { data: owner } = await supabase.rpc("is_owner");
  if (!owner) return { error: NextResponse.json({ error: "This account has no access." }, { status: 403 }) } as const;
  return { supabase, user: data.user } as const;
}
