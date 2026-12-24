"use client";
import { LogOut } from "lucide-react";
import { createClient } from "@/lib/db/client";

/** Ends the session with the backend, clears it from this site, then goes to the login page. */
export function SignOutButton({ className, iconOnly = false }: { className?: string; iconOnly?: boolean }) {
  async function signOut() {
    await createClient().auth.signOut().catch(() => null);
    window.location.href = "/login";
  }
  return (
    <button type="button" onClick={signOut} aria-label="Sign out" title="Sign out" className={className}>
      <LogOut size={iconOnly ? 18 : 16} />{iconOnly ? null : " Sign out"}
    </button>
  );
}
