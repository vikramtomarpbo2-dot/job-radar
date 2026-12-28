"use client";
import { useState } from "react";
import { CircleCheck, LoaderCircle } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { Panel, PanelTitle, btn } from "@/components/ui";
import { cn } from "@/lib/format";

/** How this account signs in, and a way to shut out a lost phone or a borrowed computer. */
export function SignInPanel({ email }: { email: string | null }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");

  async function others() {
    setState("busy");
    const { error } = await createClient().auth.revokeOtherSessions();
    setState(error ? "failed" : "done");
  }

  return (
    <Panel className="p-5 md:p-6">
      <PanelTitle>Sign-in</PanelTitle>
      <p className="text-sm text-muted">With Google only{email ? <>, as <span className="break-all text-ink">{email}</span></> : null}. There is no password.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" onClick={others} disabled={state === "busy"} className={cn(btn.base, btn.ghost)}>
          {state === "busy" && <LoaderCircle size={16} className="animate-spin" />} Sign out other devices
        </button>
        {state === "done" && <span role="status" className="flex items-center gap-1.5 text-sm text-lagoon"><CircleCheck size={16} /> Signed out everywhere else</span>}
        {state === "failed" && <span role="alert" className="text-sm text-rose">That didn’t work. Try again.</span>}
      </div>
    </Panel>
  );
}
