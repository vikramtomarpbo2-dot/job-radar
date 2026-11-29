"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { MousePointerClick, Copy, Check } from "lucide-react";
import type { Profile } from "@/lib/types";
import { Panel, PanelTitle, btn } from "@/components/ui";
import { cn } from "@/lib/format";

/** Bookmarklet that fills the standard fields on Greenhouse, Lever, Workable and most career sites. */
function buildBookmarklet(p: Profile) {
  const [first, ...rest] = (p.full_name ?? "").trim().split(/\s+/);
  const data = { first: first ?? "", last: rest.join(" "), full: p.full_name ?? "", email: p.email ?? "", phone: p.phone ?? "",
    linkedin: p.linkedin ?? "", location: p.location ?? "" };
  const src = `(function(){var P=${JSON.stringify(data)};
var R=[[/first.?name|given.?name|fname|firstname/i,"first"],[/last.?name|family.?name|surname|lname|lastname/i,"last"],
[/e-?mail/i,"email"],[/phone|mobile|\\btel\\b/i,"phone"],[/linked.?in/i,"linkedin"],[/location|current.?city|\\bcity\\b/i,"location"],
[/full.?name|\\bname\\b/i,"full"]];
var SKIP=/company|employer|school|university|college|refer|manager|emergency|hiring|recruiter|website|portfolio|github/i;
function set(el,v){if(!v||el.value)return 0;var pr=el.tagName=="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
Object.getOwnPropertyDescriptor(pr,"value").set.call(el,v);["input","change","blur"].forEach(function(t){el.dispatchEvent(new Event(t,{bubbles:true}))});return 1}
function label(el){var l="";if(el.id){var f=document.querySelector('label[for="'+CSS.escape(el.id)+'"]');if(f)l=f.textContent}
if(!l){var c=el.closest("label");if(c)l=c.textContent}if(!l){var g=el.closest("div,li,fieldset");if(g){var t=g.querySelector("label,legend");if(t)l=t.textContent}}return l||""}
var n=0;function run(doc){doc.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=submit]):not([type=button]),textarea').forEach(function(el){
var k=[el.name,el.id,el.getAttribute("autocomplete"),el.getAttribute("aria-label"),el.placeholder,label(el),el.type].join(" ");if(SKIP.test(k))return;
for(var i=0;i<R.length;i++){if(R[i][0].test(k)){n+=set(el,P[R[i][1]]);break}}})}
run(document);document.querySelectorAll("iframe").forEach(function(f){try{run(f.contentDocument)}catch(e){}});
var t=document.createElement("div");t.textContent=n?"Vikram’s Job Search filled "+n+" field"+(n==1?"":"s")+". Check them before you submit.":"Vikram’s Job Search found no empty name, email or phone fields here.";
t.style.cssText="position:fixed;z-index:2147483647;right:20px;bottom:20px;max-width:320px;background:#d4f74a;color:#15170f;padding:12px 16px;border-radius:14px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.3)";
document.body.appendChild(t);setTimeout(function(){t.remove()},4000)})();`;
  return "javascript:" + encodeURIComponent(src.replace(/\n/g, ""));
}

export function Autofill({ profile }: { profile: Profile }) {
  const href = useMemo(() => buildBookmarklet(profile), [profile]);
  const ref = useRef<HTMLAnchorElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { ref.current?.setAttribute("href", href); }, [href]); // React blocks javascript: hrefs in JSX
  const missing = ["full_name", "email", "phone"].filter((k) => !profile[k as keyof Profile]);

  return (
    <Panel className="p-5 md:p-6">
      <div id="autofill" className="scroll-mt-24" />
      <PanelTitle>One-click form autofill</PanelTitle>
      <p className="max-w-2xl text-muted">
        Drag the button below to your browser&apos;s bookmarks bar. On any application form (Greenhouse, Lever, Workable, company portals)
        click the bookmark and it fills your name, email, phone, LinkedIn and city. Paste the longer answers from the job&apos;s
        <span className="text-ink"> Form answers</span> tab, attach your CV and submit yourself.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <a ref={ref} onClick={(e) => e.preventDefault()} draggable
          className={cn(btn.base, btn.primary, "cursor-grab active:cursor-grabbing")} title="Drag me to your bookmarks bar">
          <MousePointerClick size={16} /> Job Search autofill
        </a>
        <button onClick={async () => { await navigator.clipboard.writeText(href); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
          className={cn(btn.base, btn.ghost)}>
          {copied ? <Check size={16} className="text-lagoon" /> : <Copy size={16} />} Copy bookmark code
        </button>
      </div>
      <p className="mt-3 text-xs text-faint">
        On a phone, copy the code, add any page as a bookmark, then edit that bookmark and paste the code as its address.
        If a form sits inside an embedded frame, open the form on its own page first.
        {missing.length > 0 && ` Add your ${missing.map((m) => m.replace("full_name", "name")).join(", ")} above so it can fill them.`}
      </p>
    </Panel>
  );
}
