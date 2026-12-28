"use client";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/db/client";
import { JumpButton, type JumpPhase } from "@/components/jump-button";

const NO_ACCESS = "That account doesn't have access to Seeker’s Rest.";
const TOO_LATE = "That took too long. Tap “Continue with Google” again.";
/** The ?error= of this page: this app's own reasons first, then what comes back from Google and the backend. */
const ERRORS: Record<string, string> = {
  "not-owner": NO_ACCESS,
  "busy": "Couldn't check your access just now. Try again in a minute.",
  "client_user_mismatch": NO_ACCESS, // Google's own refusal: the client is for one account
  "access_denied": "Google sign-in was cancelled.",
  "account_not_linked": "That Google account can't be used here.",
  "invalid_code": "Google refused the sign-in. Try again in a few minutes.",
  "state_mismatch": TOO_LATE, "state_not_found": TOO_LATE, "please_restart_the_process": TOO_LATE,
};
const reason = (code: string) => (Object.hasOwn(ERRORS, code) ? ERRORS[code] : "Sign-in failed. Try again.");

/** The only way in: the owner's Google account. */
export default function LoginForm({ initialError, fromGoogle = false }: { initialError?: string; fromGoogle?: boolean }) {
  const [phase, setPhase] = useState<JumpPhase>(fromGoogle ? "busy" : "idle");
  const [returning, setReturning] = useState(fromGoogle);
  const [notice, setNotice] = useState(initialError ? reason(initialError) : "");

  function fail(message: string) {
    setNotice(message); setReturning(false); setPhase("err");
    setTimeout(() => setPhase("idle"), 450);
  }

  useEffect(() => {
    if (fromGoogle) {
      // the client finishes the sign-in with the answer in the address and then opens the home page (or this page with the
      // reason); what is left for here is an answer that led nowhere, such as a page opened again later
      createClient().auth.getSession().then(({ data }) => { if (!data.session) fail(TOO_LATE); });
    } else if (initialError === "not-owner") {
      void createClient().auth.signOut(); // whoever is signed in here has no access: don't keep them signed in
    }
    const shownAgain = (e: PageTransitionEvent) => { if (e.persisted) { setPhase("idle"); setReturning(false); } }; // Back from Google's page
    window.addEventListener("pageshow", shownAgain);
    return () => window.removeEventListener("pageshow", shownAgain);
  }, [fromGoogle, initialError]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setNotice(""); setPhase("busy");
    const { data, error } = await createClient().auth.signIn.social({ provider: "google", callbackURL: `${window.location.origin}/` });
    if (data?.url) { window.location.assign(data.url); return; } // busy until Google's page is there
    fail(error?.status === 0 ? "Can't reach the server. Check your connection and try again."
      : error?.code === "PROVIDER_NOT_FOUND" ? "Google sign-in isn't switched on for this address." : "Couldn't open Google. Try again.");
  }

  return (
    <form onSubmit={submit} className="glass-strong ring-grad rounded-[18px] p-6 sm:p-8">
      <p className="font-display text-[24px] leading-tight">Welcome back</p>
      <p className="mt-1.5 text-sm text-muted">Sign in to open your job radar.</p>
      {notice && <p className="mt-4 text-sm text-rose" role="alert">{notice}</p>}
      <JumpButton phase={phase} label="Continue with Google" busyLabel={returning ? "Signing you in…" : "Opening Google…"} okLabel="Welcome back" className="mt-6" />
      <p className="mt-4 text-center text-xs text-faint">Only the owner’s Google account gets in.</p>
    </form>
  );
}
