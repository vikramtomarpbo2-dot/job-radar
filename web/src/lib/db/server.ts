import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { createClient as createBackendClient, type BackendClient } from "@aws-amplifygen3/backend-client-js";
import { createServerAuth } from "@aws-amplifygen3/auth-js/server";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

export type DbClient = BackendClient;
export type SessionUser = { id: string; email: string | null; name: string | null };

const backendUrl = () => process.env.AMPLIFY_BACKEND_URL!;
const publishableKey = () => process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!;

let admin: BackendClient | undefined;

/** service_role (AWS-signed, bypasses row-level security). Server code only, and only after checking the caller. */
export function adminClient(): DbClient {
  admin ??= createBackendClient(backendUrl(), { awsCredentialsProvider: fromNodeProviderChain() });
  return admin;
}

/** The signed-in user of this request, from the session cookie the browser client keeps on this site. */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const auth = createServerAuth({ baseUrl: `${backendUrl()}/auth`, publishableKey: publishableKey(), cookies: await cookies() });
  const { data } = await auth.getUser();
  const u = data.user;
  return u ? { id: u.id, email: u.email ?? null, name: u.name ?? null } : null;
});

/** Seeker's Rest has one owner: an email listed in allowed_users. */
export const isOwner = cache(async (email: string | null | undefined): Promise<boolean> => {
  if (!email) return false;
  const { data } = await adminClient().from("allowed_users").select("email").eq("email", email.toLowerCase()).maybeSingle();
  return Boolean(data);
});

/** For pages: the signed-in owner, or a redirect to the login page. Data calls run as service_role. */
export async function requireOwnerPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!(await isOwner(user.email))) redirect("/login?error=not-owner");
  return { supabase: adminClient(), user };
}

/** For API routes: the owner's client, or a 401/403 response. */
export async function requireOwnerApi() {
  const user = await currentUser();
  if (!user) return { error: NextResponse.json({ error: "Sign in again." }, { status: 401 }) } as const;
  if (!(await isOwner(user.email))) return { error: NextResponse.json({ error: "This account has no access." }, { status: 403 }) } as const;
  return { supabase: adminClient(), user } as const;
}

/** Server pages: the owner's data client (redirects to the login page otherwise). */
export async function createClient(): Promise<DbClient> {
  return (await requireOwnerPage()).supabase;
}
