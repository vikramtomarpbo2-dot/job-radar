import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "@aws-amplifygen3/auth-js/server";
import { BG_COOKIE, BG_COOKIE_AGE, isBackground } from "@/lib/background";
import { crossSite } from "@/lib/safe";

const PUBLIC = ["/login", "/s/"];
/** Called from other sites on purpose, each with a key of its own instead of the login cookie. */
const KEYED = /^\/api\/(?:autofill\/(?:data|cv|answer|applied)|telegram)$/;

/** Google sends the browser back to "/" with one of these (the library's rule); the login page finishes the sign-in with it. */
const ANSWER = ["amplifygen3_resume", "amplifygen3_code"];
const WITH_ANSWER = [...ANSWER, "amplifygen3_mode", "amplifygen3_challenge", "amplifygen3_return", "error"];

/** What a page of this app may load and run: its own files, scripts carrying this request's one-time nonce, and the
 *  Amplify backend. So a script that slips into a page (say through a job description) doesn't run and can't send anything out. */
function contentPolicy(nonce: string) {
  const backend = process.env.AMPLIFY_BACKEND_URL ? new URL(process.env.AMPLIFY_BACKEND_URL).origin : "";
  const dev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'", // the design sets positions and colours in style attributes
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${backend}${dev ? " ws:" : ""}`.trim(),
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/** Pages need a session: without the browser client's session cookie, go to the login page.
 *  Each page then checks the session and the owner for real (lib/db/server.ts). */
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  // the old Vercel address now forwards to the site on AWS (same page)
  const moved = process.env.MOVED_TO;
  if (process.env.VERCEL && moved) return NextResponse.redirect(new URL(path + request.nextUrl.search, moved), 308);
  // another website can't press this app's buttons through your browser
  if (!/^(?:GET|HEAD|OPTIONS)$/.test(request.method) && !KEYED.test(path) && crossSite(request.headers, request.headers.get("host") ?? request.nextUrl.host)) {
    return NextResponse.json({ error: "This request came from another website." }, { status: 403 });
  }
  if (path.startsWith("/api/")) return NextResponse.next();
  const query = request.nextUrl.searchParams;
  const answered = path === "/" && ANSWER.some((k) => query.has(k)); // also when an old session cookie is still there
  if (answered || (!PUBLIC.some((p) => path.startsWith(p)) && !getSessionCookie(request, { baseUrl: `${process.env.AMPLIFY_BACKEND_URL}/auth` }))) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    if (path === "/") for (const k of WITH_ANSWER) if (query.has(k)) url.searchParams.set(k, query.get(k)!);
    return NextResponse.redirect(url);
  }
  const policy = contentPolicy(btoa(crypto.randomUUID()));
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy); // Next puts the nonce from here on its own scripts
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", policy);
  // the chosen background: some browsers drop a cookie set by a page after a week, so opening the app renews it (only then: an
  // answer that is still on its way must not undo a choice made meanwhile)
  const bg = request.cookies.get(BG_COOKIE)?.value;
  if (isBackground(bg) && request.headers.get("sec-fetch-dest") === "document") {
    res.cookies.set(BG_COOKIE, bg, { path: "/", maxAge: BG_COOKIE_AGE, sameSite: "lax", secure: request.nextUrl.protocol === "https:" });
  }
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw\\.js|.*\\.(?:png|jpg|svg|webp)$).*)"],
};
