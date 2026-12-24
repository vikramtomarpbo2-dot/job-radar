import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "@aws-amplifygen3/auth-js/server";

const PUBLIC = ["/login", "/reset-password", "/s/"];

/** Pages need a session: without the browser client's session cookie, go to the login page.
 *  Each page then checks the session and the owner for real (lib/db/server.ts). */
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  // the old Vercel address now forwards to the site on AWS (same page)
  const moved = process.env.MOVED_TO;
  if (process.env.VERCEL && moved) return NextResponse.redirect(new URL(path + request.nextUrl.search, moved), 308);
  if (path.startsWith("/api/") || PUBLIC.some((p) => path.startsWith(p))) return NextResponse.next();
  if (getSessionCookie(request, { baseUrl: `${process.env.AMPLIFY_BACKEND_URL}/auth` })) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw\\.js|.*\\.(?:png|jpg|svg|webp)$).*)"],
};
