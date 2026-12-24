import { NextResponse } from "next/server";
import { currentUser, isOwner } from "@/lib/db/server";

export const dynamic = "force-dynamic";

/** After sign-in: is this account the owner? (The login form signs anyone else out again.) */
export async function GET() {
  const user = await currentUser();
  return NextResponse.json({ signedIn: Boolean(user), owner: Boolean(user && (await isOwner(user.email))) });
}
